import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import type {
  AgentRunEvent,
  AgentRuntime,
  AgentToolCall,
} from '@screwllum/core';
import PiPlugin, {
  PiRuntimeService,
  type PiPluginConfig,
} from '../src/index.js';
import { startMockOpenAiServer } from './support/mock-openai.js';

const workerEntryPath = fileURLToPath(new URL('../src/worker.js', import.meta.url));

function runtimeOf(ctx: Context): AgentRuntime {
  return ctx.get('screwPi') as AgentRuntime;
}

test('Pi runs in a Cordis plugin through an isolated child with only host tools', async () => {
  const mock = await startMockOpenAiServer();
  const agentDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-agent-'));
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

  const seenCalls: AgentToolCall[] = [];
  const events: AgentRunEvent[] = [];
  try {
    const runtime = runtimeOf(ctx);
    assert.equal((await runtime.probe()).available, true);

    const handle = runtime.run(
      {
        runId: 'pi-test-1',
        role: 'worker',
        prompt: 'Call the echo tool once.',
        systemPrompt: 'Use the echo tool and then answer.',
        tools: [
          {
            name: 'echo',
            description: 'Echo a string.',
            parameters: {
              type: 'object',
              properties: { text: { type: 'string' } },
              required: ['text'],
              additionalProperties: false,
            },
          },
        ],
      },
      async (call) => {
        seenCalls.push(call);
        return { content: `host echoed: ${String(call.arguments.text)}` };
      },
    );
    for await (const event of handle.events) events.push(event);
    const result = await handle.completed;

    assert.equal(result.status, 'completed', result.error);
    assert.equal(result.summary, 'Host tool result received.');
    assert.equal(seenCalls.length, 1);
    assert.equal(seenCalls[0]?.name, 'echo');
    assert.deepEqual(seenCalls[0]?.arguments, { text: 'ping-from-mock' });
    assert.ok(events.some((event) => event.message === 'pi.tool_call:echo'));

    assert.equal(mock.requests.length, 2);
    const firstTools = mock.requests[0]?.tools ?? [];
    assert.deepEqual(
      firstTools.map((tool) => tool.function?.name),
      ['echo'],
      'only host-provided tools may be declared to the model',
    );
    const secondMessages = mock.requests[1]?.messages ?? [];
    assert.ok(
      secondMessages.some(
        (message) =>
          message.role === 'tool' &&
          typeof message.content === 'string' &&
          message.content.includes('host echoed: ping-from-mock'),
      ),
      'the tool result must come back from the host handler',
    );
    assert.equal((runtime as PiRuntimeService).activeCount, 0);
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('disposing the Cordis fiber cancels an in-flight Pi run and leaves no child', async () => {
  // This server never answers: the run stays in flight until the plugin is disposed.
  const { createServer } = await import('node:http');
  const server = createServer(() => {
    // Intentionally leave the request open.
  });
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  const agentDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-agent-'));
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
  const ctx = new Context();
  await ctx.plugin(PiPlugin, {
    agentDir,
    defaultModel: 'mock/mock-model',
    startupTimeoutMs: 5_000,
    cancelGraceMs: 100,
    workerEntryPath,
    thinkingLevel: 'off',
  } satisfies PiPluginConfig);
  try {
    const runtime = runtimeOf(ctx);
    const handle = runtime.run(
      {
        runId: 'pi-test-cancel',
        role: 'worker',
        prompt: 'Wait forever.',
        tools: [],
      },
      async () => ({ content: 'not called' }),
    );
    // Wait until the worker has been created and has had a chance to call Pi.
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal((runtime as PiRuntimeService).activeCount, 1);

    const started = Date.now();
    await ctx.fiber.dispose();
    assert.ok(Date.now() - started < 3_000, 'dispose must be bounded by the cancel grace period');
    const result = await handle.completed;
    assert.equal(result.status, 'cancelled');
    assert.equal((runtime as PiRuntimeService).activeCount, 0);
  } finally {
    server.closeAllConnections();
    server.close();
    await ctx.fiber.dispose().catch(() => {});
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('Pi runtime supports two concurrent Pi sessions with independent active controls', async () => {
  const mock = await startMockOpenAiServer();
  const agentDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-concurrent-'));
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
  await ctx.plugin(PiPlugin, {
    agentDir,
    defaultModel: 'mock/mock-model',
    startupTimeoutMs: 10_000,
    cancelGraceMs: 2_000,
    workerEntryPath,
    thinkingLevel: 'off',
  });
  try {
    const runtime = runtimeOf(ctx) as PiRuntimeService;
    const echoTool = {
      name: 'echo',
      description: 'Echo a string.',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
        additionalProperties: false,
      },
    };
    const makeRun = (runId: string) =>
      runtime.run(
        {
          runId,
          role: 'worker',
          prompt: 'Call the echo tool once.',
          systemPrompt: 'Use the echo tool and then answer.',
          tools: [echoTool],
        },
        async (call) => ({ content: `host echoed: ${String(call.arguments.text)}` }),
      );
    const first = makeRun('pi-concurrent-1');
    const second = makeRun('pi-concurrent-2');
    assert.equal(runtime.activeCount, 2);
    const results = await Promise.all([first.completed, second.completed]);
    assert.deepEqual(
      results.map((result) => result.status),
      ['completed', 'completed'],
    );
    assert.equal(runtime.activeCount, 0);
    assert.ok(mock.requests.length >= 4);
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(agentDir, { recursive: true, force: true });
  }
});
