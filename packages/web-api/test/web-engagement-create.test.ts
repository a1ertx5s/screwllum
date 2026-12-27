import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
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

test('Web-profile Operator can web_fetch within its session business Engagement', async () => {
  const h = await createHarness({});
  let receivedToken: string | undefined;
  const server = createServer((request, response) => {
    if (request.url !== '/challenges' || request.method !== 'GET') {
      response.writeHead(404);
      response.end('missing');
      return;
    }
    receivedToken =
      typeof request.headers['benchmark_token'] === 'string'
        ? request.headers['benchmark_token']
        : undefined;
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ challenges: ['warmup'] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  try {
    const { ctx } = h;
    const sessionId = await createSession(h, 'web-operator-web-fetch');
    const session = ctx.screwChatSessions.getSession(sessionId);
    assert.ok(session);
    const operator = ctx.screwOperator as any;
    const engagement = await operator.engagementCreate(
      session,
      { target: `http://127.0.0.1:${port}/`, name: 'Web read authorization' },
      'turn:call-1',
    );
    assert.equal(engagement.isError, undefined, engagement.content);
    const engagementPayload = JSON.parse(engagement.content) as {
      ok: boolean;
      engagementId: string;
    };
    assert.equal(engagementPayload.ok, true);

    const fetched = await operator.webFetch(
      ctx.screwChatSessions.getSession(sessionId),
      {
        url: `http://127.0.0.1:${port}/challenges`,
        headers: { BENCHMARK_TOKEN: 'web-profile-token' },
      },
      undefined,
    );
    assert.equal(fetched.isError, undefined, fetched.content);
    const fetchedPayload = JSON.parse(fetched.content) as {
      ok: boolean;
      status: number;
      body: string;
      engagementId: string;
    };
    assert.equal(fetchedPayload.ok, true);
    assert.equal(fetchedPayload.status, 200);
    assert.equal(fetchedPayload.engagementId, engagementPayload.engagementId);
    assert.equal(JSON.parse(fetchedPayload.body).challenges[0], 'warmup');
    assert.equal(receivedToken, 'web-profile-token');
  } finally {
    await h.close();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  }
});
