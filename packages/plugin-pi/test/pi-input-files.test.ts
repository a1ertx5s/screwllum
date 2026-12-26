import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo, Socket } from 'node:net';
import { Context } from '@deepseek-ai/cordis';
import type { AgentRunRequest } from '@screwllum/core';
import PiPlugin, { PiRuntimeService, type PiPluginConfig } from '../src/index.js';

const workerEntryPath = fileURLToPath(new URL('../src/worker.js', import.meta.url));

test('Pi worker stages request.inputFiles in its scratch cwd where builtin read can access them', async () => {
  const requests: Array<{ messages?: Array<{ role?: string; content?: unknown }> }> = [];
  const sockets = new Set<Socket>();
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
    });
    req.on('end', () => {
      const payload = JSON.parse(body) as {
        model?: string;
        messages?: Array<{ role?: string; content?: unknown; tool_calls?: unknown[] }>;
      };
      requests.push(payload);
      const hasToolMessage = (payload.messages ?? []).some((message) => message.role === 'tool');
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      const id = `chatcmpl-input-${requests.length}`;
      const created = Math.floor(Date.now() / 1000);
      const base = (delta: unknown, finishReason: string | null): void => {
        res.write(
          `data: ${JSON.stringify({
            id,
            object: 'chat.completion.chunk',
            created,
            model: payload.model ?? 'mock-model',
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`,
        );
      };
      if (!hasToolMessage) {
        base(
          {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: 'call_read_artifact',
                type: 'function',
                function: { name: 'read', arguments: JSON.stringify({ path: 'flat_fsm.ppm' }) },
              },
            ],
          },
          null,
        );
        base({}, 'tool_calls');
      } else {
        base({ role: 'assistant', content: 'Artifact read complete.' }, null);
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

  const dir = mkdtempSync(join(tmpdir(), 'screwllum-pi-input-'));
  const agentDir = join(dir, 'pi');
  const sourcePath = join(dir, 'flat_fsm.ppm');
  const artifactContent = 'P6-ARTIFACT-CONTENT-42';
  writeFileSync(sourcePath, artifactContent);
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(agentDir, 'models.json'),
    JSON.stringify({
      providers: {
        mock: {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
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
  const config: PiPluginConfig = {
    agentDir,
    defaultModel: 'mock/mock-model',
    startupTimeoutMs: 10_000,
    cancelGraceMs: 2_000,
    workerEntryPath,
    thinkingLevel: 'off',
  };
  const ctx = new Context();
  await ctx.plugin(PiPlugin, config);
  try {
    const runtime = ctx.get('screwPi') as PiRuntimeService;
    const request: AgentRunRequest = {
      runId: 'pi-input-files-test',
      role: 'worker',
      prompt: 'Read flat_fsm.ppm from your scratch directory.',
      systemPrompt: 'Use read on the attached file.',
      tools: [],
      builtinTools: true,
      inputFiles: [{ name: 'flat_fsm.ppm', path: sourcePath }],
    };
    const handle = runtime.run(
      request,
      async () => ({ content: 'custom tools are unused', isError: true }),
      {
        builtinToolGate: {
          before: () => ({ allow: true }),
          after: () => ({}),
        },
      },
    );
    const result = await handle.completed;
    assert.equal(result.status, 'completed', result.error);
    assert.equal(result.summary, 'Artifact read complete.');
    assert.equal(requests.length, 2);
    const toolMessage = (requests[1]?.messages ?? []).find((message) => message.role === 'tool');
    assert.match(JSON.stringify(toolMessage?.content), new RegExp(artifactContent));
    assert.equal(runtime.activeCount, 0);
  } finally {
    await ctx.fiber.dispose();
    for (const socket of sockets) socket.destroy();
    server.close();
    if (server.listening) await once(server, 'close');
    rmSync(dir, { recursive: true, force: true });
  }
});
