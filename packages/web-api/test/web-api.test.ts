import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createScrewllumRuntime } from '@screwllum/composition';
import {
  createTempWorkspace,
  parseSseFrames,
  readSseFrames,
  type ParsedSseFrame,
} from '@screwllum/testkit';
import {
  WebApiPlugin,
  loadContract,
  findOpenApiContractPath,
  WEB_OPS_CONTRACT_VERSION,
  type ContractValidator,
  type ProblemBody,
} from '../src/index.js';

const ENVELOPE = { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 };

async function readOneSseFrame(
  response: Response,
  timeoutMs = 1_500,
): Promise<ParsedSseFrame> {
  const iterator = readSseFrames(response.body!)[Symbol.asyncIterator]();
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      iterator.next(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out waiting for an SSE frame')), timeoutMs);
        timer.unref?.();
      }),
    ]);
    assert.equal(result.done, false, 'SSE stream ended before the expected frame');
    return result.value;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    await iterator.return?.(undefined);
  }
}

function sseEvent(frame: ParsedSseFrame): Record<string, unknown> {
  assert.ok(frame.data !== undefined, 'SSE frame has data');
  const event = JSON.parse(frame.data) as Record<string, unknown>;
  assert.equal(frame.id, event.eventId);
  assert.equal(frame.event, event.type);
  return event;
}

