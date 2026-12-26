import test from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import type { AgentRuntime, AgentToolCall } from '@screwllum/core';
import { FakePiPlugin } from '../src/index.js';

test('fake screwPi plugin implements the AgentRuntime contract', async () => {
  const ctx = new Context();
  await ctx.plugin(FakePiPlugin, {
    toolCalls: [{ name: 'echo', arguments: { text: 'ping' } }],
    summary: 'done',
  });
  try {
    const runtime = ctx.get('screwPi') as AgentRuntime;
    assert.equal((await runtime.probe()).available, true);
    const calls: AgentToolCall[] = [];
    const handle = runtime.run(
      {
        runId: 'fake-test',
        role: 'worker',
        prompt: 'test',
        tools: [{ name: 'echo', description: 'echo', parameters: { type: 'object' } }],
      },
      (call) => {
        calls.push(call);
        return { content: 'ok' };
      },
    );
    const events = [];
    for await (const event of handle.events) events.push(event);
    const result = await handle.completed;
    assert.equal(result.status, 'completed');
    assert.equal(result.summary, 'done');
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.name, 'echo');
    assert.ok(events.length >= 2);
  } finally {
    await ctx.fiber.dispose();
  }
});
