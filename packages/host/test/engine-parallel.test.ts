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
  EnginePlugin,
  EvidencePlugin,
  FindingPlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
} from '../src/index.js';
import {
  FakeExecutorPlugin,
  FakePiPlugin,
  type FakeExecutorService,
  type FakePiRunScript,
  type FakePiService,
} from '@screwllum/testkit';

async function setupParallelEngine(
  scripts: FakePiRunScript[],
  budget: Record<string, number>,
): Promise<{
  ctx: Context;
  taskId: string;
  evidenceDir: string;
  executor: FakeExecutorService;
  fakePi: FakePiService;
}> {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'screwllum-parallel-'));
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: ':memory:' });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(FindingPlugin);
  await ctx.plugin(PolicyPlugin);
  await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
  await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
  await ctx.plugin(ToolsPlugin);
  await ctx.plugin(FakeExecutorPlugin, {
    result: { ok: true, data: { status: 200, body: 'parallel-lab-ok' } },
  });
  await ctx.plugin(FakePiPlugin, { scripts });
  await ctx.plugin(EnginePlugin);
  const engagement = ctx.screwEngagement.createEngagement({
    name: 'Parallel Engine lab',
    authorizationRef: 'AUTH-PARALLEL',
    allow: [{ kind: 'domain', value: 'example.test' }],
    ports: [80, 443],
    allowedRisks: ['passive'],
    autoApproveRisks: ['passive'],
    allowedCapabilities: ['http_probe'],
    budget,
  });
  const task = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title: 'Parallel Engine task',
    goals: [{ text: 'Run independent intents concurrently' }],
  }).task;
  ctx.screwEngagement.transitionTask(task.id, 'start');
  return {
    ctx,
    taskId: task.id,
    evidenceDir,
    executor: ctx.get('screwExecutor') as unknown as FakeExecutorService,
    fakePi: ctx.get('screwPi') as unknown as FakePiService,
  };
}

function intentScripts(count: number, delayMs: number): FakePiRunScript[] {
  return Array.from({ length: count }, (_, index) => ({
    role: 'worker',
    delayMs,
    toolCalls: [
      {
        name: 'record_fact',
        arguments: {
          summary: `Parallel worker ${index + 1} recorded an inference`,
          source: 'inference',
          confidence: 'inferred',
        },
      },
    ],
    summary: `parallel worker ${index + 1} done`,
  }));
}

