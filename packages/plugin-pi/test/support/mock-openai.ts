import { createServer, type Server } from 'node:http';
import type { Socket } from 'node:net';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

export interface MockOpenAiRequest {
  model?: string;
  messages?: Array<{ role?: string; content?: unknown; tool_calls?: unknown }>;
  tools?: Array<{ type?: string; function?: { name?: string } }>;
  stream?: boolean;
}

export interface MockOpenAiServer {
  url: string;
  requests: MockOpenAiRequest[];
  close(): Promise<void>;
}

/**
 * Minimal OpenAI chat-completions endpoint with deterministic SSE responses:
 *   1. If the request has no tool message, ask the model to call the first tool.
 *   2. After the host's tool result arrives, finish with text.
 *
 * The test provider ignores the API key. This exercises Pi's actual HTTP and
 * streaming stack without touching an external model.
 */
export async function startMockOpenAiServer(): Promise<MockOpenAiServer> {
  const requests: MockOpenAiRequest[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      let payload: MockOpenAiRequest = {};
      try {
        payload = JSON.parse(body) as MockOpenAiRequest;
      } catch {
        res.writeHead(400).end('invalid JSON');
        return;
      }
      requests.push(payload);

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });

      const id = `chatcmpl-mock-${requests.length}`;
      const created = Math.floor(Date.now() / 1000);
      const model = payload.model ?? 'mock-model';
      const hasToolMessage = (payload.messages ?? []).some(
        (message) => message.role === 'tool',
      );

      const send = (chunk: unknown): void => {
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      };
      const base = (delta: unknown, finishReason: string | null): void => {
        send({
          id,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        });
      };

      if (!hasToolMessage) {
        const toolName = payload.tools?.[0]?.function?.name ?? 'echo';
        base(
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: 'call_mock_1',
                type: 'function',
                function: {
                  name: toolName,
                  arguments: JSON.stringify({ text: 'ping-from-mock' }),
                },
              },
            ],
          },
          null,
        );
        base({}, 'tool_calls');
      } else {
        base({ role: 'assistant', content: 'Host tool result received.' }, null);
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