test('M1 Web API serves the frozen batch A snapshot, SSE and static frontend', async (t) => {
  const workspace = createTempWorkspace('screwllum-web-api-');
  const modelsPath = workspace.path('models.json');
  const writeModels = (modelId = 'auto/deepseek-v4.1-flash'): void => {
    writeFileSync(
      modelsPath,
      JSON.stringify({
        providers: {
          'local-gateway': {
            baseUrl: 'http://127.0.0.1:3425/v1',
            api: 'openai-completions',
            apiKey: 'sk-secret-never-in-settings',
            models: [{ id: modelId, name: 'Local DeepSeek' }],
          },
        },
      }),
    );
  };
  writeModels();
  const staticDir = workspace.path('ui');
  mkdirSync(join(staticDir, 'assets'), { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><div id="root"></div>');
  writeFileSync(join(staticDir, 'assets', 'app.js'), 'globalThis.__webMvp = true;');

  const ctx = await createScrewllumRuntime({
    profile: 'web',
    storePath: workspace.path('screwllum.db'),
    agentDir: workspace.path('pi'),
    modelsJsonPath: modelsPath,
    model: 'local-gateway/auto/deepseek-v4.1-flash',
    chatDir: workspace.path('chat'),
    reportDir: workspace.path('reports'),
    artifactDir: workspace.path('artifacts'),
    evidenceDir: workspace.path('evidence'),
  });
  await ctx.plugin(WebApiPlugin, {
    host: '127.0.0.1',
    port: 0,
    staticDir,
    heartbeatMs: 40,
  });
  const base = ctx.screwWebApi.url;
  const { document, validator } = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.ops.yaml'));
  assert.equal(document.info.version, WEB_OPS_CONTRACT_VERSION);
  const assertSchema = (name: string, value: unknown): void => {
    const result = validator.validateSchema(name, value);
    assert.equal(result.valid, true, `${name} did not validate: ${JSON.stringify(result.errors.slice(0, 5))}`);
  };
  let baselineCursor = '';
  let alphaId = '';
  let betaId = '';
  let gammaId = '';
  let pendingApprovalId = '';
  let sessionView: Record<string, unknown> | undefined;
  try {
    await t.test('empty workspace: dashboard, settings, notifications and sessions match frozen schemas', async () => {
      for (const [path, schema] of [
        ['/api/dashboard', 'Dashboard'],
        ['/api/settings', 'Settings'],
        ['/api/notifications', 'NotificationPage'],
        ['/api/sessions', 'SessionPage'],
      ] as const) {
        const response = await fetch(base + path);
        assert.equal(response.status, 200, `${path} must return 200`);
        const cursor = response.headers.get('x-event-cursor');
        const syncedAt = response.headers.get('x-synced-at');
        const requestId = response.headers.get('x-request-id');
        assert.ok(cursor !== null && cursor.length > 0, `${path} X-Event-Cursor`);
        assert.ok(ctx.screwEvents.resolveCursor(cursor).valid, `${path} cursor must resolve`);
        assert.match(syncedAt ?? '', /Z$/);
        assert.ok(Number.isFinite(Date.parse(syncedAt ?? '')));
        assert.match(requestId ?? '', /^req_[0-9a-f]{16}$/);
        assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
        const body: unknown = await response.json();
        assertSchema(schema, body);
        if (path === '/api/dashboard') {
          baselineCursor = cursor;
          const dashboard = body as {
            tasks: { all: number; pendingApproval: number };
            pendingApprovals: number;
            todos: number;
            recentTasks: unknown[];
            recentSessions: unknown[];
            asOf: string;
          };
          assert.equal(dashboard.tasks.all, 0);
          assert.equal(dashboard.tasks.pendingApproval, 0);
          assert.equal(dashboard.pendingApprovals, 0);
          assert.equal(dashboard.todos, 0);
          assert.deepEqual(dashboard.recentTasks, []);
          assert.deepEqual(dashboard.recentSessions, []);
          assert.equal(dashboard.asOf, syncedAt);
        }
        if (path === '/api/settings') {
          const settings = body as {
            providers: Array<{ providerId: string; credentialRef: string | null; models: Array<{ modelId: string }> }>;
            defaults: Record<string, number>;
            allocation: { assignment: Record<string, string> };
          };
          assert.deepEqual(settings.defaults, { workers: 3, turns: 15, calls: 70 });
          assert.equal(settings.providers[0]?.providerId, 'local-gateway');
          assert.equal(settings.providers[0]?.models[0]?.modelId, 'auto/deepseek-v4.1-flash');
          assert.equal(settings.providers[0]?.credentialRef, 'pi:local-gateway');
          assert.equal(settings.allocation.assignment.shared, 'local-gateway/auto/deepseek-v4.1-flash');
          assert.equal(JSON.stringify(body).includes('sk-secret-never-in-settings'), false);
        }
        if (path === '/api/notifications') {
          assert.deepEqual(body, { items: [], total: 0, nextCursor: null, unreadCount: 0 });
        }
        if (path === '/api/sessions') {
          assert.deepEqual(body, { items: [], total: 0, nextCursor: null });
        }
      }
      assert.ok(baselineCursor.length > 0);
    });

    await t.test('settings are read-only and bump versions when the model snapshot changes', async () => {
      writeModels('auto/deepseek-v4.2');
      const response = await fetch(base + '/api/settings');
      assert.equal(response.status, 200);
      const settings = (await response.json()) as {
        version: number;
        defaultsVersion: number;
        providers: Array<{ models: Array<{ modelId: string }> }>;
      };
      assertSchema('Settings', settings);
      assert.equal(settings.version, 2);
      assert.equal(settings.defaultsVersion, 2);
      assert.equal(settings.providers[0]?.models[0]?.modelId, 'auto/deepseek-v4.2');
      const stable = (await (await fetch(base + '/api/settings')).json()) as { version: number };
      assert.equal(stable.version, 2);
    });

    await t.test('sessions list applies filters, pinned ordering and scoped pagination cursors', async () => {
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
      alphaId = alpha.id;
      betaId = beta.id;
      gammaId = gamma.id;
      ctx.screwStore.database
        .prepare('UPDATE chat_sessions SET pinned = 1, last_activity_at = ? WHERE id = ?')
        .run('2026-01-02T00:00:00.000Z', betaId);
      ctx.screwChatSessions.archiveSession(gammaId);

      const firstResponse = await fetch(base + '/api/sessions?limit=1');
      assert.equal(firstResponse.status, 200);
      const first = (await firstResponse.json()) as {
        items: Array<{ sessionId: string; pinned: boolean }>;
        total: number;
        nextCursor: string | null;
      };
      assertSchema('SessionPage', first);
      assert.equal(first.total, 2);
      assert.equal(first.items[0]?.sessionId, betaId);
      assert.equal(first.items[0]?.pinned, true);
      assert.ok(first.nextCursor !== null);
      sessionView = (await (await fetch(base + `/api/sessions?query=${encodeURIComponent('复核')}&limit=100`)).json()) as {
        items: Array<Record<string, unknown>>;
        total: number;
      } as unknown as Record<string, unknown>;
      assertSchema('SessionPage', sessionView);
      assert.equal((sessionView.items as unknown[]).length, 2);

      const secondResponse = await fetch(
        base + `/api/sessions?limit=1&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      );
      assert.equal(secondResponse.status, 200);
      const second = (await secondResponse.json()) as {
        items: Array<{ sessionId: string }>;
        nextCursor: string | null;
      };
      assert.equal(second.items[0]?.sessionId, alphaId);
      assert.equal(second.nextCursor, null);
      assertSchema('SessionPage', second);

      for (const [query, expected] of [
        ['?pinned=true', 1],
        ['?query=Alpha', 1],
        ['?state=archived', 1],
        ['?state=all', 3],
        ['?state=open&pinned=false', 1],
      ] as const) {
        const body = (await (await fetch(base + '/api/sessions' + query)).json()) as { total: number };
        assert.equal(body.total, expected, query);
      }
      const mismatch = await fetch(
        base + `/api/sessions?state=archived&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
      );
      assert.equal(mismatch.status, 400);
      const mismatchBody = (await mismatch.json()) as ProblemBody;
      assert.equal(mismatchBody.code, 'BAD_REQUEST');
      assertSchema('Problem', mismatchBody);
      assert.equal(mismatch.headers.get('x-request-id'), mismatchBody.requestId);
    });

    await t.test('pending approvals appear in notifications and dashboard counts', async () => {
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
      ctx.screwChatSessions.bindEngagement(alphaId, engagement.id);
      ctx.screwChatSessions.bindTask(alphaId, engagement.id, task.task.id, task.task.title);
      const approval = ctx.screwApprovals.request({
        taskId: task.task.id,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'digest-m1',
        risk: 'passive',
        summary: '检查入口状态',
        details: {},
      });
      pendingApprovalId = approval.id;
      assert.equal(approval.status, 'pending');

      const notificationsResponse = await fetch(base + '/api/notifications');
      assert.equal(notificationsResponse.status, 200);
      const page = (await notificationsResponse.json()) as {
        items: Array<{ kind: string; read: boolean; target: { id: string } }>;
        total: number;
        unreadCount: number;
      };
      assertSchema('NotificationPage', page);
      assert.equal(page.total, 1);
      assert.equal(page.unreadCount, 1);
      assert.equal(page.items[0]?.kind, 'approval');
      assert.equal(page.items[0]?.read, false);
      assert.equal(page.items[0]?.target.id, approval.id);
      const readOnlyFilter = (await (await fetch(base + '/api/notifications?unread=false')).json()) as {
        total: number;
        unreadCount: number;
      };
      assert.equal(readOnlyFilter.total, 0);
      assert.equal(readOnlyFilter.unreadCount, 1);
      assert.equal(((await (await fetch(base + '/api/notifications?kind=finding')).json()) as { total: number }).total, 0);

      const dashboard = (await (await fetch(base + '/api/dashboard')).json()) as {
        tasks: { all: number; draft: number; pendingApproval: number };
        pendingApprovals: number;
        todos: number;
        recentTasks: Array<{ taskId: string; pendingApprovalIds: string[] }>;
      };
      assertSchema('Dashboard', dashboard);
      assert.equal(dashboard.tasks.all, 1);
      assert.equal(dashboard.tasks.draft, 1);
      assert.equal(dashboard.tasks.pendingApproval, 1);
      assert.equal(dashboard.pendingApprovals, 1);
      assert.equal(dashboard.todos, 1);
      assert.equal(dashboard.recentTasks[0]?.taskId, task.task.id);
      assert.deepEqual(dashboard.recentTasks[0]?.pendingApprovalIds, [approval.id]);
    });

    await t.test('SSE replays committed events, prioritizes Last-Event-ID, resets and heartbeats', async () => {
      const before = (await fetch(base + '/api/sessions')).headers.get('x-event-cursor') ?? '';
      assert.equal(ctx.screwEvents.resolveCursor(before).valid, true);
      const sessionForEvent = sessionView?.items as Array<Record<string, unknown>>;
      assert.ok(sessionForEvent[0] !== undefined);
      const emitted = ctx.screwEvents.append({
        type: 'session.updated',
        sessionId: String(sessionForEvent[0]?.sessionId),
        payload: sessionForEvent[0] as never,
      });

      const abort = new AbortController();
      const replayResponse = await fetch(
        base + `/api/events?after=${encodeURIComponent(before)}`,
        { headers: { accept: 'text/event-stream' }, signal: abort.signal },
      );
      assert.equal(replayResponse.status, 200);
      assert.match(replayResponse.headers.get('content-type') ?? '', /^text\/event-stream/);
      assert.equal(replayResponse.headers.get('cache-control'), 'no-cache, no-transform');
      assert.match(replayResponse.headers.get('x-request-id') ?? '', /^req_/);
      const replayFrame = await readOneSseFrame(replayResponse);
      const replayEvent = sseEvent(replayFrame);
      assertSchema('EventEnvelope', replayEvent);
      assert.equal(replayFrame.id, emitted.eventId);
      assert.equal(replayFrame.event, 'session.updated');
      assert.equal(replayEvent.occurredAt, emitted.occurredAt);
      assert.deepEqual(replayEvent.payload, sessionForEvent[0]);
      abort.abort();

      const heartbeatAbort = new AbortController();
      const heartbeatResponse = await fetch(base + '/api/events', {
        headers: { accept: 'text/event-stream' },
        signal: heartbeatAbort.signal,
      });
      assert.equal(heartbeatResponse.status, 200);
      const heartbeat = await readOneSseFrame(heartbeatResponse, 1_500);
      assert.deepEqual(heartbeat, { comments: ['keepalive'] });
      heartbeatAbort.abort();

      const headCursor = ctx.screwEvents.headCursor();
      const priorityAbort = new AbortController();
      const priorityResponse = await fetch(
        base + `/api/events?after=${encodeURIComponent(before)}`,
        {
          headers: { 'Last-Event-ID': headCursor, accept: 'text/event-stream' },
          signal: priorityAbort.signal,
        },
      );
      assert.equal(priorityResponse.status, 200);
      const priorityFrame = await readOneSseFrame(priorityResponse, 1_500);
      assert.deepEqual(priorityFrame, { comments: ['keepalive'] });
      priorityAbort.abort();

      const unknownResponse = await fetch(base + '/api/events?after=unknown-cursor');
      assert.equal(unknownResponse.status, 200);
      const unknownFrames = parseSseFrames(await unknownResponse.text());
      assert.equal(unknownFrames.length, 1);
      const unknownReset = sseEvent(unknownFrames[0] as ParsedSseFrame);
      assertSchema('EventEnvelope', unknownReset);
      assert.equal(unknownFrames[0]?.event, 'stream.reset');
      assert.deepEqual(unknownReset.payload, { reason: 'unknown' });

      ctx.screwEvents.prune(new Date(Date.now() + 48 * 60 * 60 * 1000));
      const expiredResponse = await fetch(base + `/api/events?after=${encodeURIComponent(baselineCursor)}`);
      assert.equal(expiredResponse.status, 200);
      const expiredFrames = parseSseFrames(await expiredResponse.text());
      assert.equal(expiredFrames.length, 1);
      assert.equal(expiredFrames[0]?.event, 'stream.reset');
      const expiredReset = sseEvent(expiredFrames[0] as ParsedSseFrame);
      assertSchema('EventEnvelope', expiredReset);
      assert.deepEqual(expiredReset.payload, { reason: 'expired' });
      assert.equal(pendingApprovalId.length > 0, true);
    });

    await t.test('invalid query/header input returns a Problem and static delivery stays outside /api', async () => {
      for (const path of [
        '/api/dashboard?unexpected=1',
        '/api/sessions?limit=0',
        '/api/sessions?limit=101',
        '/api/sessions?state=closed',
        '/api/sessions?query=',
        '/api/notifications?unread=yes',
        '/api/notifications?kind=other',
        '/api/notifications?limit=abc',
        '/api/sessions?cursor=not-a-cursor',
      ]) {
        const response = await fetch(base + path);
        assert.equal(response.status, 400, path);
        const problem = (await response.json()) as ProblemBody;
        assertSchema('Problem', problem);
        assert.equal(problem.code, 'BAD_REQUEST');
        assert.equal(response.headers.get('x-request-id'), problem.requestId);
      }
      const emptyCursor = await fetch(base + '/api/events?after=');
      assert.equal(emptyCursor.status, 400);
      assertSchema('Problem', await emptyCursor.json());
      const longHeader = await fetch(base + '/api/events', {
        headers: { 'Last-Event-ID': 'x'.repeat(129) },
      });
      assert.equal(longHeader.status, 400);
      assertSchema('Problem', await longHeader.json());

      const notFound = await fetch(base + '/api/does-not-exist');
      assert.equal(notFound.status, 404);
      const problem = (await notFound.json()) as ProblemBody;
      assertSchema('Problem', problem);
      assert.equal(problem.code, 'NOT_FOUND');
      assert.equal(notFound.headers.get('x-request-id'), problem.requestId);

      const index = await fetch(base + '/');
      assert.equal(index.status, 200);
      assert.match(index.headers.get('content-type') ?? '', /^text\/html/);
      assert.match(await index.text(), /id="root"/);
      const asset = await fetch(base + '/assets/app.js');
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get('content-type') ?? '', /^text\/javascript/);
      assert.equal(await asset.text(), 'globalThis.__webMvp = true;');
    });
  } finally {
    await ctx.fiber.dispose();
    workspace.cleanup();
  }
});
