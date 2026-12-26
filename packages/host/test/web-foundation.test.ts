import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  ApprovalPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  EventsPlugin,
  IdempotencyPlugin,
  NotificationsPlugin,
  SettingsPlugin,
  StorePlugin,
  WorkspacePlugin,
} from '../src/index.js';

const ENVELOPE = {
  maxTotalTurns: 45,
  maxTotalToolCalls: 240,
  maxTopups: 2,
};

test('screwEvents commits with the mutation, replays by cursor and expires old cursors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-events-'));
  const dbPath = join(dir, 'events.db');
  let ctx = new Context();
  try {
    await ctx.plugin(StorePlugin, { path: dbPath });
    await ctx.plugin(EventsPlugin, {});
    const events = ctx.screwEvents;
    const epoch = events.epoch;
    const baseline = events.headCursor();
    assert.deepEqual(events.resolveCursor(baseline), { valid: true, seq: 0 });
    assert.deepEqual(events.resolveCursor('not-a-cursor'), { valid: false, reason: 'unknown' });

    let committedCallbacks = 0;
    const first = ctx.screwStore.transaction(() => {
      const event = events.append({
        type: 'session.updated',
        sessionId: 'ses-1',
        payload: { title: 'first' },
      });
      ctx.screwStore.afterCommit(() => {
        committedCallbacks += 1;
      });
      return event;
    });
    assert.equal(committedCallbacks, 1);
    assert.equal(first.eventId, events.eventIdForSeq(1));
    assert.equal(first.type, 'session.updated');
    assert.equal(first.sessionId, 'ses-1');
    assert.equal(first.taskId, null);
    assert.deepEqual(events.resolveCursor(first.eventId), { valid: true, seq: 1 });
    assert.equal(events.readAfter(0).length, 1);
    assert.equal(events.headSeq(), 1);

    let rolledBackCallback = 0;
    assert.throws(() => {
      ctx.screwStore.transaction(() => {
        events.append({ type: 'session.updated', sessionId: 'ses-rollback', payload: {} });
        ctx.screwStore.afterCommit(() => {
          rolledBackCallback += 1;
        });
        throw new Error('rollback');
      });
    }, /rollback/);
    assert.equal(rolledBackCallback, 0);
    assert.equal(events.headSeq(), 1);

    const pendingWait = events.waitForChange(1, 1_000);
    await new Promise((resolve) => setTimeout(resolve, 5));
    events.append({ type: 'session.updated', sessionId: 'ses-2', payload: { title: 'second' } });
    assert.equal(await pendingWait, 'event');
    assert.equal(await events.waitForChange(2, 10), 'timeout');
    const controller = new AbortController();
    const abortedWait = events.waitForChange(2, 1_000, controller.signal);
    controller.abort();
    assert.equal(await abortedWait, 'aborted');

    const oldEvent = events.append({
      type: 'session.updated',
      sessionId: 'ses-old',
      payload: { old: true },
      occurredAt: new Date(0).toISOString(),
    });
    assert.equal(events.prune(new Date(), 60_000), 1);
    assert.deepEqual(events.resolveCursor(baseline), { valid: false, reason: 'expired' });
    assert.deepEqual(events.resolveCursor(oldEvent.eventId), { valid: true, seq: 3 });
    assert.equal(events.headSeq(), 3);

    await ctx.fiber.dispose();
    ctx = new Context();
    await ctx.plugin(StorePlugin, { path: dbPath });
    await ctx.plugin(EventsPlugin, {});
    assert.equal(ctx.screwEvents.epoch, epoch);
    assert.equal(ctx.screwEvents.headSeq(), 3);
    assert.deepEqual(ctx.screwEvents.resolveCursor(baseline), { valid: false, reason: 'expired' });
    assert.deepEqual(ctx.screwEvents.resolveCursor(oldEvent.eventId), { valid: true, seq: 3 });
  } finally {
    await ctx.fiber.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('screwIdempotency replays matching input, conflicts on a different hash and expires records', async () => {
  const ctx = new Context();
  try {
    await ctx.plugin(StorePlugin, { path: ':memory:' });
    await ctx.plugin(IdempotencyPlugin, {});
    const service = ctx.screwIdempotency;
    assert.deepEqual(service.lookup('POST /x', 'hash-a'), { kind: 'miss' });
    const saved = service.save({
      scopeKey: 'POST /x',
      requestHash: 'hash-a',
      statusCode: 201,
      response: { id: 'created-1' },
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    assert.equal(saved.expiresAt, '2026-01-02T00:00:00.000Z');
    const replay = service.lookup('POST /x', 'hash-a', new Date('2026-01-01T12:00:00.000Z'));
    assert.equal(replay.kind, 'replay');
    if (replay.kind === 'replay') {
      assert.equal(replay.record.statusCode, 201);
      assert.deepEqual(replay.record.response, { id: 'created-1' });
    }
    assert.deepEqual(
      service.lookup('POST /x', 'hash-b', new Date('2026-01-01T12:00:00.000Z')),
      { kind: 'conflict' },
    );
    assert.deepEqual(service.lookup('POST /x', 'hash-a', new Date('2026-01-02T00:00:00.000Z')), {
      kind: 'miss',
    });
    assert.equal(service.prune(new Date('2026-01-03T00:00:00.000Z')), 0);
  } finally {
    await ctx.fiber.dispose();
  }
});

test('settings and workspace read models expose frozen defaults, filters and counts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-read-models-'));
  const modelsPath = join(dir, 'models.json');
  const writeModels = (modelId = 'auto/deepseek-v4.1-flash'): void => {
    writeFileSync(
      modelsPath,
      JSON.stringify({
        providers: {
          'local-gateway': {
            baseUrl: 'http://127.0.0.1:3425/v1',
            api: 'openai-completions',
            apiKey: 'sk-this-must-never-be-returned',
            name: '本地示例',
            models: [{ id: modelId, name: 'Local DeepSeek' }],
          },
        },
      }),
    );
  };
  writeModels();
  const ctx = new Context();
  try {
    await ctx.plugin(StorePlugin, { path: ':memory:' });
    await ctx.plugin(ChatSessionsPlugin);
    await ctx.plugin(EventsPlugin, {});
    await ctx.plugin(SettingsPlugin, {
      modelsJsonPath: modelsPath,
      defaultModel: 'local-gateway/auto/deepseek-v4.1-flash',
    });
    await ctx.plugin(WorkspacePlugin);
    await ctx.plugin(NotificationsPlugin);
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(ApprovalPlugin, { ttlMs: 300_000, pollIntervalMs: 100 });

    const settings = ctx.screwSettings.snapshot('2026-01-01T00:00:00.000Z');
    assert.equal(settings.version, 1);
    assert.equal(settings.defaultsVersion, 1);
    assert.deepEqual(settings.defaults, { workers: 3, turns: 15, calls: 70 });
    assert.equal(settings.providers.length, 1);
    assert.equal(settings.providers[0]?.protocol, 'openai_compatible');
    assert.equal(settings.providers[0]?.models[0]?.remoteName, 'auto/deepseek-v4.1-flash');
    assert.equal(JSON.stringify(settings).includes('sk-this-must-never-be-returned'), false);
    assert.equal(settings.providers[0]?.credentialRef, 'pi:local-gateway');
    assert.equal(settings.allocation.assignment.shared, 'local-gateway/auto/deepseek-v4.1-flash');

    writeModels('auto/deepseek-v4.2');
    const changed = ctx.screwSettings.snapshot('2026-01-01T00:01:00.000Z');
    assert.equal(changed.version, 2);
    assert.equal(changed.defaultsVersion, 2);
    assert.equal(ctx.screwSettings.snapshot('2026-01-01T00:02:00.000Z').version, 2);

    const create = (title: string) =>
      ctx.screwChatSessions.createSession({
        title,
        budgetEnvelope: ENVELOPE,
        approvalMode: 'human',
        loopMode: 'single',
        maxLoopIterations: 8,
      });
    const alpha = create('复核 Alpha');
    const beta = create('复核 Beta');
    const gamma = create('Gamma');
    ctx.screwStore.database
      .prepare('UPDATE chat_sessions SET pinned = 1, last_activity_at = ? WHERE id = ?')
      .run('2026-01-02T00:00:00.000Z', beta.id);
    ctx.screwChatSessions.archiveSession(gamma.id);

    const openPage = ctx.screwWorkspace.listSessions({ limit: 1 });
    assert.equal(openPage.total, 2);
    assert.equal(openPage.items.length, 1);
    assert.equal(openPage.items[0]?.sessionId, beta.id);
    assert.equal(openPage.items[0]?.pinned, true);
    assert.equal(openPage.items[0]?.version, 1);
    assert.equal(openPage.items[0]?.taskIds.length, 0);
    assert.equal(ctx.screwWorkspace.listSessions({ limit: 1, offset: 1 }).items[0]?.sessionId, alpha.id);
    assert.equal(ctx.screwWorkspace.listSessions({ query: 'Beta' }).total, 1);
    assert.equal(ctx.screwWorkspace.listSessions({ pinned: true }).total, 1);
    assert.equal(ctx.screwWorkspace.listSessions({ state: 'archived' }).items[0]?.sessionId, gamma.id);
    assert.equal(ctx.screwWorkspace.listSessions({ state: 'all' }).total, 3);
    assert.equal(ctx.screwWorkspace.listSessions({ query: '   ' }).total, 2);

    const engagement = ctx.screwEngagement.createEngagement({
      name: '待审授权',
      authorizationRef: 'lab-test',
      allow: [{ kind: 'host', value: 'localhost' }],
      allowedRisks: ['passive'],
      autoApproveRisks: [],
      allowedCapabilities: ['http_probe'],
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      title: '待审任务',
      goals: [{ text: '检查入口' }],
    });
    ctx.screwChatSessions.bindEngagement(alpha.id, engagement.id);
    ctx.screwChatSessions.bindTask(alpha.id, engagement.id, task.task.id, task.task.title);
    const approval = ctx.screwApprovals.request({
      taskId: task.task.id,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'digest-1',
      risk: 'passive',
      summary: '检查入口状态',
      details: {},
    });
    assert.equal(approval.status, 'pending');

    const dashboard = ctx.screwWorkspace.dashboard(new Date('2026-01-03T00:00:00.000Z'));
    assert.equal(dashboard.cursor, ctx.screwEvents.headCursor());
    assert.equal(dashboard.dashboard.tasks.all, 1);
    assert.equal(dashboard.dashboard.tasks.draft, 1);
    assert.equal(dashboard.dashboard.tasks.pendingApproval, 1);
    assert.equal(dashboard.dashboard.pendingApprovals, 1);
    assert.equal(dashboard.dashboard.todos, 1);
    assert.equal(dashboard.dashboard.recentTasks[0]?.taskId, task.task.id);
    assert.equal(dashboard.dashboard.recentTasks[0]?.pendingApprovalIds[0], approval.id);
    assert.equal(dashboard.dashboard.recentSessions.length, 3);

    const notifications = ctx.screwNotifications.list();
    assert.equal(notifications.total, 1);
    assert.equal(notifications.unreadCount, 1);
    assert.equal(notifications.items[0]?.kind, 'approval');
    assert.equal(notifications.items[0]?.target.id, approval.id);
    assert.equal(ctx.screwNotifications.list({ unread: false }).total, 0);
    assert.equal(ctx.screwNotifications.list({ kind: 'finding' }).total, 0);
  } finally {
    await ctx.fiber.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
