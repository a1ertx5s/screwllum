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
  type FakePiService,
  type FakePiRunScript,
} from '@screwllum/testkit';

async function setupEngine(
  scripts: FakePiRunScript[],
  budget: Record<string, number>,
): Promise<{
  ctx: Context;
  evidenceDir: string;
  engagementId: string;
  taskId: string;
  executor: FakeExecutorService;
}> {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'screwllum-loop-'));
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
    result: { ok: true, data: { status: 200, body: 'lab-ok' } },
  });
  await ctx.plugin(FakePiPlugin, { scripts });
  await ctx.plugin(EnginePlugin);
  const engagement = ctx.screwEngagement.createEngagement({
    name: 'Engine lab',
    authorizationRef: 'AUTH-LOOP',
    allow: [{ kind: 'domain', value: 'example.test' }],
    ports: [80, 443],
    allowedRisks: ['passive'],
    autoApproveRisks: ['passive'],
    allowedCapabilities: ['http_probe'],
    budget,
  });
  const task = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title: 'Engine loop task',
    goals: [{ text: 'Observe the HTTP surface' }],
  }).task;
  ctx.screwEngagement.transitionTask(task.id, 'start');
  return {
    ctx,
    evidenceDir,
    engagementId: engagement.id,
    taskId: task.id,
    executor: ctx.get('screwExecutor') as unknown as FakeExecutorService,
  };
}

