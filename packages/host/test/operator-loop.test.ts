import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import type { ChatTurnEvent, JsonObject } from '@screwllum/core';
import {
  FakeChatRuntimePlugin,
  FakeChatRuntimeService,
  FakeExecutorPlugin,
  FakePiPlugin,
  type FakeChatScript,
  type FakeChatToolResultRecord,
  type FakePiRunScript,
} from '@screwllum/testkit';
import {
  ApprovalPlugin,
  ArtifactPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  EnginePlugin,
  EvidencePlugin,
  FindingPlugin,
  OperatorPlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
} from '../src/index.js';

interface LoopHarness {
  ctx: Context;
  dir: string;
  chat: FakeChatRuntimeService;
  scripts: FakeChatScript[];
}

async function setupLoop(
  scripts: FakeChatScript[],
  fakePiScripts: FakePiRunScript[] = [],
): Promise<LoopHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-operator-loop-'));
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: join(dir, 'db.sqlite') });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(FindingPlugin);
  await ctx.plugin(PolicyPlugin);
  await ctx.plugin(EvidencePlugin, { dir: join(dir, 'evidence') });
  await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
  await ctx.plugin(ToolsPlugin);
  await ctx.plugin(FakeExecutorPlugin, {
    result: { ok: true, data: { status: 200, body: 'loop-lab-ok' } },
  });
  await ctx.plugin(FakePiPlugin, { scripts: fakePiScripts });
  await ctx.plugin(EnginePlugin);
  await ctx.plugin(ChatSessionsPlugin);
  await ctx.plugin(ArtifactPlugin, { dir: join(dir, 'artifacts') });
  await ctx.plugin(FakeChatRuntimePlugin, { scripts });
  await ctx.plugin(OperatorPlugin, {
    sessionDir: join(dir, 'chat'),
    reportDir: join(dir, 'reports'),
  });
  return {
    ctx,
    dir,
    chat: ctx.get('screwPiChat') as unknown as FakeChatRuntimeService,
    scripts,
  };
}

function payload(record: FakeChatToolResultRecord): Record<string, unknown> {
  return JSON.parse(record.result.content) as JsonObject as Record<string, unknown>;
}

function payloadFor(previous: FakeChatToolResultRecord[], name: string): Record<string, unknown> {
  const matches = previous.filter((record) => record.name === name);
  const record = matches[matches.length - 1];
  if (record === undefined) throw new Error(`missing earlier tool result: ${name}`);
  return payload(record);
}

async function collectObjective(
  ctx: Context,
  sessionId: string,
  objective: string,
  options: { signal?: AbortSignal } = {},
): Promise<ChatTurnEvent[]> {
  const events: ChatTurnEvent[] = [];
  for await (const event of ctx.screwOperator.runObjective(sessionId, objective, options)) {
    events.push(event);
  }
  return events;
}

function loopEnd(events: ChatTurnEvent[]): Extract<ChatTurnEvent, { type: 'loop.finished' }> {
  const event = events[events.length - 1];
  assert.ok(event !== undefined && event.type === 'loop.finished', 'expected loop.finished');
  return event;
}

