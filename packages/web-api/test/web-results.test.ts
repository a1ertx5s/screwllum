import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHarness, createSession, createTask, dayOffset } from './scripted-harness.js';
import { findOpenApiContractPath, loadContract } from '../src/index.js';

const resultsValidator = loadContract(
  join(dirname(findOpenApiContractPath()), 'openapi.results.yaml'),
).validator;

function assertValid(name: string, value: unknown): void {
  const result = resultsValidator.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 8))}`);
}

function queryString(values: Record<string, string | number | boolean | undefined>): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) q.set(key, String(value));
  }
  const text = q.toString();
  return text === '' ? '' : `?${text}`;
}

async function waitForJob(
  h: Awaited<ReturnType<typeof createHarness>>,
  jobId: string,
): Promise<any> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const response = await h.api(`/api/report-jobs/${jobId}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assertValid('ReportJob', response.body);
    if (response.body.status === 'succeeded') return response.body;
    assert.notEqual(response.body.status, 'failed', JSON.stringify(response.body));
    if (Date.now() > deadline) throw new Error('report job did not finish');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('M6 result APIs expose durable history, evidence/findings and report versions', async (t) => {
  const h = await createHarness({});
  try {
    const { ctx, api } = h;
    const sessionId = await createSession(h, 'm6-session');
    const { taskId } = await createTask(h, sessionId, 'm6-task');
    ctx.screwEngagement.transitionTask(taskId, 'start', 'm6-test');

    const intent1 = ctx.screwEngagement.createIntent({
      taskId,
      summary: '复核文档站归档记录',
      priority: 5,
      initialState: 'ready',
    });
    const intent2 = ctx.screwEngagement.createIntent({
      taskId,
      summary: '检查响应头',
      priority: 1,
      initialState: 'pending',
    });
    ctx.screwStore.database
      .prepare('UPDATE intents SET "round" = 2, node_id = ? WHERE id = ?')
      .run('node-worker-1', intent2.id);

    const evidence1 = ctx.screwEvidence.store({
      taskId,
      content: '200 OK\nserver: nginx\nmissing: content-security-policy',
      mediaType: 'text/plain',
      metadata: {
        intentId: intent1.id,
        capability: 'http_probe',
        title: '文档站响应头',
        summary: '响应头缺少 CSP',
      },
    });
    const evidence2 = ctx.screwEvidence.store({
      taskId,
      content: new Uint8Array([0, 1, 2, 3]),
      mediaType: 'application/octet-stream',
      metadata: { capability: 'http_probe', title: '二进制原始响应' },
    });
    const fact = ctx.screwEngagement.recordFact({
      taskId,
      intentId: intent1.id,
      source: 'target_response',
      confidence: 'observed',
      summary: '复核响应头显示缺少 CSP',
      evidenceRefs: [evidence1.id],
    });
    const finding1 = ctx.screwFindings.createFinding({
      taskId,
      title: '缺少安全响应头',
      summary: '响应头缺少 content-security-policy。',
      severity: 'high',
      vulnClass: 'web',
      evidenceRefs: [evidence1.id],
      factRefs: [fact.id],
    });
    const finding2 = ctx.screwFindings.createFinding({
      taskId,
      title: '待复核的低风险线索',
      summary: '观察到一个低风险线索。',
      severity: 'low',
      evidenceRefs: [evidence2.id],
    });

    await t.test('EXE-03 / EXE-05 / EXE-07 return pages and apply every documented filter', async () => {
      const intents = await api(`/api/tasks/${taskId}/intents`);
      assert.equal(intents.status, 200);
      assertValid('IntentPage', intents.body);
      assert.equal(intents.body.total, 2);
      assert.equal(intents.body.items.length, 2);
      assert.equal(intents.body.nextCursor, null);

      const filteredIntents = await api(
        `/api/tasks/${taskId}/intents${queryString({
          query: '响应头',
          round: 2,
          nodeId: 'node-worker-1',
          status: 'pending',
          limit: 1,
        })}`,
      );
      assert.equal(filteredIntents.status, 200);
      assert.equal(filteredIntents.body.total, 1);
      assert.equal(filteredIntents.body.items[0].intentId, intent2.id);
      assert.equal(filteredIntents.body.items[0].nodeId, 'node-worker-1');
      assert.equal(filteredIntents.body.items[0].round, 2);

      const facts = await api(
        `/api/tasks/${taskId}/facts${queryString({
          query: 'CSP',
          round: 1,
          nodeId: 'node-planner',
          confidence: 'observed',
          source: 'target_response',
        })}`,
      );
      assert.equal(facts.status, 200);
      assertValid('FactPage', facts.body);
      assert.equal(facts.body.total, 1);
      assert.equal(facts.body.items[0].factId, fact.id);
      assert.deepEqual(facts.body.items[0].evidenceIds, [evidence1.id]);

      const activity = await api(
        `/api/tasks/${taskId}/activity${queryString({ kind: 'intent', limit: 100 })}`,
      );
      assert.equal(activity.status, 200);
      assertValid('ActivityPage', activity.body);
      assert.ok(activity.body.total >= 2);
      assert.ok(activity.body.items.every((item: any) => item.kind === 'intent'));
      const today = dayOffset(0);
      const dated = await api(
        `/api/tasks/${taskId}/activity${queryString({ from: today, to: today, limit: 100 })}`,
      );
      assert.equal(dated.status, 200);
      assert.ok(dated.body.total >= 1);

      assert.equal((await api('/api/tasks/no-such-task/intents')).status, 404);
      assert.equal((await api(`/api/tasks/${taskId}/intents?round=0`)).status, 400);
      assert.equal((await api(`/api/tasks/${taskId}/facts?confidence=guess`)).status, 400);
      assert.equal((await api(`/api/tasks/${taskId}/activity?from=not-a-date`)).status, 400);
    });

    await t.test('EVD-01..04 expose metadata, preview and exact content bytes', async () => {
      const all = await api(`/api/evidence?taskId=${taskId}`);
      assert.equal(all.status, 200);
      assertValid('EvidencePage', all.body);
      assert.equal(all.body.total, 2);
      const first = all.body.items.find((item: any) => item.evidenceId === evidence1.id);
      assert.equal(first.state, 'ready');
      assert.equal(first.type, 'log');
      assert.equal(first.downloadable, true);
      assert.deepEqual(first.findingIds, [finding1.id]);

      const byFinding = await api(`/api/evidence?findingId=${finding1.id}`);
      assert.equal(byFinding.body.total, 1);
      assert.equal(byFinding.body.items[0].evidenceId, evidence1.id);
      const linkedByQuery = await api(
        `/api/evidence?taskId=${taskId}&linked=true&type=log&query=${encodeURIComponent('响应头')}`,
      );
      assert.equal(linkedByQuery.status, 200);
      assert.equal(linkedByQuery.body.total, 1);
      const byNode = await api(`/api/evidence?nodeId=node-planner&type=snapshot`);
      assert.equal(byNode.body.total, 1);
      assert.equal(byNode.body.items[0].evidenceId, evidence2.id);
      assert.equal((await api(`/api/evidence?starred=true`)).body.total, 0);

      const detail = await api(`/api/evidence/${evidence1.id}`);
      assert.equal(detail.status, 200);
      assertValid('Evidence', detail.body);
      assert.equal(detail.body.title, '文档站响应头');

      const preview = await api(`/api/evidence/${evidence1.id}/preview`);
      assert.equal(preview.status, 200);
      assertValid('Preview', preview.body);
      assert.equal(preview.body.state, 'ready');
      assert.equal(preview.body.text, '200 OK\nserver: nginx\nmissing: content-security-policy');
      assert.equal(preview.body.truncated, false);
      const binaryPreview = await api(`/api/evidence/${evidence2.id}/preview`);
      assert.equal(binaryPreview.body.state, 'unsupported');
      assert.equal(binaryPreview.body.text, null);

      const file = await api(`/api/evidence/${evidence1.id}/file`);
      assert.equal(file.status, 200);
      assert.equal(file.body, '200 OK\nserver: nginx\nmissing: content-security-policy');
      assert.match(file.response.headers.get('content-disposition') ?? '', /^attachment; filename="evidence-/);
      assert.equal((await api('/api/evidence/ev_missing')).status, 404);

      rmSync(join(h.workspace.path('evidence'), evidence2.sha256));
      const missingDetail = await api(`/api/evidence/${evidence2.id}`);
      assert.equal(missingDetail.body.state, 'missing');
      assert.equal(missingDetail.body.downloadable, false);
      const missingPreview = await api(`/api/evidence/${evidence2.id}/preview`);
      assert.equal(missingPreview.body.state, 'missing');
      assert.equal(missingPreview.body.text, null);
      const gone = await api(`/api/evidence/${evidence2.id}/file`);
      assert.equal(gone.status, 410);
      assert.equal(gone.body.code, 'SOURCE_GONE');
    });

    await t.test('FND-01/FND-02 filter results and include history + severity counts', async () => {
      const page = await api(`/api/findings?taskId=${taskId}`);
      assert.equal(page.status, 200);
      assertValid('FindingPage', page.body);
      assert.equal(page.body.total, 2);
      assert.equal(page.body.counts.high, 1);
      assert.equal(page.body.counts.low, 1);
      assert.equal(page.body.items[0].history.length, 0);
      assert.equal(page.body.items.find((item: any) => item.findingId === finding1.id).version, 1);

      const filtered = await api(
        `/api/findings?taskId=${taskId}&severity=high&status=candidate&evidenceId=${evidence1.id}`,
      );
      assert.equal(filtered.body.total, 1);
      assert.equal(filtered.body.items[0].findingId, finding1.id);
      assert.equal(filtered.body.counts.high, 1);
      // counts ignores only the severity filter, not the other active filters.
      assert.equal(filtered.body.counts.low, 0);
      const text = await api(`/api/findings?query=${encodeURIComponent('安全响应头')}`);
      assert.equal(text.body.total, 1);

      const detail = await api(`/api/findings/${finding1.id}`);
      assert.equal(detail.status, 200);
      assertValid('Finding', detail.body);
      assert.equal(detail.body.advice.length > 0, true);
      assert.deepEqual(detail.body.evidenceIds, [evidence1.id]);
      assert.equal((await api('/api/findings/f_missing')).status, 404);
    });

    await t.test('FND-03 enforces If-Match, idempotency and evidence ownership then records a versioned verdict', async () => {
      const path = `/api/findings/${finding1.id}/reviews`;
      const body = {
        status: 'verified',
        note: '对照归档响应头确认。',
        evidenceIds: [evidence1.id],
      };
      const missingHeaders = await api(path, { method: 'POST', json: body });
      assert.equal(missingHeaders.status, 400);
      const wrongVersion = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"9"', 'idempotency-key': 'review-wrong' },
        json: body,
      });
      assert.equal(wrongVersion.status, 412);
      assert.equal(wrongVersion.body.code, 'VERSION_CONFLICT');
      assert.equal(wrongVersion.body.currentVersion, 1);
      const blankNote = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'review-blank' },
        json: { ...body, note: '   ' },
      });
      assert.equal(blankNote.status, 422);
      assert.equal(blankNote.body.code, 'VALIDATION_FAILED');
      const unknownEvidence = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'review-bad-evidence' },
        json: { ...body, evidenceIds: ['ev_unknown'] },
      });
      assert.equal(unknownEvidence.status, 422);
      assert.equal(unknownEvidence.body.code, 'REFERENCE_INVALID');

      const reviewed = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'review-1' },
        json: body,
      });
      assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
      assertValid('Finding', reviewed.body);
      assert.equal(reviewed.body.status, 'verified');
      assert.equal(reviewed.body.version, 2);
      assert.equal(reviewed.body.history.length, 1);
      assert.equal(reviewed.body.history[0].status, 'verified');
      assert.equal(reviewed.body.history[0].actor, 'operator');
      assert.equal(reviewed.body.history[0].version, 2);
      assert.deepEqual(reviewed.body.history[0].evidenceIds, [evidence1.id]);
      assert.equal(reviewed.body.history[0].reviewedAt.length > 0, true);

      const replay = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'review-1' },
        json: body,
      });
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.body, reviewed.body);
      const conflict = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'review-1' },
        json: { ...body, note: '不同的复核说明' },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');
      const closed = await api(path, {
        method: 'POST',
        headers: { 'if-match': '"2"', 'idempotency-key': 'review-closed' },
        json: { ...body, status: 'rejected' },
      });
      assert.equal(closed.status, 409);
      assert.equal(closed.body.code, 'STATE_CHANGED');
    });

    await t.test('RPT-01..05 generate versioned async reports, preview frozen snapshots and download both formats', async () => {
      const before = await api(`/api/reports?taskId=${taskId}`);
      assert.equal(before.status, 200);
      assertValid('ReportHeadPage', before.body);
      assert.equal(before.body.total, 1);
      assert.equal(before.body.items[0].reportId, null);
      assert.equal(before.body.items[0].latestVersion, null);
      assert.equal(before.body.items[0].stale, false);
      assert.equal(before.body.items[0].canGenerate, true);

      const noKey = await api(`/api/tasks/${taskId}/reports`, { method: 'POST' });
      assert.equal(noKey.status, 400);
      const queued = await api(`/api/tasks/${taskId}/reports`, {
        method: 'POST',
        headers: { 'idempotency-key': 'report-1' },
      });
      assert.equal(queued.status, 202, JSON.stringify(queued.body));
      assertValid('ReportJob', queued.body);
      assert.equal(queued.body.previousVersion, null);
      assert.equal(queued.body.retryable, false);
      const first = await waitForJob(h, queued.body.jobId);
      assert.equal(first.status, 'succeeded');
      assert.equal(first.version, 1);
      assert.equal(first.previousVersion, null);
      assert.equal(first.retryable, false);

      const reportId = first.reportId;
      const snapshot1 = await api(`/api/reports/${reportId}/versions/1`);
      assert.equal(snapshot1.status, 200);
      assertValid('ReportSnapshot', snapshot1.body);
      assert.equal(snapshot1.body.version, 1);
      assert.equal(snapshot1.body.findings.length, 2);
      assert.equal(
        snapshot1.body.findings.find((item: any) => item.findingId === finding1.id).status,
        'verified',
      );
      assert.equal(snapshot1.body.evidence.length, 2);
      assert.equal(snapshot1.body.formats.join(','), 'json,md');
      assert.equal(snapshot1.body.approvals.length, 0);

      const jsonFile = await api(`/api/reports/${reportId}/versions/1/file?format=json`);
      assert.equal(jsonFile.status, 200);
      assert.deepEqual(jsonFile.body, snapshot1.body);
      const mdFile = await api(`/api/reports/${reportId}/versions/1/file?format=md`);
      assert.equal(mdFile.status, 200);
      assert.match(mdFile.response.headers.get('content-type') ?? '', /text\/markdown/);
      assert.match(mdFile.body, /## Findings/);
      const noFormat = await api(`/api/reports/${reportId}/versions/1/file`);
      assert.equal(noFormat.status, 400);

      const after = await api(`/api/reports?taskId=${taskId}`);
      assert.equal(after.body.items[0].latestVersion, 1);
      assert.equal(after.body.items[0].stale, false);
      assert.equal(after.body.items[0].jobId, first.jobId);

      // Changing a finding after generation makes the current report stale.
      const secondReview = await api(`/api/findings/${finding2.id}`);
      const secondReviewed = await api(`/api/findings/${finding2.id}/reviews`, {
        method: 'POST',
        headers: { 'if-match': `"${secondReview.body.version}"`, 'idempotency-key': 'review-2' },
        json: { status: 'rejected', note: '未能复现。', evidenceIds: [evidence2.id] },
      });
      assert.equal(secondReviewed.status, 200);
      const staleList = await api(`/api/reports?taskId=${taskId}&stale=true`);
      assert.equal(staleList.body.total, 1);
      assert.equal(staleList.body.items[0].stale, true);
      assert.ok(staleList.body.items[0].reportId === reportId);
      const staleFinding = await api(`/api/findings/${finding1.id}`);
      assert.deepEqual(staleFinding.body.staleReportIds, [reportId]);

      const next = await api(`/api/tasks/${taskId}/reports`, {
        method: 'POST',
        headers: { 'idempotency-key': 'report-2' },
      });
      assert.equal(next.status, 202);
      assert.equal(next.body.previousVersion, 1);
      const second = await waitForJob(h, next.body.jobId);
      assert.equal(second.version, 2);
      assert.equal(second.previousVersion, 1);
      const snapshot2 = await api(`/api/reports/${reportId}/versions/2`);
      assert.equal(snapshot2.status, 200);
      assert.equal(snapshot2.body.findings.find((item: any) => item.findingId === finding2.id).status, 'rejected');
      const historical = await api(`/api/reports/${reportId}/versions/1`);
      assert.equal(historical.body.findings.find((item: any) => item.findingId === finding2.id).status, 'candidate');
      const fresh = await api(`/api/reports?taskId=${taskId}`);
      assert.equal(fresh.body.items[0].latestVersion, 2);
      assert.equal(fresh.body.items[0].stale, false);
      assert.deepEqual((await api(`/api/findings/${finding1.id}`)).body.staleReportIds, []);

      assert.equal((await api('/api/report-jobs/missing')).status, 404);
      assert.equal((await api(`/api/reports/${reportId}/versions/99`)).status, 404);
    });
  } finally {
    await h.close();
  }
});
