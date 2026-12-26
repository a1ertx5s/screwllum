import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

interface ToolCallSpec {
  name: string;
  arguments: unknown;
}

interface ChatRequest {
  model?: string;
  messages?: Array<{
    role?: string;
    content?: unknown;
    tool_calls?: unknown[];
  }>;
  tools?: Array<{ function?: { name?: string } }>;
}

function textContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .map((part) =>
        typeof part === 'object' && part !== null && 'text' in part
          ? String((part as { text?: unknown }).text ?? '')
          : '',
      )
      .join('');
  }
  return '';
}

/**
 * Scripted OpenAI-compatible endpoint for the real Pi SDK end-to-end test.
 * Planner round 1 adds one intent; the Worker probes then records a fact citing
 * the evidence id returned by the host; Planner round 2 finds nothing new.
 */
export async function startScriptedOpenAiServer(
  workerTool: 'http_probe' | 'bash' = 'http_probe',
): Promise<{
  url: string;
  requests: ChatRequest[];
  close(): Promise<void>;
}> {
  const requests: ChatRequest[] = [];
  const sockets = new Set<Socket>();
  let plannerSessions = 0;

  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload = JSON.parse(body) as ChatRequest;
      requests.push(payload);
      const toolNames = new Set(
        (payload.tools ?? [])
          .map((tool) => tool.function?.name)
          .filter((name): name is string => typeof name === 'string'),
      );
      const messages = payload.messages ?? [];
      const assistantToolCalls = messages.filter(
        (message) =>
          message.role === 'assistant' &&
          Array.isArray(message.tool_calls) &&
          message.tool_calls.length > 0,
      );
      const isSessionStart = assistantToolCalls.length === 0;
      let toolCall: ToolCallSpec | undefined;
      let finalText = 'Done.';

      if (toolNames.has('screw_add_intents')) {
        if (isSessionStart) plannerSessions += 1;
        if (plannerSessions === 1 && isSessionStart) {
          toolCall = {
            name: 'screw_add_intents',
            arguments: {
              intents: [
                {
                  summary: 'Probe the HTTP home page',
                  priority: 1,
                  dedupeKey: 'http-home',
                },
              ],
            },
          };
        } else {
          finalText = 'No new test direction remains.';
        }
      } else if (workerTool === 'bash' && toolNames.has('record_fact')) {
        if (assistantToolCalls.length === 0) {
          toolCall = {
            name: 'bash',
            arguments: { command: 'echo pi-gateway-ok' },
          };
        } else if (assistantToolCalls.length === 1) {
          const toolMessages = messages.filter((message) => message.role === 'tool');
          const last = toolMessages[toolMessages.length - 1];
          const content = textContent(last?.content);
          const evidenceId = /ev_[0-9a-f]{16}/.exec(content)?.[0];
          if (evidenceId === undefined) {
            finalText = 'No evidence id returned by the Bash tool result.';
          } else {
            toolCall = {
              name: 'record_fact',
              arguments: {
                summary: 'The Bash tool printed pi-gateway-ok',
                source: 'tool_output',
                confidence: 'observed',
                evidenceRefs: [evidenceId],
              },
            };
          }
        } else {
          finalText = 'Worker complete after Bash.';
        }
      } else if (
        workerTool === 'http_probe' &&
        toolNames.has('record_fact') &&
        toolNames.has('http_probe')
      ) {
        if (assistantToolCalls.length === 0) {
          toolCall = {
            name: 'http_probe',
            arguments: { url: 'http://example.test/' },
          };
        } else if (assistantToolCalls.length === 1) {
          const toolMessages = messages.filter((message) => message.role === 'tool');
          const last = toolMessages[toolMessages.length - 1];
          const content = textContent(last?.content);
          const evidenceId = /ev_[0-9a-f]{16}/.exec(content)?.[0];
          if (evidenceId === undefined) {
            finalText = 'No evidence id returned.';
          } else {
            toolCall = {
              name: 'record_fact',
              arguments: {
                summary: 'HTTP home page returned a response',
                source: 'tool_output',
                confidence: 'observed',
                evidenceRefs: [evidenceId],
              },
            };
          }
        } else {
          finalText = 'Worker complete.';
        }
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const id = `chatcmpl-scripted-${requests.length}`;
      const created = Math.floor(Date.now() / 1000);
      const send = (chunk: unknown): void => {
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      };
      const base = (delta: unknown, finishReason: string | null): void => {
        send({
          id,
          object: 'chat.completion.chunk',
          created,
          model: payload.model ?? 'mock-model',
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        });
      };
      if (toolCall !== undefined) {
        base(
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: `call_${requests.length}`,
                type: 'function',
                function: {
                  name: toolCall.name,
                  arguments: JSON.stringify(toolCall.arguments),
                },
              },
            ],
          },
          null,
        );
        base({}, 'tool_calls');
      } else {
        base({ role: 'assistant', content: finalText }, null);
        base({}, 'stop');
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    async close(): Promise<void> {
      for (const socket of sockets) socket.destroy();
      server.close();
      if (server.listening) await once(server, 'close');
    },
  };
}