test('runObjective continues automatically after a partial turn, drives the task, and completes', async () => {
  let runtimeRef: FakeChatRuntimeService | undefined;
  const scripts: FakeChatScript[] = [
    {
      toolCalls: [
        {
          name: 'engagement_create',
          arguments: { target: 'https://loop.example.test/challenge' },
        },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            title: 'Autonomous CTF task',
            goals: [{ text: 'Find the flag' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
      ],
      assistantText: 'Started exploring.',
    },
    {
      toolCalls: [
        {
          name: 'task_run',
          resolveArguments: () => ({
            taskId: String(payloadFor(runtimeRef?.toolResults ?? [], 'task_create').taskId),
            maxSteps: 4,
          }),
        },
        {
          name: 'report_generate',
          resolveArguments: () => ({
            taskId: String(payloadFor(runtimeRef?.toolResults ?? [], 'task_create').taskId),
          }),
        },
        {
          name: 'task_close',
          resolveArguments: () => ({
            taskId: String(payloadFor(runtimeRef?.toolResults ?? [], 'task_create').taskId),
            result: 'completed',
          }),
        },
      ],
      assistantText: 'The objective is complete.',
    },
  ];
  const harness = await setupLoop(scripts, [
    { role: 'planner', toolCalls: [], summary: 'No new directions remain' },
  ]);
  const { ctx } = harness;
  runtimeRef = harness.chat;
  try {
    const session = ctx.screwOperator.createSession();
    assert.equal(session.loopMode, 'autonomous');
    const events = await collectObjective(
      ctx,
      session.id,
      '这是一道 CTF 题，帮我完成 https://loop.example.test/challenge',
    );
    assert.deepEqual(loopEnd(events), {
      type: 'loop.finished',
      status: 'completed',
      iterations: 2,
    });
    assert.equal(events.filter((event) => event.type === 'turn.started').length, 2);
    assert.equal(events.filter((event) => event.type === 'turn.finished').length, 2);
    assert.equal(harness.chat.requests.length, 2);
    assert.match(harness.chat.requests[1]?.prompt ?? '', /Continue autonomously/);
    assert.match(harness.chat.requests[1]?.systemPrompt ?? '', /Autonomous Screwllum Operator/);
    const bound = ctx.screwOperator.getSession(session.id);
    assert.ok(bound?.taskId !== null && bound?.taskId !== undefined);
    assert.equal(ctx.screwEngagement.getTaskDetails(bound.taskId)?.task.status, 'completed');
    assert.equal(bound.activeTurnId, null);
    const messages = ctx.screwChatSessions.listMessages(session.id);
    assert.equal(messages.filter((message) => message.role === 'user').length, 2);
    const calls = ctx.screwChatSessions.listToolCalls(session.id);
    assert.deepEqual(
      calls.map((call) => call.toolName),
      ['engagement_create', 'task_create', 'task_start', 'task_run', 'report_generate', 'task_close'],
    );
    const reportPath = String(payloadFor(harness.chat.toolResults, 'report_generate').path);
    assert.equal(existsSync(reportPath), true);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('runObjective keeps pushing a non-tool answer until maxLoopIterations', async () => {
  const scripts: FakeChatScript[] = [
    { toolCalls: [], assistantText: 'I need more information from you.' },
    { toolCalls: [], assistantText: 'Please confirm how to continue.' },
  ];
  const harness = await setupLoop(scripts);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession({ maxLoopIterations: 2 });
    const events = await collectObjective(ctx, session.id, 'Solve the challenge.');
    assert.deepEqual(loopEnd(events), {
      type: 'loop.finished',
      status: 'max-iterations',
      iterations: 2,
      reason: 'Reached maxLoopIterations=2 before the Task reached a terminal state',
    });
    assert.equal(harness.chat.requests.length, 2);
    assert.match(harness.chat.requests[1]?.prompt ?? '', /Continue autonomously/);
    assert.equal(ctx.screwOperator.getSession(session.id)?.activeTurnId, null);
    assert.equal(
      ctx.screwChatSessions
        .listMessages(session.id)
        .filter((message) => message.role === 'user').length,
      2,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('runObjective stops on external abort without leaking the session lease', async () => {
  const harness = await setupLoop([{ delayMs: 500, assistantText: 'Too slow.' }]);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    const controller = new AbortController();
    const pending = collectObjective(ctx, session.id, 'Solve the challenge.', {
      signal: controller.signal,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    const events = await pending;
    assert.deepEqual(loopEnd(events), {
      type: 'loop.finished',
      status: 'aborted',
      iterations: 1,
    });
    assert.equal(
      events.filter((event) => event.type === 'turn.finished')[0]?.status,
      'aborted',
    );
    assert.equal(ctx.screwOperator.getSession(session.id)?.activeTurnId, null);
    assert.equal(harness.chat.activeTurns, 0);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('runObjective reports a cancelled task as a terminal loop result', async () => {
  const harness = await setupLoop([
    {
      toolCalls: [
        {
          name: 'engagement_create',
          arguments: { target: 'https://cancel.example.test/' },
        },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            title: 'Cancelled task',
            goals: [{ text: 'Stop safely' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_close',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            result: 'cancelled',
          }),
        },
      ],
      assistantText: 'Cancelled the task.',
    },
  ]);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    const events = await collectObjective(ctx, session.id, 'Try and then cancel.');
    assert.deepEqual(loopEnd(events), {
      type: 'loop.finished',
      status: 'cancelled',
      iterations: 1,
    });
    assert.equal(harness.chat.requests.length, 1);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('runObjective stops as blocked when task budget is gone and no top-up is allowed', async () => {
  const harness = await setupLoop([{ toolCalls: [], assistantText: 'Still trying.' }]);
  const { ctx } = harness;
  try {
    const engagement = ctx.screwEngagement.createEngagement({
      name: 'Exhausted autonomous engagement',
      authorizationRef: 'self-declared://operator-agent/test',
      allow: [{ kind: 'host', value: 'loop.example.test' }],
      allowedRisks: ['passive'],
      budget: { turns: 1, toolCalls: 1 },
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      title: 'Exhausted task',
      goals: [{ text: 'Cannot continue without budget' }],
    }).task;
    ctx.screwEngagement.transitionTask(task.id, 'start', 'test');
    const reserved = ctx.screwBudget.reserve(
      { kind: 'task', id: task.id },
      { turns: 1, toolCalls: 1 },
    );
    assert.equal(reserved.ok, true);
    if (!reserved.ok) throw new Error('reservation failed');
    ctx.screwBudget.settle(reserved.reservation.id, { turns: 1, toolCalls: 1 });
    const session = ctx.screwOperator.createSession({ maxTopups: 0 });
    ctx.screwChatSessions.bindEngagement(session.id, engagement.id);
    ctx.screwChatSessions.bindTask(session.id, engagement.id, task.id);

    const events = await collectObjective(ctx, session.id, 'Keep working.');
    assert.deepEqual(loopEnd(events), {
      type: 'loop.finished',
      status: 'blocked',
      iterations: 1,
      reason: 'budget_envelope_exhausted',
    });
    assert.equal(harness.chat.requests.length, 1);
    const balances = ctx.screwBudget.getBalances({ kind: 'task', id: task.id });
    assert.equal(balances.find((balance) => balance.unit === 'turns')?.available, 0);
    assert.equal(balances.find((balance) => balance.unit === 'toolCalls')?.available, 0);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('runObjective moves to the next unfinished session task after the active task closes', async () => {
  let runtimeRef: FakeChatRuntimeService | undefined;
  const scripts: FakeChatScript[] = [
    {
      toolCalls: [
        {
          name: 'engagement_create',
          arguments: { target: 'https://multi.example.test/' },
        },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            kind: 'web',
            title: 'First task',
            goals: [{ text: 'Finish the web task' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            kind: 'reverse',
            title: 'Second task',
            goals: [{ text: 'Finish the reverse task' }],
          }),
        },
        {
          name: 'task_close',
          resolveArguments: (previous) => {
            const first = previous
              .filter((record) => record.name === 'task_create')
              .map((record) => payload(record))
              .find((result) => result.title === 'First task');
            return { taskId: String(first?.taskId), result: 'completed' };
          },
        },
      ],
      assistantText: 'First task complete; the second is still queued.',
    },
    {
      toolCalls: [
        { name: 'task_list', arguments: {} },
        {
          name: 'task_start',
          resolveArguments: () => {
            const second = (runtimeRef?.toolResults ?? [])
              .filter((record) => record.name === 'task_create')
              .map((record) => payload(record))
              .find((result) => result.title === 'Second task');
            return { taskId: String(second?.taskId) };
          },
        },
        {
          name: 'task_close',
          resolveArguments: () => {
            const second = (runtimeRef?.toolResults ?? [])
              .filter((record) => record.name === 'task_create')
              .map((record) => payload(record))
              .find((result) => result.title === 'Second task');
            return { taskId: String(second?.taskId), result: 'completed' };
          },
        },
      ],
      assistantText: 'Both session tasks are now complete.',
    },
  ];
  const harness = await setupLoop(scripts);
  const { ctx } = harness;
  runtimeRef = harness.chat;
  try {
    const session = ctx.screwOperator.createSession();
    const events = await collectObjective(ctx, session.id, '把这堆题都做完。');
    assert.deepEqual(loopEnd(events), {
      type: 'loop.finished',
      status: 'completed',
      iterations: 2,
    });
    assert.equal(harness.chat.requests.length, 2);
    assert.match(harness.chat.requests[1]?.prompt ?? '', /Continue autonomously/);
    const tasks = ctx.screwChatSessions.listSessionTasks(session.id);
    assert.deepEqual(
      tasks.map((task) => [task.title, task.kind, task.status]),
      [
        ['First task', 'web', 'completed'],
        ['Second task', 'reverse', 'completed'],
      ],
    );
    const listed = payloadFor(harness.chat.toolResults, 'task_list');
    assert.equal((listed.tasks as unknown[]).length, 2);
    assert.equal(ctx.screwOperator.getSession(session.id)?.activeTurnId, null);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});
