#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  assertSchema,
  createHarness,
  createSession,
  createTask,
  waitFor,
} from '../../packages/web-api/dist/test/scripted-harness.js';

/**
 * Batch C + D scripted smoke.
 *
 * This runs the real SQLite/WebApiPlugin stack but substitutes the LLM
 * runtime with a deterministic scripted implementation (no API key needed).
 * Use it to verify the HTTP/SSE contract; for real model execution see the
 * Batch C/D debugging document.
 */
async function runBatchC() {
  const h = await createHarness({
    chatScripts: [
      { deltas: ['你好，', '这是完整回复。'], final: '你好，这是完整回复。' },
      { hang: true },
      { deltas: ['重试成功'], final: '重试成功' },
    ],
  });
  try {
    const sessionId = await createSession(h, 'smoke-c-session');
    const before = h.ctx.screwEvents.headSeq();
    const sent = await h.api(`/api/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { 'idempotency-key': 'smoke-c-msg-1' },
      json: { taskId: null, text: '你好，请回复' },
    });
    assert.equal(sent.status, 202);
    assertSchema(h.validator, 'Turn', sent.body);
    const turnId = sent.body.turnId;

    const completed = await waitFor(async () => {
      const current = await h.api(`/api/sessions/${sessionId}/turns/${turnId}`);
      return current.body.status === 'completed' ? current.body : undefined;
    });
    assertSchema(h.validator, 'Turn', completed);
    const page = await h.api(`/api/sessions/${sessionId}/messages`);
    assertSchema(h.validator, 'MessagePage', page.body);
    assert.equal(page.body.total, 2);
    assert.equal(page.body.items[1].text, '你好，这是完整回复。');
    assert.equal(page.body.items[1].lastIndex, 2);
    const events = h.ctx.screwEvents.readAfter(before).filter((event) => event.turnId === turnId);
    for (const event of events) assertSchema(h.validator, 'EventEnvelope', event);
    assert.deepEqual(
      events.filter((event) => event.type === 'assistant.delta').map((event) => event.payload.index),
      [1, 2],
    );
    console.log('PASS SES-06/07/05 message -> Turn -> messages -> SSE events');

    const hanging = await h.api(`/api/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { 'idempotency-key': 'smoke-c-msg-2' },
      json: { taskId: null, text: '停止并重试' },
    });
    assert.equal(hanging.status, 202);
    const streaming = await waitFor(async () => {
      const current = await h.api(`/api/sessions/${sessionId}/turns/${hanging.body.turnId}`);
      return current.body.status === 'streaming' ? current.body : undefined;
    });
    const stopped = await h.api(`/api/sessions/${sessionId}/turns/${hanging.body.turnId}/stop`, {
      method: 'POST',
      headers: { 'idempotency-key': 'smoke-c-stop-1' },
    });
    assert.equal(stopped.status, 200);
    assert.equal(stopped.body.status, 'stopped');
    assert.equal(stopped.body.retryable, true);
    const retried = await h.api(`/api/sessions/${sessionId}/turns/${hanging.body.turnId}/retry`, {
      method: 'POST',
      headers: { 'idempotency-key': 'smoke-c-retry-1' },
    });
    assert.equal(retried.status, 202);
    assert.equal(retried.body.attempt, 2);
    assert.notEqual(retried.body.turnId, hanging.body.turnId);
    await waitFor(async () => {
      const current = await h.api(`/api/sessions/${sessionId}/turns/${retried.body.turnId}`);
      return current.body.status === 'completed' ? current.body : undefined;
    });
    console.log('PASS SES-08 stop -> SES-09 retry attempt 2');
    void streaming;
  } finally {
    await h.close();
  }
}