test('runTask drives Planner -> Workers -> Planner no-work and pauses with facts/evidence', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'Probe the HTTP home page', priority: 2, dedupeKey: 'http-home' },
              { summary: 'Record a TLS note', priority: 1 },
            ],
          },
        },
      ],
      summary: 'planned two intents',
    },
    {
      role: 'worker',
      toolCalls: [
        { name: 'http_probe', arguments: { url: 'http://example.test/' } },
        {
          name: 'record_fact',
          arguments: {
            summary: 'Worker one only produced an inference note in this fake script',
            source: 'inference',
            confidence: 'inferred',
          },
        },
      ],
      summary: 'worker one done',
    },
    {
      role: 'worker',
      toolCalls: [
        {
          name: 'record_fact',
          arguments: {
            summary: 'TLS note is inferred only',
            source: 'inference',
            confidence: 'inferred',
          },
        },
      ],
      summary: 'worker two done',
    },
    { role: 'planner', summary: 'nothing new', toolCalls: [] },
  ];
  const { ctx, evidenceDir, taskId, executor } = await setupEngine(scripts, {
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
      steps: 4,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(details !== undefined);
    assert.equal(details.task.status, 'paused');
    assert.equal(details.goals.length, 1);
    assert.equal(details.intents.length, 2);
    assert.deepEqual(
      details.intents.map((intent) => intent.status),
      ['done', 'done'],
    );
    assert.equal(details.facts.length, 2);
    assert.deepEqual(
      details.facts.map((fact) => [fact.source, fact.confidence]),
      [
        ['inference', 'inferred'],
        ['inference', 'inferred'],
      ],
    );
    assert.ok(details.facts.every((fact) => fact.intentId !== null));
    assert.equal(executor.calls.length, 1);
    assert.equal(executor.calls[0]?.capability, 'http_probe');
    assert.deepEqual(executor.calls[0]?.params, { url: 'http://example.test/' });
    assert.equal(ctx.screwEvidence.listEvidence(taskId).length, 1);
    assert.equal(ctx.screwApprovals.list(taskId).length, 0);

    const balances = new Map(
      ctx.screwBudget
        .getBalances({ kind: 'task', id: taskId })
        .map((balance) => [balance.unit, balance.used]),
    );
    assert.equal(balances.get('turns'), 4);
    assert.equal(balances.get('toolCalls'), 1);
    const kinds = ctx.screwStore.listActivity(200).map((entry) => entry.kind);
    assert.ok(kinds.includes('tool.executed'));
    assert.ok(kinds.includes('fact.recorded'));
    assert.ok(kinds.includes('worker.finished'));
    assert.ok(kinds.includes('engine.waiting'));
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('runTask preflights Planner when turns cannot cover a plan plus one Worker', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'Should not start without a turn' }] },
        },
      ],
    },
  ];
  const { ctx, evidenceDir, taskId, executor } = await setupEngine(scripts, {
    tokens: 1_000,
    turns: 1,
    toolCalls: 1,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 5 });
    assert.equal(result.status, 'paused');
    assert.equal(result.reason, 'budget-insufficient-for-planner');
    assert.equal(result.steps, 0);
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.intents.length, 0);
    assert.equal(details?.facts.length, 0);
    assert.equal(executor.calls.length, 0);
    assert.equal(ctx.screwEvidence.listEvidence(taskId).length, 0);
    assert.ok(
      ctx.screwStore.listActivity(100).some((entry) => entry.kind === 'engine.waiting'),
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('Worker wraps up after toolCalls exhaustion, records an evidence-backed Fact, then Planner wrap-up pauses the task', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'Probe twice with a one-call budget' }] },
        },
      ],
    },
    {
      role: 'worker',
      toolCalls: [
        { name: 'http_probe', arguments: { url: 'http://example.test/one' } },
        { name: 'http_probe', arguments: { url: 'http://example.test/two' } },
        {
          name: 'record_fact',
          arguments: {
            summary: 'HTTP 200 observed at /one',
            source: 'tool_output',
            confidence: 'observed',
            evidenceRefs: ['{{lastEvidenceId}}'],
          },
        },
        {
          name: 'http_probe',
          arguments: { url: 'http://example.test/three' },
        },
      ],
    },
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_record_checkpoint',
          arguments: {
            summary: 'Wrap-up after one probe: HTTP 200 exists.',
            nextSteps: ['Try /two after top-up'],
            openQuestions: [],
          },
        },
      ],
    },
  ];
  const { ctx, evidenceDir, taskId, executor } = await setupEngine(scripts, {
    tokens: 10_000,
    turns: 4,
    toolCalls: 1,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 6 });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'wrapup-complete',
      steps: 3,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.ok(details !== undefined);
    assert.equal(details.intents.length, 1);
    assert.equal(details.intents[0]?.status, 'exhausted');
    assert.equal(details.facts.length, 1);
    const fact = details.facts[0];
    assert.equal(fact?.source, 'tool_output');
    assert.equal(fact?.confidence, 'observed');
    assert.equal(fact?.summary, 'HTTP 200 observed at /one');
    const evidence = ctx.screwEvidence.listEvidence(taskId);
    assert.equal(evidence.length, 1);
    assert.deepEqual(fact?.evidenceRefs, [evidence[0]?.id]);
    assert.equal(executor.calls.length, 1);

    assert.equal(details.wrapup?.phase, 'wrapup_done');
    assert.equal(details.wrapup?.reason, 'tool-budget-exhausted');
    assert.equal(details.lastCheckpoint?.origin, 'planner');
    assert.equal(details.lastCheckpoint?.summary, 'Wrap-up after one probe: HTTP 200 exists.');
    assert.deepEqual(details.lastCheckpoint?.nextSteps, ['Try /two after top-up']);
    const kinds = ctx.screwStore.listActivity(200).map((entry) => entry.kind);
    for (const kind of [
      'tool.budget-blocked',
      'worker.budget-exhausted',
      'fact.recorded',
      'wrapup.started',
      'wrapup.checkpoint-recorded',
      'wrapup.finished',
    ]) {
      assert.ok(kinds.includes(kind), `missing activity ${kind}`);
    }
    const balances = new Map(
      ctx.screwBudget
        .getBalances({ kind: 'task', id: taskId })
        .map((balance) => [balance.unit, balance.used]),
    );
    assert.equal(balances.get('turns'), 3);
    assert.equal(balances.get('toolCalls'), 1);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('Planner caps new intents by normal turns (reserving one wrap-up turn) and wrap-up uses the reserve', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [
              { summary: 'One' },
              { summary: 'Two' },
              { summary: 'Three' },
              { summary: 'Four' },
            ],
          },
        },
      ],
    },
    { role: 'worker', toolCalls: [], summary: 'worker one' },
    { role: 'worker', toolCalls: [], summary: 'worker two' },
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_record_checkpoint',
          arguments: {
            summary: 'Budget reserve wrap-up.',
            nextSteps: ['Continue with more budget'],
            openQuestions: [],
          },
        },
      ],
    },
  ];
  const { ctx, evidenceDir, taskId } = await setupEngine(scripts, {
    tokens: 10_000,
    turns: 4,
    toolCalls: 4,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 6 });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'wrapup-complete',
      steps: 4,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.intents.length, 2);
    assert.deepEqual(
      details?.intents.map((intent) => intent.status),
      ['done', 'done'],
    );
    assert.equal(details?.wrapup?.phase, 'wrapup_done');
    assert.equal(details?.wrapup?.reason, 'turns-reserve-only');
    assert.equal(details?.lastCheckpoint?.origin, 'planner');
    assert.equal(details?.lastCheckpoint?.summary, 'Budget reserve wrap-up.');
    const balances = new Map(
      ctx.screwBudget
        .getBalances({ kind: 'task', id: taskId })
        .map((balance) => [balance.unit, balance.used]),
    );
    assert.equal(balances.get('turns'), 4);
    assert.equal(balances.get('toolCalls'), 0);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('Worker cannot bypass Fact evidence rules with operator_input or third_party_intel', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'Attempt an evidence-less operator-sourced fact' }] },
        },
      ],
    },
    {
      role: 'worker',
      toolCalls: [
        {
          name: 'record_fact',
          arguments: {
            summary: 'This operator-sourced claim has no evidence',
            source: 'operator_input',
            confidence: 'observed',
          },
        },
      ],
      summary: 'worker attempted a forbidden fact source',
    },
    { role: 'planner', summary: 'nothing new', toolCalls: [] },
  ];
  const { ctx, evidenceDir, taskId } = await setupEngine(scripts, {
    tokens: 10_000,
    turns: 10,
    toolCalls: 10,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 5 });
    assert.equal(result.status, 'paused');
    assert.equal(result.reason, 'planner-no-new-intents');
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.facts.length, 0);
    assert.equal(details?.intents[0]?.status, 'done');
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('budget top-up on a paused task resets wrap-up and lets the next Planner see the checkpoint', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'First probe' }] },
        },
      ],
    },
    {
      role: 'worker',
      toolCalls: [
        { name: 'http_probe', arguments: { url: 'http://example.test/one' } },
        { name: 'http_probe', arguments: { url: 'http://example.test/two' } },
        {
          name: 'record_fact',
          arguments: {
            summary: 'First probe response observed',
            source: 'tool_output',
            confidence: 'observed',
            evidenceRefs: ['{{lastEvidenceId}}'],
          },
        },
      ],
    },
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_record_checkpoint',
          arguments: {
            summary: 'First batch checkpoint summary',
            nextSteps: ['Continue with second probe'],
            openQuestions: [],
          },
        },
      ],
    },
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'Second probe after top-up' }] },
        },
      ],
    },
    { role: 'worker', toolCalls: [], summary: 'worker done without tools' },
    { role: 'planner', summary: 'nothing new', toolCalls: [] },
  ];
  const { ctx, evidenceDir, taskId } = await setupEngine(scripts, {
    tokens: 10_000,
    turns: 4,
    toolCalls: 1,
  });
  try {
    assert.throws(
      () => ctx.screwBudget.topUp({ kind: 'task', id: taskId }, { turns: 1 }),
      /only allowed while the task is paused/,
    );
    const firstRun = await ctx.screwEngine.runTask(taskId, { maxSteps: 6 });
    assert.equal(firstRun.reason, 'wrapup-complete');
    assert.equal(firstRun.status, 'paused');
    const fakePi = ctx.get('screwPi') as unknown as FakePiService;
    const requestsAfterWrapup = fakePi.requests.length;
    assert.equal(requestsAfterWrapup, 3);

    // Resuming without a top-up must not spend another model call.
    ctx.screwEngagement.transitionTask(taskId, 'resume');
    const withoutTopUp = await ctx.screwEngine.runTask(taskId, { maxSteps: 6 });
    assert.deepEqual(withoutTopUp, {
      taskId,
      status: 'paused',
      reason: 'wrapup-complete',
      steps: 0,
    });
    assert.equal(fakePi.requests.length, requestsAfterWrapup);

    const balances = ctx.screwBudget.topUp(
      { kind: 'task', id: taskId },
      { turns: 5, toolCalls: 2 },
    );
    const afterTopUp = new Map(balances.map((balance) => [balance.unit, balance]));
    assert.equal(afterTopUp.get('turns')?.limit, 9);
    assert.equal(afterTopUp.get('turns')?.used, 3);
    assert.equal(afterTopUp.get('turns')?.available, 6);
    assert.equal(afterTopUp.get('toolCalls')?.limit, 3);
    assert.equal(afterTopUp.get('toolCalls')?.used, 1);
    assert.equal(ctx.screwEngagement.getTaskDetails(taskId)?.wrapup?.phase, 'exploring');
    assert.equal(ctx.screwEngagement.getTaskDetails(taskId)?.wrapup?.reason, null);
    assert.equal(
      ctx.screwEngagement.getTaskDetails(taskId)?.lastCheckpoint?.summary,
      'First batch checkpoint summary',
    );
    assert.ok(
      ctx.screwStore
        .listActivity(200)
        .some((entry) => entry.kind === 'budget.topped-up'),
    );

    ctx.screwEngagement.transitionTask(taskId, 'resume');
    const secondRun = await ctx.screwEngine.runTask(taskId, { maxSteps: 6 });
    assert.deepEqual(secondRun, {
      taskId,
      status: 'paused',
      reason: 'planner-no-new-intents',
      steps: 3,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.intents.length, 2);
    assert.deepEqual(
      details?.intents.map((intent) => intent.status),
      ['exhausted', 'done'],
    );
    assert.equal(details?.facts.length, 1);
    assert.ok(fakePi.requests.length > requestsAfterWrapup);
    const lastPlannerRequest = fakePi.requests[fakePi.requests.length - 1];
    assert.match(lastPlannerRequest?.prompt ?? '', /First batch checkpoint summary/);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('wrap-up saves a host_fallback checkpoint when the model returns no checkpoint', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'One completed intent' }] },
        },
      ],
    },
    { role: 'worker', toolCalls: [], summary: 'done' },
  ];
  const { ctx, evidenceDir, taskId } = await setupEngine(scripts, {
    tokens: 10_000,
    turns: 3,
    toolCalls: 1,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 6 });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'wrapup-complete',
      steps: 3,
    });
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.intents.length, 1);
    assert.equal(details?.intents[0]?.status, 'done');
    assert.equal(details?.facts.length, 0);
    assert.equal(details?.wrapup?.phase, 'wrapup_done');
    assert.equal(details?.lastCheckpoint?.origin, 'host_fallback');
    assert.match(
      details?.lastCheckpoint?.summary ?? '',
      /Budget wrap-up \(turns-reserve-only\)\. 0 facts and 1 intents were persisted\./,
    );
    assert.deepEqual(details?.lastCheckpoint?.openQuestions, [
      'No evidence-backed facts were recorded before wrap-up.',
    ]);
    const fakePi = ctx.get('screwPi') as unknown as FakePiService;
    assert.equal(fakePi.requests.length, 3);
    assert.equal(fakePi.requests[2]?.role, 'planner');
    assert.deepEqual(
      fakePi.requests[2]?.tools.map((tool) => tool.name),
      ['screw_record_checkpoint'],
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('Worker can report an evidence-bound finding candidate, but only operator verification marks it verified', async () => {
  const scripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [{ summary: 'Probe and report a candidate finding', priority: 1 }],
          },
        },
      ],
    },
    {
      role: 'worker',
      toolCalls: [
        { name: 'http_probe', arguments: { url: 'http://example.test/' } },
        {
          name: 'report_finding',
          arguments: {
            title: 'Lab exposure on the home page',
            summary: 'The home page leaked the lab-ok marker.',
            severity: 'high',
            vulnClass: 'web',
            evidenceRefs: ['{{lastEvidenceId}}'],
          },
        },
      ],
      summary: 'candidate reported',
    },
    { role: 'planner', toolCalls: [], summary: 'nothing new' },
  ];
  const { ctx, evidenceDir, taskId } = await setupEngine(scripts, {
    tokens: 10_000,
    turns: 10,
    toolCalls: 10,
  });
  try {
    const result = await ctx.screwEngine.runTask(taskId, { maxSteps: 8 });
    assert.deepEqual(result, {
      taskId,
      status: 'paused',
      reason: 'planner-no-new-intents',
      steps: 3,
    });
    const findings = ctx.screwFindings.listFindings(taskId);
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.status, 'candidate');
    assert.equal(findings[0]?.severity, 'high');
    assert.equal(findings[0]?.evidenceRefs.length, 1);
    assert.equal(ctx.screwEvidence.listEvidence(taskId).length, 1);
    assert.equal(
      findings[0]?.evidenceRefs[0],
      ctx.screwEvidence.listEvidence(taskId)[0]?.id,
    );
    assert.ok(
      ctx.screwStore
        .listActivity(200)
        .some((entry) => entry.kind === 'finding.created' && entry.actor === 'worker'),
    );
    const fakePi = ctx.get('screwPi') as unknown as FakePiService;
    assert.ok(
      fakePi.requests[1]?.tools.some((tool) => tool.name === 'report_finding'),
      'Worker model request must expose report_finding',
    );
    const verified = ctx.screwFindings.verifyFinding(findings[0]!.id, {
      verdict: 'verified',
      note: 'The operator reproduced the leak.',
      verifiedBy: 'operator-test',
    });
    assert.equal(verified.status, 'verified');
    assert.equal(ctx.screwFindings.listFindings(taskId, 'candidate').length, 0);
    assert.equal(ctx.screwFindings.listFindings(taskId, 'verified').length, 1);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});
