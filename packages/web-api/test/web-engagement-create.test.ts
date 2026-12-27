import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, createSession } from './scripted-harness.js';

test('Web new session can use engagement_create through the business authorization service, then task_create', async () => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const sessionId = await createSession(h, 'ctf-new-session');
    const session = ctx.screwChatSessions.getSession(sessionId);
    assert.ok(session);
    const operator = ctx.screwOperator as any;
    const target = 'https://challenge.example.test/';
    const result = await operator.engagementCreate(session, { target, name: 'CTF 授权' }, 'turn:call-1');
    assert.equal(result.isError, undefined, result.content);
    const payload = JSON.parse(result.content) as { ok: boolean; engagementId: string };
    assert.equal(payload.ok, true);
    assert.ok(ctx.screwChatSessions.sessionHasEngagement(sessionId, payload.engagementId));
    const detail = await api(`/api/engagements/${payload.engagementId}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.name, 'CTF 授权');
    assert.equal(detail.body.status, 'expiring');
    assert.equal(detail.body.usable, true);

    const fresh = ctx.screwChatSessions.getSession(sessionId);
    assert.ok(fresh);
    const task = await operator.taskCreate(
      fresh,
      {
        engagementId: payload.engagementId,
        kind: 'web',
        title: 'CTF 目标题目',
        goals: [{ text: '找到 flag' }],
      },
      () => undefined,
    );
    assert.equal(task.isError, undefined, task.content);
    const taskPayload = JSON.parse(task.content) as { ok: boolean; taskId: string };
    assert.equal(taskPayload.ok, true);
    assert.ok(ctx.screwChatSessions.sessionHasTask(sessionId, taskPayload.taskId));

    assert.throws(() => operator.engagementCreate(fresh, {}, 'turn:call-2'), /target is required/);
  } finally {
    await h.close();
  }
});