test('default 3 workers run three Planner intents concurrently and then Planner sees them', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'Parallel intent one', priority: 3 },
              { summary: 'Parallel intent two', priority: 2 },
              { summary: 'Parallel intent three', priority: 1 },
            ],
          },
        },
      ],
      summary: 'planned three parallel intents',
    },
    ...intentScripts(3, 40),
    { role: 'planner', toolCalls: [], summary: 'nothing new after parallel batch' },
  ];
  const { ctx, taskId, evidenceDir, fakePi } = await setupParallelEngine(scripts, {
    tokens: 10_000,
    turns: 10,
    toolCalls: 10,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 10 });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'planner-no-new-intents',
      steps: 5,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(details !== undefined);
    assert.deepEqual(
      details.intents.map((intent) => intent.status),
      ['done', 'done', 'done'],
    );
    assert.equal(details.facts.length, 3);
    assert.equal(fakePi.maxConcurrentRuns, 3);
    assert.equal(fakePi.activeRuns, 0);
    assert.equal(ctx.screwStore
      .listActivity(200)
      .filter((entry) => entry.kind === 'worker.started').length, 3);
    const fakePiRequests = fakePi.requests.filter((request) => request.role === 'worker');
    assert.equal(fakePiRequests.length, 3);
    const turns = ctx.screwBudget
      .getBalances({ kind: 'task', id: taskId })
      .find((balance) => balance.unit === 'turns');
    assert.equal(turns?.used, 5);
    await assert.rejects(
      () => ctx.screwEngine.runTask(taskId, { maxWorkers: 0 }),
      /maxWorkers/,
    );
    await assert.rejects(
      () => ctx.screwEngine.runTask(taskId, { maxWorkers: 9 }),
      /maxWorkers/,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('maxWorkers 2 bounds four intents and refills freed slots until the queue drains', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'Queued intent one', priority: 4 },
              { summary: 'Queued intent two', priority: 3 },
              { summary: 'Queued intent three', priority: 2 },
              { summary: 'Queued intent four', priority: 1 },
            ],
          },
        },
      ],
    },
    ...intentScripts(4, 20),
    { role: 'planner', toolCalls: [], summary: 'queue drained' },
  ];
  const { ctx, taskId, evidenceDir, fakePi } = await setupParallelEngine(scripts, {
    tokens: 10_000,
    turns: 12,
    toolCalls: 10,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, {
      maxSteps: 10,
      maxWorkers: 2,
    });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'planner-no-new-intents',
      steps: 6,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(details !== undefined);
    assert.equal(details.intents.length, 4);
    assert.ok(details.intents.every((intent) => intent.status === 'done'));
    assert.equal(details.facts.length, 4);
    assert.equal(fakePi.maxConcurrentRuns, 2);
    assert.equal(fakePi.activeRuns, 0);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('maxWorkers 1 preserves sequential Worker execution when explicitly requested', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'Sequential intent one', priority: 2 },
              { summary: 'Sequential intent two', priority: 1 },
            ],
          },
        },
      ],
    },
    ...intentScripts(2, 15),
    { role: 'planner', toolCalls: [], summary: 'sequentially drained' },
  ];
  const { ctx, taskId, evidenceDir, fakePi } = await setupParallelEngine(scripts, {
    tokens: 10_000,
    turns: 10,
    toolCalls: 10,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, {
      maxSteps: 10,
      maxWorkers: 1,
    });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'planner-no-new-intents',
      steps: 4,
    });
    assert.equal(fakePi.maxConcurrentRuns, 1);
    assert.equal(fakePi.activeRuns, 0);
    assert.equal(ctx.screwEngagement.getTaskDetails(taskId)?.facts.length, 2);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('parallel run keeps one wrap-up turn and runs three workers through two slots with turns=5', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'Budgeted parallel one', priority: 3 },
              { summary: 'Budgeted parallel two', priority: 2 },
              { summary: 'Budgeted parallel three', priority: 1 },
            ],
          },
        },
      ],
    },
    ...intentScripts(3, 5),
    { role: 'planner', toolCalls: [], summary: 'wrap-up planner without a checkpoint call' },
  ];
  const { ctx, taskId, evidenceDir, fakePi } = await setupParallelEngine(scripts, {
    tokens: 10_000,
    turns: 5,
    toolCalls: 10,
  });
  try {
    const first = await ctx.screwEngine.runTask(taskId, {
      maxSteps: 10,
      maxWorkers: 2,
    });
    assert.deepEqual(first, {
      taskId,
      status: 'paused',
      reason: 'wrapup-complete',
      steps: 5,
    });
    const firstDetails = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(firstDetails !== undefined);
    assert.deepEqual(
      firstDetails.intents.map((intent) => intent.status),
      ['done', 'done', 'done'],
    );
    assert.equal(firstDetails.facts.length, 3);
    assert.equal(firstDetails.wrapup?.phase, 'wrapup_done');
    assert.equal(fakePi.maxConcurrentRuns, 2);
    const turns = ctx.screwBudget
      .getBalances({ kind: 'task', id: taskId })
      .find((balance) => balance.unit === 'turns');
    assert.equal(turns?.used, 5);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('tool budget exhaustion stops new launches, drains the sibling Worker, and wraps up once', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'First budget race worker', priority: 2 },
              { summary: 'Second budget race worker', priority: 1 },
            ],
          },
        },
      ],
    },
    {
      role: 'worker',
      delayMs: 40,
      toolCalls: [
        { name: 'http_probe', arguments: { url: 'http://example.test/' } },
        {
          name: 'record_fact',
          arguments: {
            summary: 'First Worker recorded an inference during wrap-up',
            source: 'inference',
            confidence: 'inferred',
          },
        },
      ],
      summary: 'first worker hit exhausted budget later',
    },
    {
      role: 'worker',
      delayMs: 10,
      toolCalls: [
        { name: 'http_probe', arguments: { url: 'http://example.test/' } },
        { name: 'http_probe', arguments: { url: 'http://example.test/' } },
        { name: 'http_probe', arguments: { url: 'http://example.test/' } },
        {
          name: 'record_fact',
          arguments: {
            summary: 'Second Worker observed the lab response before exhaustion',
            source: 'tool_output',
            confidence: 'observed',
            evidenceRefs: ['{{lastEvidenceId}}'],
          },
        },
      ],
      summary: 'second worker exhausted the budget early',
    },
    { role: 'planner', toolCalls: [], summary: 'single wrap-up after drain' },
  ];
  const { ctx, taskId, evidenceDir, fakePi, executor } = await setupParallelEngine(
    scripts,
    { tokens: 10_000, turns: 10, toolCalls: 2 },
  );
  try {
    const result = await ctx.screwEngine.runTask(taskId, {
      maxSteps: 10,
      maxWorkers: 3,
    });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'wrapup-complete',
      steps: 4,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(details !== undefined);
    assert.deepEqual(
      details.intents.map((intent) => intent.status),
      ['exhausted', 'exhausted'],
    );
    assert.equal(details.facts.length, 2);
    assert.equal(details.wrapup?.phase, 'wrapup_done');
    assert.equal(executor.calls.length, 2);
    assert.equal(fakePi.maxConcurrentRuns, 2);
    assert.equal(fakePi.activeRuns, 0);
    assert.equal(
      ctx.screwStore
        .listActivity(300)
        .filter((entry) => entry.kind === 'wrapup.started').length,
      1,
    );
    assert.equal(
      ctx.screwStore
        .listActivity(300)
        .filter((entry) => entry.kind === 'worker.started').length,
      2,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('aborting a parallel run cancels and awaits every active Worker before returning', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'Abortable intent one', priority: 3 },
              { summary: 'Abortable intent two', priority: 2 },
              { summary: 'Abortable intent three', priority: 1 },
            ],
          },
        },
      ],
    },
    ...intentScripts(3, 80),
  ];
  const { ctx, taskId, evidenceDir, fakePi } = await setupParallelEngine(scripts, {
    tokens: 10_000,
    turns: 10,
    toolCalls: 10,
  });
  try {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30);
    const result = await ctx.screwEngine.runTask(taskId, {
      maxSteps: 10,
      maxWorkers: 3,
      signal: abort.signal,
    });
    clearTimeout(timer);
    assert.deepEqual(result, {
      taskId,
      status: 'active',
      reason: 'aborted',
      steps: 4,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(details !== undefined);
    assert.deepEqual(
      details.intents.map((intent) => intent.status),
      ['cancelled', 'cancelled', 'cancelled'],
    );
    assert.equal(fakePi.maxConcurrentRuns, 3);
    assert.equal(fakePi.activeRuns, 0);
    assert.ok(
      !ctx.screwStore
        .listActivity(300)
        .some((entry) => entry.kind === 'wrapup.started'),
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});
