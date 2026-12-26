import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  ApprovalPlugin,
  BudgetPlugin,
  EngagementPlugin,
  EvidencePlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
} from '../src/index.js';
import {
  FakeExecutorPlugin,
  type FakeExecutorService,
} from '@screwllum/testkit';

async function setupHost(autoApprove: boolean, toolCalls: number): Promise<{
  ctx: Context;
  evidenceDir: string;
  taskId: string;
  intentId: string;
  executor: FakeExecutorService;
}> {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'screwllum-tools-'));
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: ':memory:' });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(PolicyPlugin);
  await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
  await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
  await ctx.plugin(ToolsPlugin);
  await ctx.plugin(FakeExecutorPlugin, {
    result: { ok: true, data: { status: 200, body: 'lab-ok' } },
  });
  const engagement = ctx.screwEngagement.createEngagement({
    name: 'Gateway lab',
    authorizationRef: 'AUTH-GATEWAY',
    allow: [{ kind: 'domain', value: 'example.test' }],
    ports: [80, 443],
    allowedRisks: ['passive'],
    ...(autoApprove ? { autoApproveRisks: ['passive' as const] } : {}),
    allowedCapabilities: ['http_probe'],
    budget: { tokens: 5_000, turns: 5, toolCalls },
  });
  const task = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title: 'Gateway task',
    goals: [{ text: 'Observe one HTTP response' }],
  }).task;
  ctx.screwEngagement.transitionTask(task.id, 'start');
  const intent = ctx.screwEngagement.createIntent({
    taskId: task.id,
    summary: 'Probe HTTP',
    initialState: 'ready',
  });
  return {
    ctx,
    evidenceDir,
    taskId: task.id,
    intentId: intent.id,
    executor: ctx.get('screwExecutor') as unknown as FakeExecutorService,
  };
}

function toolCall(url: string, callId = 'tool-call-1') {
  return {
    callId,
    name: 'http_probe',
    arguments: { url },
  };
}

