import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { createHarness, createSession, createTask, dayOffset } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const validator = loadContract(
  join(dirname(findOpenApiContractPath()), 'openapi.ops.yaml'),
).validator;

function assertValid(name: string, value: unknown): void {
  const result = validator.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

test('M7 operation/export endpoints: task config, evidence bookmark and full-result exports', async (t) => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const db = ctx.screwStore.database;
    const sessionId = await createSession(h, 'ops-session');
    const { taskId } = await createTask(h, sessionId, 'ops-task');

    await t.test('TSK-10 updates the task config with version, defaults and used-budget guards', async () => {
      const taskUrl = `/api/tasks/${taskId}`;
      const configUrl = `/api/tasks/${taskId}/config`;
      let detail = (await api(taskUrl)).body;
      assert.deepEqual(detail.task.actions, ['start', 'configure']);
      assert.equal(detail.task.status, 'draft');
      const version1 = detail.task.version;
      const defaultsVersion = detail.config.defaultsVersion;
      const defaults = detail.config;

      const missingKey = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"` },
        json: { mode: 'custom', defaultsVersion, overrides: { budget: { workers: 4 } } },
      });
      assert.equal(missingKey.status, 400);
      const missingMatch = await api(configUrl, {
        method: 'PUT',
        headers: { 'idempotency-key': 'cfg-missing-match' },
        json: { mode: 'custom', defaultsVersion, overrides: { budget: { workers: 4 } } },
      });
      assert.equal(missingMatch.status, 400);

      const wrongVersion = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': '"999"', 'idempotency-key': 'cfg-wrong-version' },
        json: { mode: 'inherit', defaultsVersion },
      });
      assert.equal(wrongVersion.status, 412);
      assert.equal(wrongVersion.body.code, 'VERSION_CONFLICT');
      assert.equal(wrongVersion.body.currentVersion, version1);

      const stale = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-stale-defaults' },
        json: { mode: 'inherit', defaultsVersion: defaultsVersion + 1 },
      });
      assert.equal(stale.status, 409);
      assert.equal(stale.body.code, 'STALE_OPTIONS');

      const invalidBudget = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-bad-range' },
        json: { mode: 'custom', defaultsVersion, overrides: { budget: { workers: 9 } } },
      });
      assert.equal(invalidBudget.status, 422);
      assert.equal(invalidBudget.body.code, 'VALIDATION_FAILED');

      const missingOverrides = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-missing-overrides' },
        json: { mode: 'custom', defaultsVersion },
      });
      assert.equal(missingOverrides.status, 422);

      const unknownModel = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-unknown-model' },
        json: { mode: 'custom', defaultsVersion, overrides: { models: { worker: 'no-such-model' } } },
      });
      assert.equal(unknownModel.status, 422);
      assert.equal(unknownModel.body.code, 'VALIDATION_FAILED');

      const customBody = {
        mode: 'custom',
        defaultsVersion,
        overrides: {
          budget: { workers: 4, turns: 20 },
          models: { worker: defaults.models.worker },
          parameters: defaults.parameters,
        },
      };
      const updated = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-custom-1' },
        json: customBody,
      });
      assert.equal(updated.status, 200, JSON.stringify(updated.body));
      assertValid('TaskDetail', updated.body);
      assert.equal(updated.body.config.source, 'custom');
      assert.equal(updated.body.config.budget.workers, 4);
      assert.equal(updated.body.config.budget.turns, 20);
      assert.equal(updated.body.config.budget.calls, defaults.budget.calls);
      assert.equal(updated.body.config.models.worker, defaults.models.worker);
      assert.deepEqual(updated.body.task.actions, ['start', 'configure']);
      assert.equal(updated.body.task.version, version1 + 1);
      let version = updated.body.task.version;

      const replay = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-custom-1' },
        json: customBody,
      });
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.body, updated.body);
      const conflict = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version1}"`, 'idempotency-key': 'cfg-custom-1' },
        json: { ...customBody, overrides: { ...customBody.overrides, budget: { workers: 5 } } },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');

      const execution = await api(`/api/tasks/${taskId}/execution`);
      assert.equal(execution.status, 200);
      assert.equal(execution.body.budget.limits.workers, 4);
      assert.equal(execution.body.budget.limits.turns, 20);
      assert.equal(execution.body.budget.allocatedTurns, 20);
      assert.ok(execution.body.budget.version >= 2);

      // Simulate an already-spent budget, then check both the rejection and
      // the requirement that successful edits never reset used_value.
      db.prepare(
        "UPDATE budget_accounts SET used_value = 5 WHERE scope_kind = 'task' AND scope_id = ? AND unit = 'turns'",
      ).run(taskId);
      const tooLow = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version}"`, 'idempotency-key': 'cfg-below-used' },
        json: { mode: 'custom', defaultsVersion, overrides: { budget: { turns: 4 } } },
      });
      assert.equal(tooLow.status, 422);
      assert.equal(tooLow.body.code, 'VALIDATION_FAILED');
      const raised = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version}"`, 'idempotency-key': 'cfg-above-used' },
        json: { mode: 'custom', defaultsVersion, overrides: { budget: { turns: 10 } } },
      });
      assert.equal(raised.status, 200, JSON.stringify(raised.body));
      version = raised.body.task.version;
      assert.equal(raised.body.config.budget.turns, 10);
      const usedAfter = db
        .prepare("SELECT used_value FROM budget_accounts WHERE scope_kind = 'task' AND scope_id = ? AND unit = 'turns'")
        .get(taskId) as { used_value: number };
      assert.equal(usedAfter.used_value, 5);

      // Active tasks do not get configure; paused tasks do. Use the domain
      // transitions synchronously so the driver cannot race this assertion.
      ctx.screwEngagement.transitionTask(taskId, 'start', 'ops-test');
      const activeVersion = ctx.screwWebBatchB.getTaskDetail(taskId).task.version;
      assert.throws(
        () =>
          ctx.screwWebM4.updateTaskConfig(
            taskId,
            { mode: 'inherit', defaultsVersion },
            `"${activeVersion}"`,
            'cfg-active-reject',
          ),
        (error: unknown) => (error as { code?: string }).code === 'STATE_CHANGED',
      );
      ctx.screwEngagement.transitionTask(taskId, 'pause', 'ops-test');
      detail = (await api(taskUrl)).body;
      assert.deepEqual(detail.task.actions, ['resume', 'end', 'configure']);
      version = detail.task.version;

      const inherited = await api(configUrl, {
        method: 'PUT',
        headers: { 'if-match': `"${version}"`, 'idempotency-key': 'cfg-inherit-1' },
        json: { mode: 'inherit', defaultsVersion },
      });
      assert.equal(inherited.status, 200, JSON.stringify(inherited.body));
      assert.equal(inherited.body.config.source, 'inherited');
      assert.equal(inherited.body.config.budget.workers, defaults.budget.workers);
      assert.equal(inherited.body.config.budget.turns, defaults.budget.turns);
      assert.deepEqual(inherited.body.task.actions, ['resume', 'end', 'configure']);
    });

    const evidence1 = ctx.screwEvidence.store({
      taskId,
      content: 'GET /archive => 200\ncontent-security-policy: missing',
      mediaType: 'text/plain',
      metadata: { capability: 'http_probe', title: '归档响应头' },
    });
    const evidence2 = ctx.screwEvidence.store({
      taskId,
      content: JSON.stringify({ status: 200, server: 'mock' }),
      mediaType: 'application/json',
      metadata: { capability: 'http_probe', title: '响应 JSON' },
    });
    const finding1 = ctx.screwFindings.createFinding({
      taskId,
      title: '缺少安全响应头',
      summary: '响应头缺少 content-security-policy。',
      severity: 'high',
      vulnClass: 'web',
      evidenceRefs: [evidence1.id],
    });
    const finding2 = ctx.screwFindings.createFinding({
      taskId,
      title: '低风险线索',
      summary: '待复核线索。',
      severity: 'low',
      evidenceRefs: [evidence2.id],
    });
    const approval1 = ctx.screwApprovals.request({
      taskId,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'a'.repeat(64),
      risk: 'active',
      summary: '批准一次主动探测',
      details: {},
    });
    const approval2 = ctx.screwApprovals.request({
      taskId,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'b'.repeat(64),
      risk: 'passive',
      summary: '批准一次被动核对',
      details: {},
    });
    ctx.screwApprovals.approve(approval2.id, 'ops-test', '核对通过');

    await t.test('EVD-05 sets/clears bookmarks with If-Match, idempotency and persisted version', async () => {
      const before = (await api(`/api/evidence/${evidence1.id}`)).body;
      assert.equal(before.starred, false);
      assert.equal(before.version, 1);
      const url = `/api/evidence/${evidence1.id}/bookmark`;

      assert.equal(
        (await api(url, { method: 'PUT', headers: { 'idempotency-key': 'star-no-match' }, json: { starred: true } })).status,
        400,
      );
      const wrongVersion = await api(url, {
        method: 'PUT',
        headers: { 'if-match': '"99"', 'idempotency-key': 'star-wrong-version' },
        json: { starred: true },
      });
      assert.equal(wrongVersion.status, 412);
      assert.equal(wrongVersion.body.currentVersion, 1);

      const starred = await api(url, {
        method: 'PUT',
        headers: { 'if-match': '"1"', 'idempotency-key': 'star-on-1' },
        json: { starred: true },
      });
      assert.equal(starred.status, 200, JSON.stringify(starred.body));
      assertValid('Evidence', starred.body);
      assert.equal(starred.body.starred, true);
      assert.equal(starred.body.version, 2);
      assert.equal(starred.body.evidenceId, evidence1.id);

      const replay = await api(url, {
        method: 'PUT',
        headers: { 'if-match': '"1"', 'idempotency-key': 'star-on-1' },
        json: { starred: true },
      });
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.body, starred.body);
      const conflict = await api(url, {
        method: 'PUT',
        headers: { 'if-match': '"1"', 'idempotency-key': 'star-on-1' },
        json: { starred: false },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');

      const listTrue = await api(`/api/evidence?taskId=${taskId}&starred=true`);
      assert.equal(listTrue.body.total, 1);
      assert.equal(listTrue.body.items[0].evidenceId, evidence1.id);
      assert.equal(listTrue.body.items[0].version, 2);
      const exportStarred = await api(`/api/evidence/export?taskId=${taskId}&starred=true`);
      assert.equal(exportStarred.status, 200);
      assert.equal(exportStarred.body.length, 1);
      assert.equal(exportStarred.body[0].starred, true);

      const starredFalse = await api(`/api/evidence?taskId=${taskId}&starred=false`);
      assert.equal(starredFalse.body.total, 1);
      assert.equal(starredFalse.body.items[0].evidenceId, evidence2.id);

      const cleared = await api(url, {
        method: 'PUT',
        headers: { 'if-match': '"2"', 'idempotency-key': 'star-off-2' },
        json: { starred: false },
      });
      assert.equal(cleared.status, 200);
      assert.equal(cleared.body.starred, false);
      assert.equal(cleared.body.version, 3);
      const same = await api(url, {
        method: 'PUT',
        headers: { 'if-match': '"3"', 'idempotency-key': 'star-off-again' },
        json: { starred: false },
      });
      assert.equal(same.status, 200);
      assert.equal(same.body.version, 3);
      assert.equal((await api(`/api/evidence?taskId=${taskId}&starred=true`)).body.total, 0);
    });

    await t.test('EVD-06 exports all matching Evidence rows as a JSON file and filters identically to EVD-01', async () => {
      const list = await api(`/api/evidence?taskId=${taskId}&limit=100`);
      const exported = await api(`/api/evidence/export?taskId=${taskId}`);
      assert.equal(exported.status, 200);
      assert.ok(Array.isArray(exported.body));
      assert.deepEqual(exported.body, list.body.items);
      assert.match(exported.response.headers.get('content-disposition') ?? '', /^attachment; filename=/);
      assert.equal(exported.response.headers.get('x-event-cursor'), null);
      const byType = await api(`/api/evidence/export?taskId=${taskId}&type=structured&linked=true`);
      assert.deepEqual(byType.body.map((item: any) => item.evidenceId), [evidence2.id]);
      assert.equal((await api(`/api/evidence/export?limit=1`)).status, 400);
      assert.equal((await api(`/api/evidence/export?type=nope`)).status, 400);
    });

    await t.test('FND-04 exports all matching Finding rows with history and same filters as FND-01', async () => {
      const list = await api(`/api/findings?taskId=${taskId}&limit=100`);
      const exported = await api(`/api/findings/export?taskId=${taskId}`);
      assert.equal(exported.status, 200);
      assert.ok(Array.isArray(exported.body));
      assert.deepEqual(exported.body, list.body.items);
      for (const item of exported.body) assertValid('Finding', item);
      assert.match(exported.response.headers.get('content-disposition') ?? '', /^attachment; filename=/);
      const high = await api(`/api/findings/export?taskId=${taskId}&severity=high&status=candidate`);
      assert.deepEqual(high.body.map((item: any) => item.findingId), [finding1.id]);
      const byEvidence = await api(`/api/findings/export?evidenceId=${evidence2.id}`);
      assert.deepEqual(byEvidence.body.map((item: any) => item.findingId), [finding2.id]);
      assert.equal((await api(`/api/findings/export?limit=1`)).status, 400);
      assert.equal((await api(`/api/findings/export?severity=severe`)).status, 400);
    });

    await t.test('APR-04 exports all matching Approval rows and applies every list filter', async () => {
      const list = await api(`/api/approvals?taskId=${taskId}&limit=100`);
      assert.equal(list.status, 200);
      const exported = await api(`/api/approvals/export?taskId=${taskId}`);
      assert.equal(exported.status, 200);
      assert.ok(Array.isArray(exported.body));
      assert.deepEqual(
        exported.body.map((item: any) => item.approvalId),
        list.body.items.map((item: any) => item.approvalId),
      );
      // Approval.serverTime is derived per request, so compare everything else.
      assert.deepEqual(
        exported.body.map((item: any) => ({ ...item, serverTime: null })),
        list.body.items.map((item: any) => ({ ...item, serverTime: null })),
      );
      assert.equal(exported.body.length, 2);
      assert.equal(exported.response.headers.get('x-event-cursor'), null);
      assert.match(exported.response.headers.get('content-disposition') ?? '', /^attachment; filename=/);
      for (const item of exported.body) assertValid('Approval', item);
      const pending = await api(`/api/approvals/export?taskId=${taskId}&status=pending`);
      assert.deepEqual(pending.body.map((item: any) => item.approvalId), [approval1.id]);
      const approved = await api(`/api/approvals/export?taskId=${taskId}&status=approved`);
      assert.deepEqual(approved.body.map((item: any) => item.approvalId), [approval2.id]);
      const today = dayOffset(0);
      const dated = await api(
        `/api/approvals/export?taskId=${taskId}${today === '' ? '' : `&from=${today}&to=${today}`}`,
      );
      assert.equal(dated.body.length, 2);
      assert.equal((await api(`/api/approvals/export?limit=1`)).status, 400);
      assert.equal((await api(`/api/approvals/export?status=unknown`)).status, 400);
    });
  } finally {
    await h.close();
  }
});
