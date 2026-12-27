import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createScrewllumRuntime } from '@screwllum/composition';
import { createTempWorkspace } from '@screwllum/testkit';
import { WebApiPlugin, findOpenApiContractPath, loadContract, type ProblemBody } from '../src/index.js';

function dayOffset(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = new Date(`${map.year}-${map.month}-${map.day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test('Batch B creates sessions, engagements, attachments and tasks transactionally', async (t) => {
  const workspace = createTempWorkspace('screwllum-web-batch-b-');
  const modelsPath = workspace.path('models.json');
  writeFileSync(
    modelsPath,
    JSON.stringify({
      providers: {
        'local-gateway': {
          baseUrl: 'http://127.0.0.1:3425/v1',
          api: 'openai-completions',
          apiKey: 'sk-batch-b-secret',
          models: [{ id: 'auto/deepseek-v4.1-flash', name: 'DeepSeek Local' }],
        },
      },
    }),
  );
  const staticDir = workspace.path('ui');
  mkdirSync(staticDir, { recursive: true });
  writeFileSync(join(staticDir, 'index.html'), '<div id="root"></div>');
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
  await ctx.plugin(WebApiPlugin, { host: '127.0.0.1', port: 0, staticDir, heartbeatMs: 50 });
  const base = ctx.screwWebApi.url;
  const { validator } = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.ops.yaml'));
  const assertSchema = (name: string, value: unknown): void => {
    const result = validator.validateSchema(name, value);
    assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 5))}`);
  };
  const jsonHeaders = (key?: string): Record<string, string> => ({
    'content-type': 'application/json',
    ...(key === undefined ? {} : { 'idempotency-key': key }),
  });
  const json = async <T = Record<string, any>>(
    path: string,
    init: RequestInit = {},
  ): Promise<{ status: number; body: T; response: Response }> => {
    const response = await fetch(base + path, init);
    const body = (await response.json()) as T;
    return { status: response.status, body, response };
  };
  let sessionId = '';
  let engagementId = '';
  let attachmentId = '';
  try {
    let response = await json('/api/sessions', {
      method: 'POST', headers: jsonHeaders('sess-create-1'), body: '{}',
    });
    assert.equal(response.status, 201);
    assertSchema('Session', response.body);
    assert.equal(response.body.title, '新会话');
    assert.equal(response.body.version, 1);
    assert.deepEqual(response.body.budgetEnvelope, {
      maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2,
    });
    assert.match(response.response.headers.get('x-event-cursor') ?? '', /^evt-/);
    sessionId = response.body.sessionId;

    const replay = await json('/api/sessions', {
      method: 'POST', headers: jsonHeaders('sess-create-1'), body: '{}',
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.body.sessionId, sessionId);
    const conflict = await json('/api/sessions', {
      method: 'POST', headers: jsonHeaders('sess-create-1'), body: JSON.stringify({ title: 'different' }),
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');
    assertSchema('Problem', conflict.body);
    const policy = await json('/api/sessions', {
      method: 'POST', headers: jsonHeaders('sess-policy'), body: JSON.stringify({ loopMode: 'autonomous' }),
    });
    assert.equal(policy.status, 422);
    assert.equal(policy.body.code, 'POLICY_UNSUPPORTED');
    assert.equal(policy.body.fields[0].field, 'loopMode');
    const missingKey = await json('/api/sessions', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    assert.equal(missingKey.status, 400);
    assert.equal(missingKey.body.code, 'BAD_REQUEST');
    const badBody = await json('/api/sessions', {
      method: 'POST', headers: jsonHeaders('sess-bad'), body: JSON.stringify({ extra: true }),
    });
    assert.equal(badBody.status, 422);
    assert.equal(badBody.body.code, 'VALIDATION_FAILED');

    let session = await json(`/api/sessions/${sessionId}`);
    assert.equal(session.status, 200);
    assertSchema('SessionDetail', session.body);
    assert.equal(session.body.activeTurn, null);
    assert.equal(session.body.attachmentCount, 0);

    const engagementInput = {
      name: '内部资料复核', owner: '文档组', scope: '已归档文档集合',
      exclusions: ['未发布资料'], validFrom: dayOffset(-10), validTo: dayOffset(10),
      policy: 'confirm_write', target: 'https://docs.example.test:8443/archive',
    };
    response = await json('/api/engagements', {
      method: 'POST', headers: jsonHeaders('eng-create-1'), body: JSON.stringify(engagementInput),
    });
    assert.equal(response.status, 201);
    assertSchema('Engagement', response.body);
    assert.equal(response.body.status, 'active');
    assert.equal(response.body.usable, true);
    assert.equal(response.body.version, 1);
    engagementId = response.body.engagementId;
    const engagementReplay = await json('/api/engagements', {
      method: 'POST', headers: jsonHeaders('eng-create-1'), body: JSON.stringify(engagementInput),
    });
    assert.equal(engagementReplay.body.engagementId, engagementId);
    const engagementConflict = await json('/api/engagements', {
      method: 'POST', headers: jsonHeaders('eng-create-1'),
      body: JSON.stringify({ ...engagementInput, owner: '另一个组' }),
    });
    assert.equal(engagementConflict.status, 409);
    const invalidDates = await json('/api/engagements', {
      method: 'POST', headers: jsonHeaders('eng-bad-dates'),
      body: JSON.stringify({ ...engagementInput, validFrom: dayOffset(2), validTo: dayOffset(1) }),
    });
    assert.equal(invalidDates.status, 422);
    assert.equal(invalidDates.body.code, 'VALIDATION_FAILED');
    const compiled = ctx.screwEngagement.getEngagement(engagementId);
    assert.ok(compiled !== undefined);
    assert.deepEqual(compiled.allow, [{ kind: 'host', value: 'docs.example.test' }]);
    assert.deepEqual(compiled.ports, [8443]);
    assert.deepEqual(compiled.allowedRisks, ['passive', 'active']);
    assert.deepEqual(compiled.autoApproveRisks, ['passive']);

    const form = new FormData();
    form.append('file', new Blob(['# 复核\n归档记录 OK'], { type: 'text/markdown' }), 'review.md');
    const upload = await fetch(base + `/api/sessions/${sessionId}/attachments`, {
      method: 'POST', headers: { 'idempotency-key': 'upload-1' }, body: form,
    });
    const uploaded = (await upload.json()) as Record<string, any>;
    assert.equal(upload.status, 201);
    assertSchema('Attachment', uploaded);
    attachmentId = uploaded.attachmentId;
    assert.equal(uploaded.file.name, 'review.md');
    assert.equal(uploaded.file.mediaType, 'text/markdown');
    assert.deepEqual(uploaded.taskIds, []);
    assert.equal(uploaded.file.sha256.length, 64);
    const uploadReplayForm = new FormData();
    uploadReplayForm.append('file', new Blob(['# 复核\n归档记录 OK'], { type: 'text/markdown' }), 'review.md');
    const uploadReplay = await fetch(base + `/api/sessions/${sessionId}/attachments`, {
      method: 'POST', headers: { 'idempotency-key': 'upload-1' }, body: uploadReplayForm,
    });
    assert.equal(((await uploadReplay.json()) as Record<string, any>).attachmentId, attachmentId);
    const uploadConflictForm = new FormData();
    uploadConflictForm.append('file', new Blob(['different'], { type: 'text/plain' }), 'review.md');
    const uploadConflict = await fetch(base + `/api/sessions/${sessionId}/attachments`, {
      method: 'POST', headers: { 'idempotency-key': 'upload-1' }, body: uploadConflictForm,
    });
    assert.equal(uploadConflict.status, 409);
    const zeroFile = new FormData();
    zeroFile.append('file', new Blob([]), 'empty.txt');
    const zeroUpload = await fetch(base + `/api/sessions/${sessionId}/attachments`, {
      method: 'POST', headers: { 'idempotency-key': 'upload-zero' }, body: zeroFile,
    });
    assert.equal(zeroUpload.status, 422);

    const listedAttachments = await json(`/api/sessions/${sessionId}/attachments`);
    assertSchema('AttachmentPage', listedAttachments.body);
    assert.equal(listedAttachments.body.total, 1);
    assert.equal(listedAttachments.body.items[0].attachmentId, attachmentId);
    const preview = await json(
      `/api/sessions/${sessionId}/attachments/${attachmentId}/preview`,
    );
    assertSchema('Preview', preview.body);
    assert.equal(preview.body.state, 'ready');
    assert.equal(preview.body.text, '# 复核\n归档记录 OK');
    assert.equal(preview.body.truncated, false);

    const options = await json('/api/tasks/create-options');
    assert.equal(options.status, 200);
    assertSchema('CreateOptions', options.body);
    assert.equal(options.body.engagements[0].snapshot.engagementId, engagementId);
    assert.equal(options.body.defaults.defaultsVersion, 1);
    assert.deepEqual(options.body.defaults.budget, { workers: 3, turns: 15, calls: 70 });
    assert.equal(options.body.models[0].modelId, 'auto/deepseek-v4.1-flash');
    assert.equal(options.body.defaults.models.worker, 'auto/deepseek-v4.1-flash');
    assert.deepEqual(options.body.bounds.min, { workers: 1, turns: 3, calls: 1 });
    assert.ok(options.body.kinds.includes('general'));

    const taskBody = {
      clientRequestId: 'create-task-1', sessionId, attachmentIds: [attachmentId],
      name: '文档站基线复核', objective: ' 核对文档清单，整理差异。 ', kind: 'general',
      engagementId, engagementVersion: 1, defaultsVersion: 1,
      overrides: { budget: { workers: 2, turns: 20, calls: 80 } },
    };
    const created = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(), body: JSON.stringify(taskBody),
    });
    assert.equal(created.status, 201);
    assertSchema('TaskDetail', created.body);
    assert.equal(created.body.objective, '核对文档清单，整理差异。');
    assert.equal(created.body.task.status, 'draft');
    assert.deepEqual(created.body.task.actions, ['start', 'configure']);
    assert.equal(created.body.config.source, 'custom');
    assert.deepEqual(created.body.config.budget, { workers: 2, turns: 20, calls: 80 });
    assert.deepEqual(created.body.attachmentIds, [attachmentId]);
    assert.equal(created.body.sourceMessageId, null);
    assert.equal(created.body.task.sessionId, sessionId);
    assert.deepEqual(created.body.config.unavailableModelIds, []);
    const taskId = created.body.task.taskId;
    const replayTask = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(), body: JSON.stringify(taskBody),
    });
    assert.equal(replayTask.status, 201);
    assert.equal(replayTask.body.task.taskId, taskId);
    const taskConflict = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, objective: '另一个目标' }),
    });
    assert.equal(taskConflict.status, 409);
    assert.equal(taskConflict.body.code, 'IDEMPOTENCY_CONFLICT');

    const taskDetail = await json(`/api/tasks/${taskId}`);
    assert.equal(taskDetail.status, 200);
    assertSchema('TaskDetail', taskDetail.body);
    assert.equal(taskDetail.body.task.taskId, taskId);
    assert.equal(taskDetail.body.engagement.engagementId, engagementId);
    assert.equal(taskDetail.body.sessionPolicy.approvalMode, 'human');
    const creation = await json('/api/task-requests/create-task-1');
    assertSchema('CreationStatus', creation.body);
    assert.equal(creation.body.status, 'created');
    assert.equal(creation.body.result.task.taskId, taskId);
    assert.equal(creation.body.retryAfterMs, null);
    const missingCreation = await json('/api/task-requests/no-such-request');
    assert.equal(missingCreation.status, 404);
    assert.equal(missingCreation.body.code, 'NOT_FOUND');

    const taskPage = await json(`/api/tasks?status=all&query=${encodeURIComponent('文档')}&sessionId=${sessionId}&engagementId=${engagementId}&pendingApproval=false&sort=name_asc&limit=1`);
    assert.equal(taskPage.status, 200);
    assertSchema('TaskPage', taskPage.body);
    assert.equal(taskPage.body.total, 1);
    assert.equal(taskPage.body.items[0].taskId, taskId);
    assert.equal(taskPage.body.nextCursor, null);
    assert.deepEqual(taskPage.body.counts, {
      all: 1, draft: 1, active: 0, paused: 0, closing: 0,
      completed: 0, failed: 0, cancelled: 0, pendingApproval: 0,
    });
    const badStatus = await json('/api/tasks?status=nope');
    assert.equal(badStatus.status, 400);
    const stale = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, clientRequestId: 'create-stale', engagementVersion: 2 }),
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'STALE_OPTIONS');
    const badRef = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, clientRequestId: 'create-bad-ref', attachmentIds: ['file_missing'] }),
    });
    assert.equal(badRef.status, 422);
    assert.equal(badRef.body.code, 'REFERENCE_INVALID');
    const modelOverride = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, clientRequestId: 'create-model-override', overrides: { models: {} } }),
    });
    assert.equal(modelOverride.status, 422);
    assert.equal(modelOverride.body.code, 'VALIDATION_FAILED');
    const localPaths = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, clientRequestId: 'create-local-path', localPaths: ['/etc/passwd'] }),
    });
    assert.equal(localPaths.status, 422);
    assert.equal(localPaths.body.code, 'VALIDATION_FAILED');

    const secondTask = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({
        ...taskBody,
        clientRequestId: 'create-task-2',
        sessionId: null,
        attachmentIds: [],
        name: '独立任务',
        objective: '不依赖已有会话',
      }),
    });
    assert.equal(secondTask.status, 201);
    assertSchema('TaskDetail', secondTask.body);
    assert.notEqual(secondTask.body.task.sessionId, sessionId);
    const implicitSession = await json(`/api/sessions/${secondTask.body.task.sessionId}`);
    assert.equal(implicitSession.body.session.taskIds.length, 1);
    assert.equal(implicitSession.body.session.version, 2);

    const reusableTask = await json('/api/tasks', {
      method: 'POST', headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, clientRequestId: 'create-task-3', name: '复用附件' }),
    });
    assert.equal(reusableTask.status, 201);
    assert.equal(reusableTask.body.attachmentIds[0], attachmentId);
    const attachmentsAfter = await json(`/api/sessions/${sessionId}/attachments?taskId=${taskId}`);
    assert.equal(attachmentsAfter.body.total, 1);
    assert.ok(attachmentsAfter.body.items[0].taskIds.includes(taskId));
    assert.ok(attachmentsAfter.body.items[0].taskIds.includes(reusableTask.body.task.taskId));

    const detailAfter = await json(`/api/sessions/${sessionId}`);
    assert.equal(detailAfter.body.attachmentCount, 1);
    assert.equal(detailAfter.body.session.taskIds.length, 2);
    assert.equal(detailAfter.body.tasks.length, 2);
    assert.equal(detailAfter.body.session.version, 3);
    assert.ok(detailAfter.body.session.activeTaskId !== null);
    const noSession = await json('/api/sessions/session_missing');
    assert.equal(noSession.status, 404);

    const eventTypes = ctx.screwEvents.readAfter(0).map((event) => event.type);
    assert.ok(eventTypes.includes('session.updated'));
    assert.ok(eventTypes.includes('attachment.updated'));
    assert.ok(eventTypes.includes('session.task_bound'));
    for (const event of ctx.screwEvents.readAfter(0)) {
      if (['session.updated', 'attachment.updated', 'session.task_bound'].includes(event.type)) {
        assertSchema('EventEnvelope', event);
      }
    }
  } finally {
    await ctx.fiber.dispose();
    workspace.cleanup();
  }
});
