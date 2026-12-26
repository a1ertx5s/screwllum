import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  ApprovalPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  StorePlugin,
} from '../src/index.js';

const envelope = { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 };

async function setupPolicyHost(storePath: string): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: storePath });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
  await ctx.plugin(ChatSessionsPlugin);
  return ctx;
}

function createBoundTask(ctx: Context, label: string): { engagementId: string; taskId: string } {
  const engagement = ctx.screwEngagement.createEngagement({
    name: label,
    authorizationRef: `AUTH-${label}`,
    allow: [{ kind: 'host', value: 'example.test' }],
    ports: [443],
    allowedRisks: ['passive', 'active'],
    autoApproveRisks: [],
    allowedCapabilities: ['http_probe'],
    budget: { turns: 15, toolCalls: 70 },
  });
  const task = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title: `${label} task`,
    goals: [{ text: 'Check the approval policy' }],
  }).task;
  ctx.screwEngagement.transitionTask(task.id, 'start', 'test');
  return { engagementId: engagement.id, taskId: task.id };
}

test('chat session policy defaults, local configuration, and persistence', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-chat-policy-'));
  const storePath = join(dir, 'db.sqlite');
  try {
    const first = await setupPolicyHost(storePath);
    const defaulted = first.screwChatSessions.createSession({ budgetEnvelope: envelope });
    assert.equal(defaulted.approvalMode, 'human');
    assert.equal(defaulted.loopMode, 'single');
    assert.equal(defaulted.maxLoopIterations, 8);
    const configured = first.screwChatSessions.configureSession(defaulted.id, {
      approvalMode: 'self-approve',
      loopMode: 'autonomous',
      maxLoopIterations: 5,
    });
    assert.equal(configured.approvalMode, 'self-approve');
    assert.equal(configured.loopMode, 'autonomous');
    assert.equal(configured.maxLoopIterations, 5);
    assert.throws(
      () => first.screwChatSessions.configureSession(defaulted.id, { maxLoopIterations: 0 }),
      /maxLoopIterations/,
    );
    assert.throws(
      () => first.screwChatSessions.configureSession(defaulted.id, { loopMode: 'forever' as never }),
      /Unknown loop mode/,
    );
    await first.fiber.dispose();

    const reopened = await setupPolicyHost(storePath);
    const loaded = reopened.screwChatSessions.getSession(defaulted.id);
    assert.equal(loaded?.approvalMode, 'self-approve');
    assert.equal(loaded?.loopMode, 'autonomous');
    assert.equal(loaded?.maxLoopIterations, 5);
    await reopened.fiber.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('self-approve session mode auto-approves only session-bound task requests with audit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-chat-self-approve-'));
  const ctx = await setupPolicyHost(join(dir, 'db.sqlite'));
  try {
    const human = ctx.screwChatSessions.createSession({
      budgetEnvelope: envelope,
      approvalMode: 'human',
      loopMode: 'single',
    });
    const autonomous = ctx.screwChatSessions.createSession({
      budgetEnvelope: envelope,
      approvalMode: 'self-approve',
      loopMode: 'autonomous',
    });
    const humanTask = createBoundTask(ctx, 'Human');
    const selfTask = createBoundTask(ctx, 'Self');
    ctx.screwChatSessions.bindEngagement(human.id, humanTask.engagementId);
    ctx.screwChatSessions.bindTask(human.id, humanTask.engagementId, humanTask.taskId);
    ctx.screwChatSessions.bindEngagement(autonomous.id, selfTask.engagementId);
    ctx.screwChatSessions.bindTask(
      autonomous.id,
      selfTask.engagementId,
      selfTask.taskId,
    );
    assert.equal(ctx.screwChatSessions.getSessionByTaskId(selfTask.taskId)?.id, autonomous.id);

    const request = (taskId: string) => ({
      taskId,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'a'.repeat(64),
      risk: 'active',
      summary: 'Approval-gated probe',
      details: {},
    });
    const humanApproval = ctx.screwApprovals.request(request(humanTask.taskId));
    assert.equal(humanApproval.status, 'pending');
    assert.equal(ctx.screwApprovals.list(humanTask.taskId, 'pending').length, 1);

    const selfApproval = ctx.screwApprovals.request(request(selfTask.taskId));
    assert.equal(selfApproval.status, 'approved');
    assert.equal(selfApproval.decidedBy, 'self-approve-mode');
    assert.equal(
      selfApproval.decisionReason,
      'auto-approved by autonomous session policy',
    );
    assert.ok(selfApproval.decidedAt !== null);
    assert.equal(ctx.screwApprovals.list(selfTask.taskId, 'pending').length, 0);
    const selfActivity = ctx.screwStore
      .listActivity(100)
      .filter(
        (activity) =>
          activity.taskId === selfTask.taskId &&
          (activity.kind === 'approval.requested' || activity.kind === 'approval.decided'),
      );
    assert.equal(selfActivity.length, 2);
    assert.equal(
      selfActivity.find((activity) => activity.kind === 'approval.decided')?.actor,
      'self-approve-mode',
    );

    // A task not bound to a chat session remains human-gated.
    const unbound = createBoundTask(ctx, 'Unbound');
    const unboundApproval = ctx.screwApprovals.request(request(unbound.taskId));
    assert.equal(unboundApproval.status, 'pending');
  } finally {
    await ctx.fiber.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
