import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createHarness, createSession, createTask, dayOffset } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const validator = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.complete.yaml')).validator;
function assertValid(name: string, value: unknown): void {
  const result = validator.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

test('M8 misc endpoints: detail/note, search/trend/todos, notifications read, session edit and attachment binding', async (t) => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const sessionId = await createSession(h, 'misc-session');
    const { taskId } = await createTask(h, sessionId, 'misc-task');

    ctx.screwEngagement.transitionTask(taskId, 'start', 'misc-test');
    const intent = ctx.screwEngagement.createIntent({ taskId, summary: '复核文档站响应头', priority: 1 });
    const evidence = ctx.screwEvidence.store({
      taskId,
      content: 'HTTP 200\nx-test: ok',
      mediaType: 'text/plain',
      metadata: { capability: 'http_probe', title: '文档站响应头' },
    });
    const fact = ctx.screwEngagement.recordFact({
      taskId,
      intentId: intent.id,
      source: 'target_response',
      confidence: 'observed',
      summary: '复核响应头显示 200',
      evidenceRefs: [evidence.id],
    });
    const finding = ctx.screwFindings.createFinding({
      taskId,
      title: '待复核发现',
      summary: '待复核的问题。',
      severity: 'high',
      evidenceRefs: [evidence.id],
    });
    const approval = ctx.screwApprovals.request({
      taskId,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'c'.repeat(64),
      risk: 'active',
      summary: '批准一次复核探测',
      details: {},
    });
    ctx.screwEngagement.transitionTask(taskId, 'pause', 'misc-test');
    const attachment = ctx.screwArtifacts.upload(sessionId, 'note.txt', 'text/plain', Buffer.from('attached'));

    await t.test('EXE-04 and EXE-06 return the same DTO as their list; EXE-08 appends an idempotent note activity', async () => {
      const listIntents = await api(`/api/tasks/${taskId}/intents?limit=100`);
      const intentDetail = await api(`/api/tasks/${taskId}/intents/${intent.id}`);
      assert.equal(intentDetail.status, 200);
      assertValid('Intent', intentDetail.body);
      assert.deepEqual(intentDetail.body, listIntents.body.items.find((item: any) => item.intentId === intent.id));
      assert.equal((await api(`/api/tasks/${taskId}/intents/not-an-intent`)).status, 404);

      const listFacts = await api(`/api/tasks/${taskId}/facts?limit=100`);
      const factDetail = await api(`/api/tasks/${taskId}/facts/${fact.id}`);
      assert.equal(factDetail.status, 200);
      assertValid('Fact', factDetail.body);
      assert.deepEqual(factDetail.body, listFacts.body.items.find((item: any) => item.factId === fact.id));
      assert.equal((await api(`/api/tasks/${taskId}/facts/not-a-fact`)).status, 404);

      const noteUrl = `/api/tasks/${taskId}/notes`;
      assert.equal((await api(noteUrl, { method: 'POST', json: { text: '人工备注' } })).status, 400);
      const invalid = await api(noteUrl, {
        method: 'POST',
        headers: { 'idempotency-key': 'note-invalid' },
        json: { text: '' },
      });
      assert.equal(invalid.status, 422);
      const created = await api(noteUrl, {
        method: 'POST',
        headers: { 'idempotency-key': 'note-1' },
        json: { text: '人工备注：复核归档内容' },
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assertValid('Activity', created.body);
      assert.equal(created.body.taskId, taskId);
      assert.equal(created.body.kind, 'note');
      assert.equal(created.body.summary, '人工备注：复核归档内容');
      assert.ok(created.body.eventId.length > 0);
      const replay = await api(noteUrl, {
        method: 'POST',
        headers: { 'idempotency-key': 'note-1' },
        json: { text: '人工备注：复核归档内容' },
      });
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.body, created.body);
      const notes = await api(`/api/tasks/${taskId}/activity?kind=note&limit=100`);
      assert.ok(notes.body.items.some((item: any) => item.eventId === created.body.eventId));
      assert.equal((await api('/api/tasks/task_missing/notes', {
        method: 'POST', headers: { 'idempotency-key': 'note-missing' }, json: { text: 'x' },
      })).status, 404);
    });

    await t.test('DSH-02 returns seven/fourteen Asia/Shanghai days and counts today; DSH-03 lists all three todo kinds', async () => {
      const trend = await api('/api/dashboard/trend?days=7');
      assert.equal(trend.status, 200);
      assertValid('Trend', trend.body);
      assert.equal(trend.body.points.length, 7);
      assert.equal(trend.body.points.at(-1).date, dayOffset(0));
      assert.equal(trend.body.evidence, 1);
      assert.equal(trend.body.facts, 1);
      assert.equal(trend.body.points.reduce((n: number, p: any) => n + p.evidence, 0), trend.body.evidence);
      const long = await api('/api/dashboard/trend?days=14');
      assert.equal(long.body.points.length, 14);
      assert.equal((await api('/api/dashboard/trend?days=8')).status, 400);

      const todos = await api('/api/dashboard/todos?limit=100');
      assert.equal(todos.status, 200);
      assertValid('TodoPage', todos.body);
      const kinds = new Set(todos.body.items.map((item: any) => item.kind));
      assert.ok(kinds.has('approval'));
      assert.ok(kinds.has('finding'));
      assert.ok(kinds.has('expiry'));
      assert.equal(todos.body.total, todos.body.items.length);
      const approvals = await api('/api/dashboard/todos?kind=approval&limit=100');
      assert.ok(approvals.body.items.every((item: any) => item.kind === 'approval'));
      assert.ok(approvals.body.items.some((item: any) => item.target.id === approval.id));
      const findings = await api('/api/dashboard/todos?kind=finding');
      assert.ok(findings.body.items.some((item: any) => item.target.id === finding.id));

      const search = await api('/api/search?query=' + encodeURIComponent('复核'));
      assert.equal(search.status, 200);
      assertValid('SearchHitPage', search.body);
      assert.ok(search.body.items.length > 0);
      assert.ok(search.body.items.some((item: any) => item.type === 'task' && item.id === taskId));
      const tasksOnly = await api(`/api/search?query=${encodeURIComponent('复核')}&type=task&limit=100`);
      assert.ok(tasksOnly.body.items.length > 0);
      assert.ok(tasksOnly.body.items.every((item: any) => item.type === 'task'));
      assert.equal((await api('/api/search')).status, 400);
      assert.equal((await api('/api/search?query=x&type=nope')).status, 400);
    });

    await t.test('NTF-02 persists read state, returns changed ids and leaves business todos alone', async () => {
      const before = await api('/api/notifications?limit=100');
      const notification = before.body.items.find((item: any) => item.target.id === approval.id);
      assert.ok(notification);
      assert.equal(notification.read, false);
      const beforeCount = before.body.unreadCount;
      const url = '/api/notifications/read';
      assert.equal((await api(url, { method: 'POST', json: { notificationIds: [notification.notificationId] } })).status, 400);
      assert.equal((await api(url, {
        method: 'POST', headers: { 'idempotency-key': 'read-invalid' }, json: { notificationIds: [] },
      })).status, 422);
      const read = await api(url, {
        method: 'POST', headers: { 'idempotency-key': 'read-1' }, json: { notificationIds: [notification.notificationId] },
      });
      assert.equal(read.status, 200);
      assertValid('ReadResult', read.body);
      assert.deepEqual(read.body.notificationIds, [notification.notificationId]);
      assert.equal(read.body.unreadCount, beforeCount - 1);
      const replay = await api(url, {
        method: 'POST', headers: { 'idempotency-key': 'read-1' }, json: { notificationIds: [notification.notificationId] },
      });
      assert.deepEqual(replay.body, read.body);
      const again = await api(url, {
        method: 'POST', headers: { 'idempotency-key': 'read-2' }, json: { notificationIds: [notification.notificationId] },
      });
      assert.deepEqual(again.body.notificationIds, []);
      assert.equal(again.body.unreadCount, read.body.unreadCount);
      const after = await api('/api/notifications?limit=100');
      assert.equal(after.body.items.find((item: any) => item.notificationId === notification.notificationId).read, true);
      assert.equal(after.body.unreadCount, after.body.unreadCount);
      assert.equal(after.body.unreadCount, beforeCount - 1);
      const stillTodo = await api('/api/dashboard/todos?kind=approval&limit=100');
      assert.ok(stillTodo.body.items.some((item: any) => item.target.id === approval.id));
    });

    await t.test('SES-04 edits title/pin/archive with version and idempotency; SES-13 replaces attachment task bindings', async () => {
      let current = ctx.screwChatSessions.getSession(sessionId);
      assert.ok(current);
      const v0 = current.version;
      assert.ok(v0 >= 1);
      const sessionUrl = `/api/sessions/${sessionId}`;
      assert.equal((await api(sessionUrl, { method: 'PATCH', json: { pinned: true } })).status, 400);
      const wrongVersion = await api(sessionUrl, {
        method: 'PATCH', headers: { 'if-match': '"9"', 'idempotency-key': 'sess-wrong' }, json: { pinned: true },
      });
      assert.equal(wrongVersion.status, 412);
      assert.equal(wrongVersion.body.currentVersion, v0);
      assert.equal((await api(sessionUrl, {
        method: 'PATCH', headers: { 'if-match': `"${v0}"`, 'idempotency-key': 'sess-empty' }, json: {},
      })).status, 422);
      const patched = await api(sessionUrl, {
        method: 'PATCH', headers: { 'if-match': `"${v0}"`, 'idempotency-key': 'sess-edit-1' },
        json: { title: '  修正后的标题  ', pinned: true },
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      assertValid('Session', patched.body);
      assert.equal(patched.body.title, '修正后的标题');
      assert.equal(patched.body.pinned, true);
      assert.equal(patched.body.version, v0 + 1);
      const replay = await api(sessionUrl, {
        method: 'PATCH', headers: { 'if-match': `"${v0}"`, 'idempotency-key': 'sess-edit-1' },
        json: { title: '  修正后的标题  ', pinned: true },
      });
      assert.deepEqual(replay.body, patched.body);
      const archived = await api(sessionUrl, {
        method: 'PATCH', headers: { 'if-match': `"${v0 + 1}"`, 'idempotency-key': 'sess-archive' },
        json: { state: 'archived' },
      });
      assert.equal(archived.body.state, 'archived');
      assert.equal(archived.body.version, v0 + 2);
      const reopened = await api(sessionUrl, {
        method: 'PATCH', headers: { 'if-match': `"${v0 + 2}"`, 'idempotency-key': 'sess-open' },
        json: { state: 'open' },
      });
      assert.equal(reopened.body.state, 'open');
      assert.equal(reopened.body.version, v0 + 3);

      const bindUrl = `/api/sessions/${sessionId}/attachments/${attachment.id}/tasks`;
      assert.equal((await api(bindUrl, { method: 'PUT', headers: { 'if-match': '"1"' }, json: { taskIds: [taskId] } })).status, 400);
      const bound = await api(bindUrl, {
        method: 'PUT', headers: { 'if-match': '"1"', 'idempotency-key': 'bind-1' }, json: { taskIds: [taskId] },
      });
      assert.equal(bound.status, 200, JSON.stringify(bound.body));
      assertValid('Attachment', bound.body);
      assert.deepEqual(bound.body.taskIds, [taskId]);
      assert.equal(bound.body.version, 2);
      const replayBind = await api(bindUrl, {
        method: 'PUT', headers: { 'if-match': '"1"', 'idempotency-key': 'bind-1' }, json: { taskIds: [taskId] },
      });
      assert.deepEqual(replayBind.body, bound.body);
      const invalidTask = await api(bindUrl, {
        method: 'PUT', headers: { 'if-match': '"2"', 'idempotency-key': 'bind-bad-task' }, json: { taskIds: ['task_not_in_session'] },
      });
      assert.equal(invalidTask.status, 422);
      assert.equal(invalidTask.body.code, 'REFERENCE_INVALID');
      const cleared = await api(bindUrl, {
        method: 'PUT', headers: { 'if-match': '"2"', 'idempotency-key': 'bind-clear' }, json: { taskIds: [] },
      });
      assert.equal(cleared.status, 200);
      assert.deepEqual(cleared.body.taskIds, []);
      assert.equal(cleared.body.version, 3);
      assert.equal((await api(`/api/attachments/${attachment.id}`)).status, 404);
      const attachmentsAfter = await api(`/api/sessions/${sessionId}/attachments?limit=100`);
      assert.equal(attachmentsAfter.body.items.find((item: any) => item.attachmentId === attachment.id).taskIds.length, 0);
    });
  } finally {
    await h.close();
  }
});
