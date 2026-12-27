import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import { createHarness } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const contract = loadContract(
  join(dirname(findOpenApiContractPath()), 'openapi.auto-continue.yaml'),
);

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error('Timed out waiting for auto-continue');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function bindTask(ctx: Context, sessionId: string, title: string): string {
  const engagement = ctx.screwEngagement.createEngagement({
    name: `Auto test ${title}`,
    authorizationRef: `AUTH-AUTO-${title}`,
    allow: [{ kind: 'host', value: 'example.test' }],
    ports: [443],
    allowedRisks: ['passive', 'active'],
    autoApproveRisks: [],
    allowedCapabilities: ['http_probe'],
    budget: { turns: 15, toolCalls: 70 },
  });
  const task = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title,
    goals: [{ text: 'Continue the test objective' }],
  }).task;
  ctx.screwChatSessions.bindEngagement(sessionId, engagement.id);
  ctx.screwChatSessions.bindTask(sessionId, engagement.id, task.id, title);
  return task.id;
}

test('0.10 auto-continue contract adds the two session switch operations', () => {
  assert.equal(contract.document.info.version, '0.10.0-auto-continue.1');
  assert.equal(contract.validator.operations().length, 95);
  const operations = contract.validator.operations();
  assert.ok(operations.some((item) => item.method === 'GET' && item.path === '/sessions/{sessionId}/auto-continue'));
  assert.ok(operations.some((item) => item.method === 'PUT' && item.path === '/sessions/{sessionId}/auto-continue'));
  assert.equal(
    contract.validator.validateSchema('SessionAutoContinue', {
      sessionId: 'session_1',
      enabled: true,
    }).valid,
    true,
  );
  assert.equal(
    contract.validator.validateSchema('SessionAutoContinueUpdate', { enabled: false }).valid,
    true,
  );
  assert.equal(contract.validator.validateSchema('SessionAutoContinueUpdate', { enabled: 'yes' }).valid, false);
});

test('auto-continue switch persists, validates and is scoped to its session', async () => {
  const h = await createHarness({});
  try {
    const session = h.ctx.screwChatSessions.createSession({
      budgetEnvelope: { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 },
    });
    const path = `/api/sessions/${session.id}/auto-continue`;
    const initial = await h.api(path);
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, { sessionId: session.id, enabled: false });

    assert.equal((await h.api('/api/sessions/session_missing/auto-continue')).status, 404);
    assert.equal((await h.api(path + '?x=1')).status, 400);
    assert.equal((await h.api(path, { method: 'PUT', json: { enabled: 'yes' } })).status, 422);
    assert.equal((await h.api(path, { method: 'PUT', json: {} })).status, 422);
    assert.equal((await h.api(path, { method: 'PUT', json: { enabled: false, extra: true } })).status, 422);

    h.ctx.screwChatSessions.archiveSession(session.id);
    const archived = await h.api(path, { method: 'PUT', json: { enabled: true } });
    assert.equal(archived.status, 422);
    assert.equal(archived.body.code, 'REFERENCE_INVALID');
  } finally {
    await h.close();
  }
});

test('auto-continue follows task events without an iteration cap and can be switched off', async () => {
  const h = await createHarness({
    chatScripts: [
      { final: 'auto-1' },
      { final: 'auto-2' },
      { final: 'auto-3' },
      { delayMs: 5_000, final: 'auto-4-should-be-stopped' },
    ],
  });
  try {
    const ctx = h.ctx;
    const session = ctx.screwChatSessions.createSession({
      budgetEnvelope: { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 },
      maxLoopIterations: 1,
    });
    const taskId = bindTask(ctx, session.id, 'auto task');
    const path = `/api/sessions/${session.id}/auto-continue`;
    const messages = async () => {
      const page = await h.api(`/api/sessions/${session.id}/messages?scope=session&limit=100`);
      return page.body.items as Array<{ role: string; text: string; state: string; turnId: string }>;
    };
    const sessionRow = () =>
      ctx.screwStore.database
        .prepare(
          'SELECT auto_continue, auto_continue_pending, auto_continue_generation FROM chat_sessions WHERE id = ?',
        )
        .get(session.id) as {
        auto_continue: number;
        auto_continue_pending: number;
        auto_continue_generation: number;
      };
    const autoReady = async (count: number) => {
      const items = await messages();
      const systems = items.filter((item) => item.role === 'system');
      const assistants = items.filter((item) => item.role === 'assistant' && item.state === 'complete');
      const row = sessionRow();
      return (
        systems.length === count &&
        systems.every((item) => item.text.startsWith('[自动续跑]')) &&
        assistants.length === count &&
        assistants[count - 1]?.text === `auto-${count}` &&
        row.auto_continue_pending === 0
      );
    };

    ctx.screwEngagement.transitionTask(taskId, 'start', 'test');
    ctx.screwEngagement.transitionTask(taskId, 'pause', 'engine');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal((await messages()).length, 0, 'disabled auto-continue must not create a turn');

    const enabled = await h.api(path, { method: 'PUT', json: { enabled: true } });
    assert.equal(enabled.status, 200);
    assert.deepEqual(enabled.body, { sessionId: session.id, enabled: true });
    await waitFor(() => autoReady(1));

    for (let i = 2; i <= 3; i += 1) {
      ctx.screwEngagement.transitionTask(taskId, 'resume', 'operator');
      ctx.screwEngagement.transitionTask(taskId, 'pause', 'engine');
      await waitFor(() => autoReady(i));
    }
    assert.equal(sessionRow().auto_continue_generation, 3);

    // A user-initiated pause must not immediately restart the task.
    ctx.screwEngagement.transitionTask(taskId, 'resume', 'operator');
    ctx.screwEngagement.transitionTask(taskId, 'pause', 'operator');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal((await messages()).length, 6);

    // A fresh engine pause arms the fourth turn; switching off aborts it.
    ctx.screwEngagement.transitionTask(taskId, 'resume', 'operator');
    ctx.screwEngagement.transitionTask(taskId, 'pause', 'engine');
    let activeTurnId: string | null = null;
    await waitFor(async () => {
      const detail = await h.api(`/api/sessions/${session.id}`);
      activeTurnId = detail.body.activeTurn?.turnId ?? null;
      return activeTurnId !== null;
    });
    const disabled = await h.api(path, { method: 'PUT', json: { enabled: false } });
    assert.equal(disabled.status, 200);
    assert.deepEqual(disabled.body, { sessionId: session.id, enabled: false });
    const stopped = await h.api(`/api/sessions/${session.id}/turns/${activeTurnId}`);
    assert.equal(stopped.body.status, 'stopped');
    assert.equal(stopped.body.reason, '自动续跑已关闭');
    await waitFor(() => sessionRow().auto_continue_pending === 0);
    assert.equal(sessionRow().auto_continue, 0);
    assert.equal((await messages()).filter((item) => item.role === 'system').length, 4);

    // No new turn after the switch is off.
    ctx.screwEngagement.transitionTask(taskId, 'resume', 'operator');
    ctx.screwEngagement.transitionTask(taskId, 'pause', 'engine');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal((await messages()).filter((item) => item.role === 'system').length, 4);
  } finally {
    await h.close();
  }
});
