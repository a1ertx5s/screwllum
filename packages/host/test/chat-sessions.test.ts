import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  StorePlugin,
} from '../src/index.js';

async function setupChatHost(storePath: string): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: storePath });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(ChatSessionsPlugin);
  return ctx;
}

function newEngagement(ctx: Context, name = 'Chat lab'): string {
  return ctx.screwEngagement.createEngagement({
    name,
    authorizationRef: 'AUTH-CHAT-TEST',
    allow: [{ kind: 'host', value: 'example.test' }],
    ports: [443],
    allowedRisks: ['passive'],
    autoApproveRisks: ['passive'],
    allowedCapabilities: ['http_probe'],
    budget: { turns: 15, toolCalls: 70 },
  }).id;
}

function newTask(ctx: Context, engagementId: string, title = 'Chat task'): string {
  return ctx.screwEngagement.createTask({
    engagementId,
    title,
    goals: [{ text: 'Inspect the application' }],
  }).task.id;
}

const envelope = { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 };

test('chat sessions persist, bind once, archive, and retain messages and tool calls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-chat-session-'));
  const storePath = join(dir, 'db.sqlite');
  try {
    const ctx = await setupChatHost(storePath);
    const session = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    assert.match(session.id, /^session_/);
    assert.equal(session.status, 'open');
    assert.equal(session.taskId, null);
    assert.deepEqual(session.budgetState, { allocatedTurns: 0, allocatedToolCalls: 0, topups: 0 });

    const engagementId = newEngagement(ctx);
    const bound = ctx.screwChatSessions.bindEngagement(session.id, engagementId);
    assert.equal(bound.engagementId, engagementId);
    assert.throws(
      () => ctx.screwChatSessions.bindEngagement(session.id, engagementId),
      /already linked/,
    );
    const secondEngagementId = newEngagement(ctx, 'Second');
    ctx.screwChatSessions.bindEngagement(session.id, secondEngagementId);
    assert.deepEqual(
      ctx.screwChatSessions.listSessionEngagementIds(session.id),
      [engagementId, secondEngagementId],
    );
    assert.equal(ctx.screwChatSessions.getSession(session.id)?.engagementId, engagementId);

    const taskId = newTask(ctx, engagementId, 'PHP challenge');
    const taskBound = ctx.screwChatSessions.bindTask(session.id, engagementId, taskId, 'PHP challenge');
    assert.equal(taskBound.taskId, taskId);
    assert.equal(taskBound.activeTaskId, taskId);
    assert.equal(taskBound.title, 'PHP challenge');
    assert.throws(
      () => ctx.screwChatSessions.bindTask(session.id, engagementId, taskId),
      /already linked/,
    );
    const secondTaskId = newTask(ctx, secondEngagementId, 'Reverse challenge');
    const secondTaskBound = ctx.screwChatSessions.bindTask(
      session.id,
      secondEngagementId,
      secondTaskId,
      'Reverse challenge',
    );
    assert.equal(secondTaskBound.taskId, taskId);
    assert.equal(secondTaskBound.activeTaskId, secondTaskId);
    assert.equal(secondTaskBound.title, 'PHP challenge');
    assert.deepEqual(
      ctx.screwChatSessions.listSessionTasks(session.id).map((task) => task.id),
      [taskId, secondTaskId],
    );
    assert.equal(ctx.screwChatSessions.sessionHasTask(session.id, secondTaskId), true);

    const other = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    const otherEngagement = newEngagement(ctx, 'Other chat');
    ctx.screwChatSessions.bindEngagement(other.id, otherEngagement);
    const otherTask = newTask(ctx, otherEngagement);
    assert.throws(
      () => ctx.screwChatSessions.bindTask(other.id, engagementId, otherTask),
      /does not belong/,
    );
    ctx.screwChatSessions.bindTask(other.id, otherEngagement, otherTask, 'Other task');
    const duplicate = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    ctx.screwChatSessions.bindEngagement(duplicate.id, otherEngagement);
    assert.throws(
      () => ctx.screwChatSessions.bindTask(duplicate.id, otherEngagement, otherTask),
      /already linked/,
    );

    const turnId = 'turn_persist';
    ctx.screwChatSessions.appendMessage(session.id, turnId, 'user', 'hello');
    ctx.screwChatSessions.appendMessage(session.id, turnId, 'assistant', { text: 'hi' });
    const call = { callId: 'call-1', name: 'task_show', arguments: { taskId } };
    const toolCallId = ctx.screwChatSessions.beginToolCall(session.id, turnId, call);
    assert.match(toolCallId, /^chatcall_/);
    ctx.screwChatSessions.finishToolCall(session.id, turnId, call.callId, {
      content: '{"ok":true}',
    });
    const calls = ctx.screwChatSessions.listToolCalls(session.id, turnId);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.status, 'completed');
    assert.equal(calls[0]?.isError, false);
    assert.equal(ctx.screwChatSessions.listMessages(session.id).length, 2);

    ctx.screwChatSessions.setPiSessionFile(session.id, join(dir, 'pi.jsonl'));
    ctx.screwChatSessions.setModel(session.id, 'mock/model');
    ctx.screwChatSessions.recordBudgetAllocation(session.id, { turns: 15, toolCalls: 70 });
    const allocated = ctx.screwChatSessions.recordBudgetAllocation(session.id, {
      turns: 12,
      toolCalls: 80,
      topup: true,
    });
    assert.deepEqual(allocated.budgetState, {
      allocatedTurns: 27,
      allocatedToolCalls: 150,
      topups: 1,
    });
    await ctx.fiber.dispose();

    const reopened = await setupChatHost(storePath);
    const loaded = reopened.screwChatSessions.getSession(session.id);
    assert.equal(loaded?.taskId, taskId);
    assert.equal(loaded?.activeTaskId, secondTaskId);
    assert.equal(reopened.screwChatSessions.listSessionTasks(session.id).length, 2);
    assert.equal(loaded?.piSessionFile, join(dir, 'pi.jsonl'));
    assert.equal(loaded?.model, 'mock/model');
    assert.deepEqual(loaded?.budgetState, {
      allocatedTurns: 27,
      allocatedToolCalls: 150,
      topups: 1,
    });
    assert.equal(reopened.screwChatSessions.listMessages(session.id)[1]?.role, 'assistant');
    assert.equal(reopened.screwChatSessions.listToolCalls(session.id).length, 1);

    const latestBefore = reopened.screwChatSessions.latestOpenSession();
    assert.ok(latestBefore !== undefined);
    reopened.screwChatSessions.archiveSession(latestBefore.id);
    assert.notEqual(reopened.screwChatSessions.latestOpenSession()?.id, latestBefore.id);
    await reopened.fiber.dispose();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('chat session turn lease is exclusive, releasable, and expired leases can be taken over', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-chat-lease-'));
  const ctx = await setupChatHost(join(dir, 'db.sqlite'));
  try {
    const session = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    assert.equal(ctx.screwChatSessions.acquireTurn(session.id, 'turn-a', 60_000), true);
    assert.equal(ctx.screwChatSessions.acquireTurn(session.id, 'turn-b', 60_000), false);
    assert.equal(ctx.screwChatSessions.getSession(session.id)?.activeTurnId, 'turn-a');
    ctx.screwChatSessions.releaseTurn(session.id, 'turn-b');
    assert.equal(ctx.screwChatSessions.getSession(session.id)?.activeTurnId, 'turn-a');
    ctx.screwChatSessions.releaseTurn(session.id, 'turn-a');
    assert.equal(ctx.screwChatSessions.acquireTurn(session.id, 'turn-b', 60_000), true);
    ctx.screwChatSessions.releaseTurn(session.id, 'turn-b');

    assert.equal(ctx.screwChatSessions.acquireTurn(session.id, 'turn-expired', -1_000), true);
    assert.equal(ctx.screwChatSessions.acquireTurn(session.id, 'turn-next', 60_000), true);
    assert.equal(ctx.screwChatSessions.getSession(session.id)?.activeTurnId, 'turn-next');
    ctx.screwChatSessions.releaseTurn(session.id, 'turn-next');

    const open = ctx.screwChatSessions.createSession({ budgetEnvelope: envelope });
    ctx.screwChatSessions.archiveSession(open.id);
    assert.equal(ctx.screwChatSessions.acquireTurn(open.id, 'turn-archived', 60_000), false);
    assert.throws(
      () => ctx.screwChatSessions.createSession({
        budgetEnvelope: { ...envelope, maxTotalTurns: 0 },
      }),
      /maxTotalTurns/,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(dir, { recursive: true, force: true });
  }
});
