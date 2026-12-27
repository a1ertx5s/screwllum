import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo, Socket } from 'node:net';
import { Context } from '@deepseek-ai/cordis';
import PiPlugin, { defaultPiPluginConfig } from '@screwllum/plugin-pi';
import { FakeExecutorPlugin } from '@screwllum/testkit';
import {
  ApprovalPlugin,
  ArtifactPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  EnginePlugin,
  EvidencePlugin,
  FindingPlugin,
  OperatorPlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
} from '../src/index.js';

interface ScriptRequest {
  model?: string;
  messages?: Array<{
    role?: string;
    content?: unknown;
    tool_calls?: unknown[];
  }>;
  tools?: Array<{ function?: { name?: string } }>;
}

function text(value: unknown): string {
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

async function startScriptedOperatorServer(): Promise<{
  url: string;
  requests: ScriptRequest[];
  close(): Promise<void>;
}> {
  const requests: ScriptRequest[] = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload = JSON.parse(body) as ScriptRequest;
      requests.push(payload);
      const messages = payload.messages ?? [];
      const assistantCalls = messages.filter(
        (message) =>
          message.role === 'assistant' &&
          Array.isArray(message.tool_calls) &&
          message.tool_calls.length > 0,
      );
      const toolMessages = messages.filter((message) => message.role === 'tool');
      let toolCall: { name: string; arguments: unknown } | undefined;
      let finalText = 'Done.';
      if (assistantCalls.length === 0) {
        toolCall = {
          name: 'engagement_create',
          arguments: {
            name: 'Real Pi chat engagement',
            authorizationRef: 'AUTH-PI-CHAT-E2E',
            allow: [{ kind: 'domain', value: 'example.test' }],
            allowedRisks: ['passive'],
            autoApproveRisks: ['passive'],
          },
        };
      } else if (assistantCalls.length === 1) {
        const lastTool = toolMessages[toolMessages.length - 1];
        const content = text(lastTool?.content);
        const engagementId = /eng_[0-9a-f]{16}/.exec(content)?.[0] ?? '';
        toolCall = {
          name: 'task_create',
          arguments: {
            engagementId,
            title: 'Real Pi chat task',
            description: 'Created through isolated Operator Pi',
            goals: [{ text: 'Verify the operator tool loop' }],
          },
        };
      } else {
        finalText = 'Created the engagement and task through the authorized chat tools.';
      }

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const id = `chatcmpl-real-chat-${requests.length}`;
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
                id: `call_real_chat_${requests.length}`,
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

test('real PiChatRuntime invokes host control tools, binds the task, and uses returned IDs', async () => {
  const mock = await startScriptedOperatorServer();
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-chat-e2e-'));
  const agentDir = join(dir, 'pi');
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(agentDir, 'models.json'),
    JSON.stringify({
      providers: {
        mock: {
          baseUrl: `${mock.url}/v1`,
          api: 'openai-completions',
          apiKey: 'screwllum-test-key',
          models: [
            {
              id: 'mock-model',
              name: 'Mock Model',
              reasoning: false,
              input: ['text'],
              contextWindow: 32_000,
              maxTokens: 1_024,
            },
          ],
        },
      },
    }),
  );
  const ctx = new Context();
  try {
    await ctx.plugin(StorePlugin, { path: join(dir, 'db.sqlite') });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(FindingPlugin);
    await ctx.plugin(PolicyPlugin);
    await ctx.plugin(EvidencePlugin, { dir: join(dir, 'evidence') });
    await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
    await ctx.plugin(ToolsPlugin);
    await ctx.plugin(FakeExecutorPlugin, {
      result: { ok: true, data: { status: 200, body: 'ok' } },
    });
    const piConfig = defaultPiPluginConfig(agentDir);
    piConfig.defaultModel = 'mock/mock-model';
    await ctx.plugin(PiPlugin, piConfig);
    await ctx.plugin(EnginePlugin);
    await ctx.plugin(ChatSessionsPlugin);
    await ctx.plugin(ArtifactPlugin, { dir: join(dir, 'artifacts') });
    await ctx.plugin(OperatorPlugin, {
      sessionDir: join(dir, 'chat'),
      reportDir: join(dir, 'reports'),
    });

    const session = ctx.screwOperator.createSession();
    const events = [];
    for await (const event of ctx.screwOperator.send(
      session.id,
      'Please create the authorized example.test engagement and task.',
    )) {
      events.push(event);
    }
    const finished = events[events.length - 1];
    assert.equal(finished?.type, 'turn.finished');
    assert.equal(finished?.status, 'completed', finished?.error);
    const bound = ctx.screwOperator.getSession(session.id);
    assert.ok(bound?.engagementId !== null && bound?.engagementId !== undefined);
    assert.ok(bound?.taskId !== null && bound?.taskId !== undefined);
    assert.equal(ctx.screwEngagement.getTaskDetails(bound.taskId)?.task.title, 'Real Pi chat task');
    assert.ok(bound.piSessionFile !== null && existsSync(bound.piSessionFile));
    const toolCalls = ctx.screwChatSessions.listToolCalls(session.id);
    assert.deepEqual(toolCalls.map((call) => call.toolName), ['engagement_create', 'task_create']);
    assert.ok(toolCalls.every((call) => call.status === 'completed'));
    const messages = ctx.screwChatSessions.listMessages(session.id);
    const finalAssistant = messages.filter((message) => message.role === 'assistant').pop();
    assert.match(JSON.stringify(finalAssistant?.content), /Created the engagement and task/);

    assert.ok(mock.requests.length >= 3);
    for (const request of mock.requests) {
      const names = (request.tools ?? [])
        .map((tool) => tool.function?.name)
        .filter((name): name is string => name !== undefined);
      assert.equal(names.includes('engagement_create'), true);
      assert.equal(names.includes('task_create'), true);
      assert.equal(names.some((name) => ['bash', 'read', 'write'].includes(name)), false);
      assert.equal(names.includes('file_read'), true);
      assert.equal(names.includes('web_fetch'), true);
      assert.equal(names.length, 19);
    }
    const secondRequest = JSON.stringify(mock.requests[1]?.messages ?? []);
    assert.match(secondRequest, /eng_[0-9a-f]{16}/);
    const thirdRequest = JSON.stringify(mock.requests[2]?.messages ?? []);
    assert.match(thirdRequest, /task_[0-9a-f]{16}/);
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
