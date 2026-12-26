import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { Socket } from 'node:net';
import { Context } from '@deepseek-ai/cordis';
import type {
  AgentToolCall,
  AgentToolSpec,
  ChatAgentRuntime,
  ChatRuntimeEvent,
} from '@screwllum/core';
import PiPlugin, { PiRuntimeService, type PiPluginConfig } from '../src/index.js';
import { startMockOpenAiServer } from './support/mock-openai.js';

const workerEntryPath = fileURLToPath(new URL('../src/worker.js', import.meta.url));

const echoTool: AgentToolSpec = {
  name: 'echo',
  label: 'Echo',
  description: 'Echo a string back to the model.',
  parameters: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false,
  },
};

function writeModels(agentDir: string, baseUrl: string): void {
  writeFileSync(
    join(agentDir, 'models.json'),
    JSON.stringify({
      providers: {
        mock: {
          baseUrl: `${baseUrl}/v1`,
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
}

function configFor(agentDir: string): PiPluginConfig {
  return {
    agentDir,
    defaultModel: 'mock/mock-model',
    startupTimeoutMs: 10_000,
    cancelGraceMs: 2_000,
    workerEntryPath,
    thinkingLevel: 'off',
  };
}

test('Pi chat runtime persists native session context across turns and streams assistant text', async () => {
  const mock = await startMockOpenAiServer();
  const agentDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-chat-'));
  writeModels(agentDir, mock.url);
  const sessionDir = join(agentDir, 'chats');
  const ctx = new Context();
  await ctx.plugin(PiPlugin, configFor(agentDir));
  try {
    const chat = ctx.get('screwPiChat') as ChatAgentRuntime;
    const runtime = ctx.get('screwPi') as PiRuntimeService;
    const calls: AgentToolCall[] = [];
    const handler = async (call: AgentToolCall) => {
      calls.push(call);
      return { content: `host echoed: ${String(call.arguments.text)}` };
    };
    const firstEvents: ChatRuntimeEvent[] = [];
    const first = chat.runTurn(
      {
        sessionId: 'session_persist',
        turnId: 'turn_1',
        prompt: 'First turn: call echo.',
        systemPrompt: 'Use echo when needed and answer the user.',
        tools: [echoTool],
        cwd: sessionDir,
        sessionDir,
      },
      handler,
      { onEvent: (event) => firstEvents.push(event) },
    );
    const firstResult = await first.completed;
    assert.equal(firstResult.status, 'completed', firstResult.error);
    assert.equal(firstResult.summary, 'Host tool result received.');
    assert.ok(firstResult.piSessionFile !== undefined);
    assert.ok(firstResult.piSessionFile.startsWith(sessionDir));
    assert.ok(existsSync(firstResult.piSessionFile));
    assert.equal(firstEvents.some((event) => event.type === 'assistant.delta'), true);
    assert.equal(
      firstEvents.some((event) => event.type === 'assistant.message' && event.text.includes('Host tool result')),
      true,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.name, 'echo');
    assert.equal(runtime.activeCount, 0);
    assert.equal(mock.requests.length, 2);
    assert.deepEqual(
      (mock.requests[0]?.tools ?? []).map((tool) => tool.function?.name),
      ['echo'],
    );

    const secondEvents: ChatRuntimeEvent[] = [];
    const second = chat.runTurn(
      {
        sessionId: 'session_persist',
        turnId: 'turn_2',
        prompt: 'Second turn: what did the host return?',
        systemPrompt: 'Use echo when needed and answer the user.',
        tools: [echoTool],
        cwd: sessionDir,
        sessionDir,
        piSessionFile: firstResult.piSessionFile,
      },
      handler,
      { onEvent: (event) => secondEvents.push(event) },
    );
    const secondResult = await second.completed;
    assert.equal(secondResult.status, 'completed', secondResult.error);
    assert.equal(secondResult.piSessionFile, firstResult.piSessionFile);
    assert.ok(secondEvents.some((event) => event.type === 'assistant.message'));
    assert.equal(calls.length, 1, 'the persisted session must not replay old tool calls');
    assert.equal(mock.requests.length, 3);
    const secondRequest = JSON.stringify(mock.requests[2]?.messages ?? []);
    assert.match(secondRequest, /First turn: call echo\./);
    assert.match(secondRequest, /host echoed: ping-from-mock/);
    assert.match(secondRequest, /Second turn: what did the host return\?/);
    assert.equal(runtime.activeCount, 0);
    for (const request of mock.requests) {
      assert.deepEqual(
        (request.tools ?? []).map((tool) => tool.function?.name),
        ['echo'],
        'chat turns must not expose Pi builtin or hidden tools',
      );
    }
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('two Pi chat sessions run concurrently without sharing context', async () => {
  const mock = await startMockOpenAiServer();
  const agentDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-chat-concurrent-'));
  writeModels(agentDir, mock.url);
  const sessionDir = join(agentDir, 'chats');
  const ctx = new Context();
  await ctx.plugin(PiPlugin, configFor(agentDir));
  try {
    const chat = ctx.get('screwPiChat') as ChatAgentRuntime;
    const runtime = ctx.get('screwPi') as PiRuntimeService;
    const handler = async (call: AgentToolCall) => ({
      content: `host echoed: ${String(call.arguments.text)}`,
    });
    const run = (sessionId: string, prompt: string) =>
      chat.runTurn(
        {
          sessionId,
          turnId: 'turn_1',
          prompt,
          systemPrompt: 'Use echo when needed and answer the user.',
          tools: [echoTool],
          cwd: sessionDir,
          sessionDir,
        },
        handler,
      );
    const a = run('session_a', 'Session A first prompt');
    const b = run('session_b', 'Session B first prompt');
    assert.equal(runtime.activeCount, 2);
    const [aResult, bResult] = await Promise.all([a.completed, b.completed]);
    assert.equal(aResult.status, 'completed', aResult.error);
    assert.equal(bResult.status, 'completed', bResult.error);
    assert.ok(aResult.piSessionFile !== undefined && bResult.piSessionFile !== undefined);
    assert.notEqual(aResult.piSessionFile, bResult.piSessionFile);
    assert.ok(existsSync(aResult.piSessionFile));
    assert.ok(existsSync(bResult.piSessionFile));
    assert.equal(runtime.activeCount, 0);
    const all = JSON.stringify(mock.requests.map((request) => request.messages ?? []));
    assert.match(all, /Session A first prompt/);
    assert.match(all, /Session B first prompt/);
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test('aborting a Pi chat turn cancels the worker and releases all active controls', async () => {
  const sockets = new Set<Socket>();
  const server: Server = createServer((req) => {
    // Read the request but never answer; the chat turn remains in flight.
    req.resume();
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const agentDir = mkdtempSync(join(tmpdir(), 'screwllum-pi-chat-abort-'));
  writeModels(agentDir, `http://127.0.0.1:${address.port}`);
  const sessionDir = join(agentDir, 'chats');
  const ctx = new Context();
  await ctx.plugin(PiPlugin, configFor(agentDir));
  try {
    const chat = ctx.get('screwPiChat') as ChatAgentRuntime;
    const runtime = ctx.get('screwPi') as PiRuntimeService;
    const handle = chat.runTurn(
      {
        sessionId: 'session_abort',
        turnId: 'turn_abort',
        prompt: 'This turn will be cancelled.',
        systemPrompt: 'Answer the user.',
        tools: [echoTool],
        cwd: sessionDir,
        sessionDir,
      },
      async () => ({ content: 'never called' }),
    );
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(runtime.activeCount, 1);
    await handle.abort('test abort');
    const result = await handle.completed;
    assert.equal(result.status, 'cancelled', result.error);
    assert.equal(runtime.activeCount, 0);
    assert.ok(existsSync(sessionDir));
  } finally {
    await ctx.fiber.dispose();
    for (const socket of sockets) socket.destroy();
    server.close();
    if (server.listening) await once(server, 'close');
    rmSync(agentDir, { recursive: true, force: true });
  }
});