test('ToolGateway denies out-of-scope probes before approval, budget or executor', async () => {
  const { ctx, evidenceDir, taskId, intentId, executor } = await setupHost(true, 3);
  try {
    const result = await ctx.screwTools.executeTool({
      taskId,
      intentId,
      call: toolCall('http://outside.test/'),
    });
    assert.equal(result.isError, true);
    assert.equal(result.errorCode, 'policy_denied');
    assert.match(result.content, /TARGET_OUT_OF_SCOPE/);
    assert.equal(executor.calls.length, 0);
    assert.equal(ctx.screwApprovals.list(taskId).length, 0);
    assert.equal(
      ctx.screwBudget
        .getBalances({ kind: 'task', id: taskId })
        .find((balance) => balance.unit === 'toolCalls')?.used,
      0,
    );
    assert.ok(
      ctx.screwStore.listActivity(100).some((entry) => entry.kind === 'tool.rejected'),
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('needs_approval waits for operator, then executes once and stores immutable evidence', async () => {
  const { ctx, evidenceDir, taskId, intentId, executor } = await setupHost(false, 2);
  try {
    const pending = ctx.screwTools.executeTool({
      taskId,
      intentId,
      call: toolCall('http://example.test/path'),
    });
    const requested = ctx.screwApprovals.list(taskId, 'pending');
    assert.equal(requested.length, 1);
    assert.equal(requested[0]?.capability, 'http_probe');
    assert.equal(requested[0]?.details.url, 'http://example.test/path');
    assert.equal(executor.calls.length, 0);

    const approved = ctx.screwApprovals.approve(requested[0]!.id, 'test-operator', 'lab ok');
    assert.equal(approved.status, 'approved');
    const result = await pending;
    assert.notEqual(result.isError, true);
    assert.ok(result.evidenceId);
    assert.equal(result.approvalId, requested[0]!.id);
    assert.equal(executor.calls.length, 1);

    const evidence = ctx.screwEvidence.getEvidence(result.evidenceId!);
    assert.ok(evidence !== undefined);
    assert.equal(evidence.taskId, taskId);
    assert.deepEqual(evidence.metadata, {
      taskId,
      intentId,
      capability: 'http_probe',
      actionDigest: executor.calls[0]!.actionDigest,
      approvalId: requested[0]!.id,
    });
    const payload = JSON.parse(ctx.screwEvidence.readEvidence(evidence.id).toString('utf8'));
    assert.equal(payload.capability, 'http_probe');
    assert.equal(payload.url, 'http://example.test/path');
    assert.deepEqual(payload.result, { status: 200, body: 'lab-ok' });

    const balance = ctx.screwBudget
      .getBalances({ kind: 'task', id: taskId })
      .find((item) => item.unit === 'toolCalls');
    assert.deepEqual(balance, {
      unit: 'toolCalls',
      limit: 2,
      used: 1,
      reserved: 0,
      available: 1,
    });

    const second = ctx.screwTools.executeTool({
      taskId,
      intentId,
      call: toolCall('http://example.test/second', 'tool-call-2'),
    });
    const secondApproval = ctx.screwApprovals.list(taskId, 'pending')[0];
    assert.ok(secondApproval !== undefined);
    assert.equal(ctx.screwApprovals.deny(secondApproval.id, 'test-operator').status, 'denied');
    const denied = await second;
    assert.equal(denied.isError, true);
    assert.equal(denied.errorCode, 'approval_not_approved');
    assert.match(denied.content, /Approval denied/);
    assert.equal(executor.calls.length, 1);
    assert.equal(ctx.screwEvidence.listEvidence(taskId).length, 1);

    const kinds = ctx.screwStore.listActivity(100).map((entry) => entry.kind);
    assert.ok(kinds.includes('approval.requested'));
    assert.ok(kinds.includes('approval.decided'));
    assert.ok(kinds.includes('tool.executed'));
    assert.ok(kinds.includes('tool.approval-blocked'));
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('auto-approved ToolGateway calls still stop at the toolCalls budget', async () => {
  const { ctx, evidenceDir, taskId, intentId, executor } = await setupHost(true, 1);
  try {
    const first = await ctx.screwTools.executeTool({
      taskId,
      intentId,
      call: toolCall('http://example.test/one', 'auto-call-1'),
    });
    assert.notEqual(first.isError, true);
    assert.ok(first.evidenceId);
    assert.equal(ctx.screwApprovals.list(taskId).length, 0);

    const second = await ctx.screwTools.executeTool({
      taskId,
      intentId,
      call: toolCall('http://example.test/two', 'auto-call-2'),
    });
    assert.equal(second.isError, true);
    assert.equal(second.errorCode, 'budget_exhausted');
    assert.match(second.content, /Insufficient toolCalls budget/);
    assert.equal(executor.calls.length, 1);
    assert.equal(ctx.screwEvidence.listEvidence(taskId).length, 1);
    assert.ok(
      ctx.screwStore.listActivity(100).some((entry) => entry.kind === 'tool.budget-blocked'),
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('Fact validation requires evidence for observations and only allows inferred expectations', async () => {
  const { ctx, evidenceDir, taskId, intentId } = await setupHost(true, 3);
  try {
    assert.throws(
      () =>
        ctx.screwEngagement.recordFact({
          taskId,
          intentId,
          source: 'target_response',
          confidence: 'observed',
          summary: 'A response was observed',
        }),
      /requires at least one evidence reference/,
    );
    assert.throws(
      () =>
        ctx.screwEngagement.recordFact({
          taskId,
          intentId,
          source: 'inference',
          confidence: 'observed',
          summary: 'An inference marked observed',
        }),
      /requires confidence "inferred"/,
    );
    assert.throws(
      () =>
        ctx.screwEngagement.recordFact({
          taskId,
          intentId,
          source: 'tool_output',
          confidence: 'inferred',
          summary: 'Tool output marked inferred',
        }),
      /must use confidence "observed"/,
    );

    const evidence = ctx.screwEvidence.store({
      taskId,
      content: JSON.stringify({ status: 200 }),
      mediaType: 'application/json',
    });
    const observed = ctx.screwEngagement.recordFact({
      taskId,
      intentId,
      source: 'target_response',
      confidence: 'observed',
      summary: 'The target returned HTTP 200',
      evidenceRefs: [evidence.id],
    });
    assert.deepEqual(observed.evidenceRefs, [evidence.id]);

    const inferred = ctx.screwEngagement.recordFact({
      taskId,
      intentId,
      source: 'inference',
      confidence: 'inferred',
      summary: 'A hypothesis without evidence',
    });
    assert.deepEqual(inferred.evidenceRefs, []);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});