async function runBatchD() {
  const h = await createHarness({
    piScripts: [
      {
        role: 'planner',
        toolCalls: [
          {
            name: 'screw_add_intents',
            arguments: { intents: [{ summary: '检查文档入口', priority: 1, dedupeKey: 'smoke-entry' }] },
          },
        ],
        summary: 'planned one intent',
      },
      {
        role: 'worker',
        toolCalls: [
          {
            name: 'record_fact',
            arguments: {
              summary: '仅根据已有信息推断：入口可能存在差异',
              source: 'inference',
              confidence: 'inferred',
            },
          },
        ],
        summary: 'worker done',
      },
      { role: 'planner', summary: 'nothing new', toolCalls: [] },
      { role: 'planner', summary: 'nothing new again', toolCalls: [] },
    ],
  });
  try {
    const sessionId = await createSession(h, 'smoke-d-session');
    const task = await createTask(h, sessionId, 'smoke-d-task');
    const taskId = task.taskId;

    const execution = await h.api(`/api/tasks/${taskId}/execution`);
    assert.equal(execution.status, 200);
    assertSchema(h.validator, 'Execution', execution.body);
    assert.equal(execution.body.budget.allocatedTurns, 15);
    assert.equal(execution.body.budget.allocatedToolCalls, 70);
    assert.ok(execution.body.nodes.some((node) => node.nodeId === 'node-planner'));
    console.log('PASS EXE-01 execution sketch');

    const start = await h.api(`/api/tasks/${taskId}/start`, {
      method: 'POST',
      headers: { 'if-match': '"1"', 'idempotency-key': 'smoke-d-start' },
    });
    assert.equal(start.status, 200);
    assert.equal(start.body.status, 'active');
    const paused = await waitFor(async () => {
      const current = await h.api(`/api/tasks/${taskId}`);
      return current.body.task.status === 'paused' ? current.body : undefined;
    });
    assert.equal(paused.task.actions.includes('resume'), true);
    console.log('PASS TSK-06 start drives the task to paused');

    const records = await h.api(`/api/tasks/${taskId}/nodes/node-planner/events`);
    assert.equal(records.status, 200);
    assertSchema(h.validator, 'NodeRecordPage', records.body);
    assert.ok(records.body.total >= 2);
    const live = h.ctx.screwEvents.readAfter(0).filter((event) => event.taskId === taskId);
    assert.ok(live.some((event) => event.type === 'execution.message'));
    assert.ok(live.some((event) => event.type === 'execution.node_updated'));
    assert.ok(live.some((event) => event.type === 'task.updated'));
    console.log('PASS EXE-02 node record page and live execution events');

    const approvalRecord = h.ctx.screwApprovals.request({
      taskId,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'smoke-digest',
      risk: 'passive',
      summary: '检查文档入口',
      details: { title: '发起入口检查', initiator: 'Worker 01', scope: 'docs.example.test', preview: 'GET /archive' },
    });
    const approvalList = await h.api(`/api/approvals?taskId=${taskId}&status=pending`);
    assert.equal(approvalList.status, 200);
    assertSchema(h.validator, 'ApprovalPage', approvalList.body);
    const approval = approvalList.body.items[0];
    assert.equal(approval.approvalId, approvalRecord.id);
    const decided = await h.api(`/api/approvals/${approval.approvalId}/decision`, {
      method: 'POST',
      headers: { 'if-match': '"1"', 'idempotency-key': 'smoke-d-decide' },
      json: { decision: 'approved', note: '核对完成' },
    });
    assert.equal(decided.status, 200);
    assert.equal(decided.body.status, 'approved');
    assert.equal(decided.body.result.source, 'operator');
    console.log('PASS APR-01/02/03 list -> detail -> decision');

    const version = paused.task.version;
    const resumed = await h.api(`/api/tasks/${taskId}/resume`, {
      method: 'POST',
      headers: { 'if-match': `"${version}"`, 'idempotency-key': 'smoke-d-resume' },
    });
    assert.equal(resumed.status, 200);
    const pausedAgain = await waitFor(async () => {
      const current = await h.api(`/api/tasks/${taskId}`);
      return current.body.task.status === 'paused' ? current.body : undefined;
    });
    const ended = await h.api(`/api/tasks/${taskId}/end`, {
      method: 'POST',
      headers: { 'if-match': `"${pausedAgain.task.version}"`, 'idempotency-key': 'smoke-d-end' },
      json: {},
    });
    assert.equal(ended.status, 202);
    assert.equal(ended.body.status, 'closing');
    const cancelled = await waitFor(async () => {
      const current = await h.api(`/api/tasks/${taskId}`);
      return current.body.task.status === 'cancelled' ? current.body : undefined;
    });
    assert.notEqual(cancelled.endedAt, null);
    console.log('PASS TSK-08 resume -> TSK-09 end -> cancelled');
  } finally {
    await h.close();
  }
}

try {
  await runBatchC();
  await runBatchD();
  console.log('BATCH C + D SCRIPTED SMOKE PASS');
} catch (error) {
  console.error(`BATCH C + D SMOKE FAIL: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exitCode = 1;
}
