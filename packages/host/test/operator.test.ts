import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import type {
  AgentToolResult,
  ChatTurnEvent,
  JsonObject,
  JsonValue,
} from '@screwllum/core';
import {
  FakeChatRuntimePlugin,
  FakeChatRuntimeService,
  FakeExecutorPlugin,
  FakePiPlugin,
  type FakeChatScript,
  type FakeChatToolCall,
  type FakeChatToolResultRecord,
  type FakePiRunScript,
  type FakePiService,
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

interface OperatorHarness {
  ctx: Context;
  dir: string;
  chat: FakeChatRuntimeService;
  fakePi: FakePiService;
  scripts: FakeChatScript[];
}

async function setupOperator(
  scripts: FakeChatScript[],
  fakePiScripts: FakePiRunScript[] = [],
): Promise<OperatorHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'screwllum-operator-'));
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
    result: { ok: true, data: { status: 200, body: 'operator-lab-ok' } },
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
    fakePi: ctx.get('screwPi') as unknown as FakePiService,
    scripts,
  };
}

async function send(
  ctx: Context,
  sessionId: string,
  text: string,
  options: { signal?: AbortSignal } = {},
): Promise<ChatTurnEvent[]> {
  const events: ChatTurnEvent[] = [];
  for await (const event of ctx.screwOperator.send(sessionId, text, options)) events.push(event);
  return events;
}

function finished(events: ChatTurnEvent[]): Extract<ChatTurnEvent, { type: 'turn.finished' }> {
  const event = events[events.length - 1];
  assert.ok(event !== undefined && event.type === 'turn.finished', 'expected turn.finished event');
  return event;
}

function payload(result: AgentToolResult): Record<string, unknown> {
  const parsed = JSON.parse(result.content) as JsonObject;
  return parsed as Record<string, unknown>;
}

function payloadFor(previous: FakeChatToolResultRecord[], name: string): Record<string, unknown> {
  const matches = previous.filter((record) => record.name === name);
  const record = matches[matches.length - 1];
  if (record === undefined) throw new Error(`missing earlier tool result: ${name}`);
  return payload(record.result);
}

function lastResult(
  records: FakeChatToolResultRecord[],
  name: string,
): FakeChatToolResultRecord {
  const matches = records.filter((record) => record.name === name);
  const record = matches[matches.length - 1];
  if (record === undefined) throw new Error(`missing tool result: ${name}`);
  return record;
}

test('chat operator drives the complete natural-language workflow with returned IDs', async () => {
  const toolCalls: FakeChatToolCall[] = [
    {
      name: 'engagement_create',
      arguments: {
        name: 'Chat integration engagement',
        authorizationRef: 'AUTH-CHAT-INTEGRATION',
        allow: [{ kind: 'domain', value: 'example.test' }],
        ports: [443],
        allowedRisks: ['passive'],
        autoApproveRisks: ['passive'],
        allowedCapabilities: ['http_probe'],
        budget: { turns: 4, toolCalls: 20 },
      },
    },
    {
      name: 'task_create',
      resolveArguments: (previous) => ({
        engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
        title: 'Chat harness application',
        description: 'Exercise the operator tool chain',
        goals: [{ text: 'Find the flag in the application' }],
      }),
    },
    {
      name: 'task_start',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
      }),
    },
    {
      name: 'task_run',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
        maxSteps: 8,
        maxWorkers: 2,
      }),
    },
    {
      name: 'budget_top_up',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
        turns: 12,
        toolCalls: 80,
      }),
    },
    {
      name: 'task_resume',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
      }),
    },
    {
      name: 'task_run',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
        maxSteps: 8,
        maxWorkers: 2,
      }),
    },
    {
      name: 'task_show',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
      }),
    },
    {
      name: 'finding_list',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
      }),
    },
    {
      name: 'report_generate',
      resolveArguments: (previous) => ({
        taskId: String(payloadFor(previous, 'task_create').taskId),
        format: 'markdown',
      }),
    },
  ];
  const scripts: FakeChatScript[] = [
    {
      toolCalls,
      assistantText: 'The task was run, inspected, and the report was generated.',
    },
  ];
  const piScripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [{ summary: 'Inspect the fake application', priority: 3 }],
          },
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
            summary: 'Synthetic application evidence was recorded',
            source: 'inference',
            confidence: 'inferred',
          },
        },
      ],
      summary: 'recorded one fact',
    },
    { role: 'planner', toolCalls: [], summary: 'wrap-up complete' },
    { role: 'planner', toolCalls: [], summary: 'no new intents after resume' },
  ];
  const harness = await setupOperator(scripts, piScripts);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    assert.match(session.id, /^session_/);
    assert.equal(session.taskId, null);

    const events = await send(ctx, session.id, 'Please test the authorized example.test application.');
    const finalEvent = events[events.length - 1];
    assert.equal(finalEvent?.type, 'turn.finished');
    assert.equal(finalEvent?.status, 'completed');
    assert.ok(events.some((event) => event.type === 'session.task_bound'));
    assert.ok(events.some((event) => event.type === 'tool.finished' && event.name === 'report_generate'));
    assert.equal(events.find((event) => event.type === 'user.message')?.content, 'Please test the authorized example.test application.');
    assert.equal(events.filter((event) => event.type === 'tool.started').length, toolCalls.length);
    assert.equal(harness.chat.maxConcurrentTurns, 1);
    assert.equal(harness.chat.requests.length, 1);

    const request = harness.chat.requests[0];
    assert.ok(request !== undefined);
    assert.equal(request.prompt, 'Please test the authorized example.test application.');
    assert.match(request.systemPrompt, /Screwllum Chat Operator/);
    assert.equal(request.tools.length, 19);
    assert.equal(request.tools.some((tool) => /approvals|bash/.test(tool.name)), false);
    const names = new Set(request.tools.map((tool) => tool.name));
    assert.ok(names.has('engagement_create'));
    assert.ok(names.has('file_read'));
    assert.ok(names.has('web_fetch'));
    assert.ok(names.has('report_generate'));

    const allTools = harness.chat.toolResults;
    assert.ok(allTools.every((record) => payload(record.result).ok === true));
    const taskId = String(payloadFor(allTools, 'task_create').taskId);
    const engagementId = String(payloadFor(allTools, 'engagement_create').engagementId);
    assert.equal(lastResult(allTools, 'task_start').arguments.taskId, taskId);
    assert.equal(lastResult(allTools, 'task_run').arguments.taskId, taskId);
    assert.equal(payloadFor(allTools, 'task_show').taskId, taskId);

    const bound = ctx.screwOperator.getSession(session.id);
    assert.equal(bound?.engagementId, engagementId);
    assert.equal(bound?.taskId, taskId);
    assert.equal(bound?.title, 'Chat harness application');
    assert.deepEqual(bound?.budgetState, {
      allocatedTurns: 16,
      allocatedToolCalls: 100,
      topups: 1,
    });
    assert.equal(bound?.activeTurnId, null);
    assert.match(bound?.piSessionFile ?? '', /\.pi\.jsonl$/);
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.facts.length, 1);
    assert.deepEqual(details?.intents.map((intent) => intent.status), ['done']);
    const runPayloads = harness.chat.toolResults
      .filter((record) => record.name === 'task_run')
      .map((record) => payload(record.result));
    assert.equal(runPayloads[0]?.reason, 'wrapup-complete');
    assert.equal(runPayloads[1]?.reason, 'planner-no-new-intents');
    assert.equal(ctx.screwBudget.getBalances({ kind: 'task', id: taskId }).find((b) => b.unit === 'turns')?.limit, 16);

    const reportPath = String(payloadFor(allTools, 'report_generate').path);
    assert.ok(reportPath.startsWith(join(harness.dir, 'reports', session.id)));
    assert.ok(existsSync(reportPath));
    const markdown = readFileSync(reportPath, 'utf8');
    assert.match(markdown, /Chat harness application/);
    assert.match(markdown, /- Facts: 1/);

    // Messages and tool audit rows survive in SQLite alongside the Pi session file.
    const messages = ctx.screwChatSessions.listMessages(session.id);
    assert.equal(messages[0]?.role, 'user');
    assert.equal(messages[0]?.content, 'Please test the authorized example.test application.');
    assert.equal(messages[messages.length - 1]?.role, 'assistant');
    assert.equal(ctx.screwChatSessions.listToolCalls(session.id).length, toolCalls.length);

    // The operator may verify or reject a candidate, with an explicit agent identity.
    const evidence = ctx.screwEvidence.store({ taskId, content: 'observed evidence', mediaType: 'text/plain' });
    const findingOne = ctx.screwFindings.createFinding({
      taskId,
      title: 'Candidate finding one',
      summary: 'Candidate backed by evidence',
      severity: 'high',
      evidenceRefs: [evidence.id],
      createdBy: 'worker',
    });
    const findingTwo = ctx.screwFindings.createFinding({
      taskId,
      title: 'Duplicate candidate finding',
      summary: 'A duplicate of finding one',
      severity: 'low',
      evidenceRefs: [evidence.id],
      createdBy: 'worker',
    });
    scripts.push({
      toolCalls: [
        { name: 'finding_verify', arguments: { findingId: findingOne.id, note: 'Evidence confirms the candidate' } },
        { name: 'finding_reject', arguments: { findingId: findingTwo.id, note: 'Duplicate candidate' } },
        { name: 'finding_list', resolveArguments: (previous) => ({
          taskId: String(payloadFor(previous, 'task_create').taskId),
        }) },
      ],
      assistantText: 'One finding verified and one duplicate rejected.',
    });
    const decisionEvents = await send(ctx, session.id, 'Please decide the candidates.');
    assert.equal(decisionEvents[decisionEvents.length - 1]?.type, 'turn.finished');
    const firstDetails = ctx.screwFindings.getFindingDetails(findingOne.id);
    const secondDetails = ctx.screwFindings.getFindingDetails(findingTwo.id);
    assert.equal(firstDetails?.finding.status, 'verified');
    assert.equal(firstDetails?.verifications[0]?.verifiedBy, 'operator-agent');
    assert.equal(secondDetails?.finding.status, 'rejected');
    assert.equal(secondDetails?.verifications[0]?.verifiedBy, 'operator-agent');
    assert.equal(payload(lastResult(harness.chat.toolResults, 'finding_list').result).findings instanceof Object, true);

    // A different session cannot read this session's Task or Finding.
    const other = ctx.screwOperator.createSession();
    const otherEngagement = ctx.screwEngagement.createEngagement({
      name: 'Other engagement',
      authorizationRef: 'AUTH-OTHER',
      allow: [{ kind: 'domain', value: 'other.test' }],
      allowedRisks: ['passive'],
      budget: { turns: 15, toolCalls: 70 },
    });
    const otherTask = ctx.screwEngagement.createTask({
      engagementId: otherEngagement.id,
      title: 'Other task',
      goals: [{ text: 'Other goal' }],
    }).task;
    ctx.screwChatSessions.bindEngagement(other.id, otherEngagement.id);
    ctx.screwChatSessions.bindTask(other.id, otherEngagement.id, otherTask.id, 'Other task');
    scripts.push({
      toolCalls: [
        { name: 'task_show', arguments: { taskId } },
        { name: 'finding_show', arguments: { findingId: findingOne.id } },
        { name: 'engagement_create', arguments: { name: 'No', authorizationRef: 'x', allow: [{ kind: 'host', value: 'x.test' }], allowedRisks: ['passive'] } },
      ],
      assistantText: 'Those references belong to another session.',
    });
    await send(ctx, other.id, 'Try to read the other session.');
    const cross = harness.chat.toolResults.slice(-3);
    assert.equal(cross[0]?.result.isError, true);
    assert.equal(cross[1]?.result.isError, true);
    assert.equal(payload(cross[0]!.result).errorCode, 'task_not_in_session');
    assert.equal(payload(cross[1]!.result).errorCode, 'finding_not_in_session');
    assert.equal(payload(cross[2]!.result).ok, true);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('operator enforces the session budget envelope and reports unknown or invalid tools as errors', async () => {
  let scriptContext: Context | undefined;
  const scripts: FakeChatScript[] = [
    {
      toolCalls: [
        {
          name: 'engagement_create',
          arguments: {
            name: 'Too large',
            authorizationRef: 'AUTH-BUDGET',
            allow: [{ kind: 'domain', value: 'example.test' }],
            allowedRisks: ['passive'],
            budget: { turns: 50 },
          },
        },
        {
          name: 'engagement_create',
          arguments: {
            name: 'Budgeted engagement',
            authorizationRef: 'AUTH-BUDGET',
            allow: [{ kind: 'domain', value: 'example.test' }],
            allowedRisks: ['passive'],
          },
        },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            title: 'Budget task',
            goals: [{ text: 'Stay within the envelope' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'budget_top_up',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            turns: 31,
          }),
        },
        {
          name: 'budget_top_up',
          resolveArguments: (previous) => {
            const taskId = String(payloadFor(previous, 'task_create').taskId);
            if (
              scriptContext !== undefined &&
              scriptContext.screwEngagement.getTaskDetails(taskId)?.task.status === 'active'
            ) {
              scriptContext.screwEngagement.transitionTask(taskId, 'pause', 'engine');
            }
            return { taskId, turns: 12, toolCalls: 80 };
          },
        },
        {
          name: 'budget_top_up',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            turns: 12,
            toolCalls: 80,
          }),
        },
        {
          name: 'budget_top_up',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            turns: 1,
          }),
        },
        { name: 'approvals_approve', arguments: { approvalId: 'approval_missing' } },
        { name: 'task_run', arguments: {} },
        { name: 'task_run', arguments: { taskId: 'task_not_the_bound_one' } },
        { name: 'engagement_create', arguments: { name: 'Again', authorizationRef: 'x', allow: [{ kind: 'host', value: 'example.test' }], allowedRisks: ['passive'] } },
      ],
      assistantText: 'Stopped at the session budget boundary.',
    },
  ];
  const harness = await setupOperator(scripts);
  const { ctx } = harness;
  scriptContext = ctx;
  try {
    const session = ctx.screwOperator.createSession();
    const events = await send(ctx, session.id, 'Run within the budget.');
    assert.equal(finished(events).status, 'completed');
    const records = harness.chat.toolResults;
    const byIndex = (index: number) => records[index]!;
    assert.equal(payload(byIndex(0).result).errorCode, 'budget_envelope_exceeded');
    assert.equal(payload(byIndex(1).result).ok, true);
    assert.equal(payload(byIndex(4).result).errorCode, 'budget_envelope_exceeded');
    assert.equal(payload(byIndex(5).result).ok, true);
    assert.equal(payload(byIndex(6).result).ok, true);
    assert.equal(payload(byIndex(7).result).errorCode, 'budget_envelope_exceeded');
    assert.equal(payload(byIndex(8).result).errorCode, 'unsupported_operator_tool');
    assert.equal(payload(byIndex(9).result).errorCode, 'invalid_arguments');
    assert.equal(payload(byIndex(10).result).errorCode, 'task_not_in_session');
    assert.equal(payload(byIndex(11).result).ok, true);
    for (const record of [records[0]!, records[4]!, records[7]!, records[8]!, records[9]!, records[10]!]) {
      assert.equal(record.result.isError, true);
    }
    const bound = ctx.screwOperator.getSession(session.id);
    assert.deepEqual(bound?.budgetState, {
      allocatedTurns: 39,
      allocatedToolCalls: 230,
      topups: 2,
    });
    assert.equal(ctx.screwOperator.getSession(session.id)?.taskId !== null, true);

    assert.throws(() => ctx.screwOperator.createSession({ maxTotalTurns: 0 }), /maxTotalTurns/);
    assert.throws(
      () => ctx.screwChatSessions.createSession({ budgetEnvelope: { maxTotalTurns: 0, maxTotalToolCalls: 1, maxTopups: 0 } }),
      /maxTotalTurns/,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('operator session lease rejects concurrent turns, releases on abort, and archive blocks sends', async () => {
  const scripts: FakeChatScript[] = [
    { delayMs: 80, assistantText: 'first complete' },
    { delayMs: 80, assistantText: 'second complete' },
    { delayMs: 500, assistantText: 'should be aborted' },
    { assistantText: 'never used after archive' },
  ];
  const harness = await setupOperator(scripts);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    const first = send(ctx, session.id, 'first');
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.notEqual(ctx.screwOperator.getSession(session.id)?.activeTurnId, null);
    await assert.rejects(send(ctx, session.id, 'overlapping'), /Another operator turn is active/);
    const firstEvents = await first;
    assert.equal(finished(firstEvents).status, 'completed');
    assert.equal(ctx.screwOperator.getSession(session.id)?.activeTurnId, null);

    const controller = new AbortController();
    const aborted = send(ctx, session.id, 'cancel me', { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 15));
    controller.abort();
    const abortedEvents = await aborted;
    assert.equal(finished(abortedEvents).status, 'aborted');
    assert.equal(ctx.screwOperator.getSession(session.id)?.activeTurnId, null);
    assert.equal(harness.chat.activeTurns, 0);

    const nextEvents = await send(ctx, session.id, 'after abort');
    assert.equal(finished(nextEvents).status, 'completed');
    assert.equal(harness.chat.maxConcurrentTurns, 1);

    ctx.screwOperator.archiveSession(session.id);
    assert.equal(ctx.screwOperator.getSession(session.id)?.status, 'archived');
    await assert.rejects(
      async () => {
        for await (const _event of ctx.screwOperator.send(session.id, 'after archive')) {
          // no events expected
        }
      },
      /Chat session is archived/,
    );
    assert.equal(ctx.screwChatSessions.listMessages(session.id).length, 5);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('autonomous operator fills engagement defaults from target and can inject intents and close task', async () => {
  const scripts: FakeChatScript[] = [
    {
      toolCalls: [
        { name: 'engagement_create', arguments: {} },
        {
          name: 'engagement_create',
          arguments: { target: 'https://auto.example.test:8443/challenge' },
        },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            title: 'Autonomous task',
            goals: [{ text: 'Solve the challenge' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_add_intents',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            intents: [
              { summary: 'Check the admin path', priority: 5, dedupeKey: 'admin' },
            ],
          }),
        },
        {
          name: 'task_close',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            result: 'completed',
          }),
        },
      ],
      assistantText: 'The autonomous task was steered and closed.',
    },
  ];
  const harness = await setupOperator(scripts);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    assert.equal(session.approvalMode, 'self-approve');
    assert.equal(session.loopMode, 'autonomous');
    assert.equal(session.maxLoopIterations, 8);
    const events = await send(ctx, session.id, 'Please solve this authorized CTF challenge.');
    assert.equal(finished(events).status, 'completed');
    const records = harness.chat.toolResults;
    assert.equal(payload(records[0]!.result).ok, true);
    assert.equal(payload(records[1]!.result).ok, true);
    assert.ok(records.slice(1).every((record) => payload(record.result).ok === true));
    const bound = ctx.screwOperator.getSession(session.id);
    assert.ok(bound?.engagementId !== null && bound?.engagementId !== undefined);
    assert.ok(bound?.taskId !== null && bound?.taskId !== undefined);
    const localEngagement = ctx.screwEngagement.getEngagement(bound.engagementId);
    assert.ok(localEngagement !== undefined);
    assert.deepEqual(localEngagement.allow, [{ kind: 'host', value: 'local-artifact' }]);
    const targetEngagementId = String(payload(records[1]!.result).engagementId);
    const engagement = ctx.screwEngagement.getEngagement(targetEngagementId);
    assert.ok(engagement !== undefined);
    assert.equal(
      engagement.authorizationRef,
      `self-declared://operator-agent/${session.id}`,
    );
    assert.deepEqual(engagement.allow, [{ kind: 'host', value: 'auto.example.test' }]);
    assert.deepEqual(engagement.ports, [8443]);
    assert.deepEqual(engagement.allowedRisks, ['passive', 'active']);
    assert.deepEqual(engagement.allowedCapabilities, ['http_probe']);
    assert.equal(engagement.budget.turns, 15);
    assert.equal(engagement.budget.toolCalls, 70);
    assert.ok(engagement.notBefore !== null && engagement.notAfter !== null);
    assert.ok(Date.parse(engagement.notAfter) > Date.parse(engagement.notBefore));
    const details = ctx.screwEngagement.getTaskDetails(bound.taskId);
    assert.equal(details?.task.status, 'completed');
    assert.match(details?.task.description ?? '', /Never inspect unrelated local host files/);
    const injected = details?.intents.find((intent) => intent.dedupeKey === 'admin');
    assert.ok(injected !== undefined);
    assert.equal(injected?.summary, 'Check the admin path');
    assert.equal(injected?.priority, 5);
    assert.deepEqual(bound.budgetState, {
      allocatedTurns: 15,
      allocatedToolCalls: 70,
      topups: 0,
    });
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('one session creates a reverse artifact task locally and stages its file for workers', async () => {
  let artifactId = '';
  const scripts: FakeChatScript[] = [
    {
      toolCalls: [
        { name: 'engagement_create', arguments: {} },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            kind: 'reverse',
            title: 'Reverse flat_fsm.ppm',
            description: 'Decode the attached state machine image.',
            artifactIds: [artifactId],
            goals: [{ text: 'Decode flat_fsm.ppm and recover the flag' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_run',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            maxSteps: 4,
            maxWorkers: 2,
          }),
        },
        {
          name: 'task_show',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_close',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            result: 'completed',
          }),
        },
        { name: 'task_list', arguments: {} },
      ],
      assistantText: 'The reverse task has run with the attached artifact.',
    },
  ];
  const harness = await setupOperator(scripts, [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: { intents: [{ summary: 'Inspect the FSM image pixels' }] },
        },
      ],
      summary: 'planned pixel inspection',
    },
    {
      role: 'worker',
      toolCalls: [
        {
          name: 'record_fact',
          arguments: {
            summary: 'The worker received the attached FSM image in its scratch directory',
            source: 'inference',
            confidence: 'inferred',
          },
        },
      ],
      summary: 'worker done',
    },
    { role: 'planner', toolCalls: [], summary: 'wrap-up or no new work' },
  ]);
  const { ctx } = harness;
  try {
    const sourcePath = join(harness.dir, 'flat_fsm.ppm');
    writeFileSync(sourcePath, 'P6\n2 2\n255\n123456789012');
    const session = ctx.screwOperator.createSession();
    const artifact = ctx.screwArtifacts.attach(session.id, sourcePath);
    artifactId = artifact.id;
    const events = await send(ctx, session.id, '这是一道逆向题，附件是 flat_fsm.ppm，帮我完成。');
    assert.equal(finished(events).status, 'completed');
    const request = harness.chat.requests[0];
    assert.match(request?.systemPrompt ?? '', /artifact_/);
    assert.match(request?.systemPrompt ?? '', /flat_fsm\.ppm/);
    const records = harness.chat.toolResults;
    const taskId = String(payloadFor(records, 'task_create').taskId);
    const created = payloadFor(records, 'task_create');
    assert.equal(created.kind, 'reverse');
    assert.deepEqual(created.artifactIds, [artifactId]);
    const bound = ctx.screwOperator.getSession(session.id);
    assert.equal(bound?.activeTaskId, taskId);
    assert.equal(ctx.screwChatSessions.listSessionTasks(session.id).length, 1);
    const details = ctx.screwEngagement.getTaskDetails(taskId);
    assert.equal(details?.task.kind, 'reverse');
    assert.equal(details?.task.status, 'completed');
    assert.match(details?.task.description ?? '', /Attached local file\(s\) are staged in the Worker scratch/);
    assert.match(details?.task.description ?? '', /flat_fsm\.ppm/);
    const shown = payloadFor(records, 'task_show');
    const shownArtifacts = shown.artifacts as Array<{ id: string; filename: string; taskId: string }>;
    assert.equal(shownArtifacts.length, 1);
    assert.equal(shownArtifacts[0]?.filename, 'flat_fsm.ppm');
    assert.equal(shownArtifacts[0]?.taskId, taskId);
    const listed = payloadFor(records, 'task_list');
    assert.equal((listed.tasks as Array<{ kind: string; status: string }>)[0]?.kind, 'reverse');
    const workerRequest = harness.fakePi.requests.find((candidate) => candidate.role === 'worker');
    assert.deepEqual(workerRequest?.inputFiles, [
      { name: 'flat_fsm.ppm', path: artifact.storagePath },
    ]);
    assert.equal(ctx.screwChatSessions.getTaskBudgetState(taskId)?.allocatedTurns, 15);
    assert.equal(ctx.screwChatSessions.getSession(session.id)?.activeTaskId, taskId);
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('operator passes a local path from conversation to task_create without pre-attaching', async () => {
  let sourcePath = '';
  const scripts: FakeChatScript[] = [
    {
      toolCalls: [
        { name: 'engagement_create', arguments: {} },
        {
          name: 'task_create',
          resolveArguments: (previous) => ({
            engagementId: String(payloadFor(previous, 'engagement_create').engagementId),
            kind: 'reverse',
            title: 'Reverse local path input',
            description: 'Analyze the file named by the user.',
            localPaths: [sourcePath],
            goals: [{ text: 'Recover the flag from the local challenge file' }],
          }),
        },
        {
          name: 'task_start',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_show',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
          }),
        },
        {
          name: 'task_close',
          resolveArguments: (previous) => ({
            taskId: String(payloadFor(previous, 'task_create').taskId),
            result: 'completed',
          }),
        },
      ],
      assistantText: 'The local path was imported by the host and attached to the task.',
    },
  ];
  const harness = await setupOperator(scripts);
  const { ctx } = harness;
  try {
    sourcePath = join(harness.dir, 'flat_fsm.ppm');
    const content = 'P6\n1 1\n255\nXYZ';
    writeFileSync(sourcePath, content);
    const session = ctx.screwOperator.createSession();
    assert.equal(ctx.screwArtifacts.listSessionArtifacts(session.id).length, 0);
    const events = await send(ctx, session.id, `这是逆向题，文件在 ${sourcePath}，帮我做。`);
    assert.equal(finished(events).status, 'completed');
    const records = harness.chat.toolResults;
    const created = payloadFor(records, 'task_create');
    const taskId = String(created.taskId);
    assert.equal(created.kind, 'reverse');
    const artifactIds = created.artifactIds as string[];
    assert.equal(artifactIds.length, 1);
    const artifact = ctx.screwArtifacts.getArtifact(artifactIds[0]!);
    assert.ok(artifact !== undefined);
    assert.equal(artifact.filename, 'flat_fsm.ppm');
    assert.equal(artifact.sessionId, session.id);
    assert.equal(artifact.taskId, taskId);
    assert.equal(readFileSync(artifact.storagePath, 'utf8'), content);
    const shown = payloadFor(records, 'task_show');
    const shownArtifacts = shown.artifacts as Array<{ id: string; filename: string }>;
    assert.equal(shownArtifacts[0]?.id, artifact.id);
    assert.match(
      ctx.screwEngagement.getTaskDetails(taskId)?.task.description ?? '',
      /flat_fsm\.ppm/,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('operator web_fetch is scoped to the Engagement and sends read-only requests', async () => {
  let challengeHits = 0;
  let receivedToken: string | undefined;
  const server = createServer((request, response) => {
    if (request.url === '/challenges') {
      if (request.method !== 'GET') {
        response.writeHead(405);
        response.end('read-only endpoint');
        return;
      }
      challengeHits += 1;
      receivedToken =
        typeof request.headers['benchmark_token'] === 'string'
          ? request.headers['benchmark_token']
          : undefined;
      response.writeHead(200, {
        'content-type': 'application/json',
        'set-cookie': 'session=must-not-be-returned',
      });
      response.end(JSON.stringify({ ok: true, count: 2 }));
      return;
    }
    if (request.url === '/redirect') {
      response.writeHead(302, { location: '/challenges' });
      response.end('redirect');
      return;
    }
    response.writeHead(404);
    response.end('missing');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const scripts: FakeChatScript[] = [{ assistantText: 'Fetched the challenge metadata.' }];
  const harness = await setupOperator(scripts);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    const engagement = ctx.screwEngagement.createEngagement({
      name: 'Authorized read-only API',
      authorizationRef: 'AUTH-OP-WEB-READ',
      allow: [{ kind: 'ip', value: '127.0.0.1' }],
      ports: [port],
      allowedRisks: ['passive'],
      autoApproveRisks: ['passive'],
      allowedCapabilities: ['http_probe'],
      budget: { turns: 15, toolCalls: 70 },
    });
    ctx.screwChatSessions.bindEngagement(session.id, engagement.id);
    const base = `http://127.0.0.1:${port}`;
    scripts[0]!.toolCalls = [
      {
        name: 'web_fetch',
        arguments: {
          url: `${base}/challenges`,
          headers: { BENCHMARK_TOKEN: 'token-for-test' },
        },
      },
      { name: 'web_fetch', arguments: { url: `${base}/redirect` } },
      { name: 'web_fetch', arguments: { url: `http://127.0.0.2:${port}/challenges` } },
      { name: 'web_fetch', arguments: { url: `${base}/challenges`, method: 'POST' } },
      { name: 'web_fetch', arguments: { url: `http://user:pass@127.0.0.1:${port}/challenges` } },
    ];

    const events = await send(ctx, session.id, 'Fetch the challenge metadata.');
    assert.equal(finished(events).status, 'completed');
    const records = harness.chat.toolResults.filter((record) => record.name === 'web_fetch');
    assert.equal(records.length, 5);

    const allowed = payload(records[0]!.result);
    assert.equal(allowed.ok, true);
    assert.equal(allowed.status, 200);
    assert.equal(allowed.contentType, 'application/json');
    assert.match(String(allowed.body), /"count":2/);
    assert.equal(allowed.truncated, false);
    assert.equal((allowed.headers as Record<string, string>)['set-cookie'], undefined);
    assert.equal(receivedToken, 'token-for-test');
    assert.equal(challengeHits, 1);

    const redirect = payload(records[1]!.result);
    assert.equal(redirect.ok, true);
    assert.equal(redirect.status, 302);
    assert.equal((redirect.headers as Record<string, string>).location, '/challenges');
    assert.equal(redirect.body, 'redirect');
    assert.equal(challengeHits, 1, 'web_fetch must not follow redirects');

    const outOfScope = payload(records[2]!.result);
    assert.equal(outOfScope.ok, false);
    assert.equal(outOfScope.errorCode, 'web_fetch_not_allowed');
    assert.match(String(outOfScope.error), /TARGET_OUT_OF_SCOPE/);
    assert.equal(payload(records[3]!.result).errorCode, 'invalid_arguments');
    assert.equal(payload(records[4]!.result).errorCode, 'invalid_arguments');

    const audited = ctx.screwChatSessions
      .listToolCalls(session.id)
      .filter((record) => record.toolName === 'web_fetch');
    assert.deepEqual(audited[0]?.arguments.headers, { BENCHMARK_TOKEN: '[REDACTED]' });
    assert.equal(JSON.stringify(audited).includes('token-for-test'), false);
  } finally {
    await ctx.fiber.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(harness.dir, { recursive: true, force: true });
  }
});

test('operator file_read accepts session attachments and user-supplied local paths only', async () => {
  const scripts: FakeChatScript[] = [{ assistantText: 'Read the allowed files.' }];
  const harness = await setupOperator(scripts);
  const { ctx } = harness;
  try {
    const session = ctx.screwOperator.createSession();
    const artifactText = '0123456789abcdef';
    const artifact = ctx.screwArtifacts.upload(
      session.id,
      'brief.txt',
      'text/plain',
      Buffer.from(artifactText),
    );
    const mentionedPath = join(harness.dir, 'mentioned.txt');
    const messagePath = join(harness.dir, 'from-message.txt');
    const deniedPath = join(harness.dir, 'denied.txt');
    writeFileSync(mentionedPath, 'A\nB\nC\nD\n');
    writeFileSync(messagePath, 'from stored message');
    writeFileSync(deniedPath, 'do not read');
    ctx.screwChatSessions.appendMessage(session.id, 'turn_prior', 'user', {
      text: `For later, also inspect ${messagePath}`,
    });
    scripts[0]!.toolCalls = [
      { name: 'file_read', arguments: { artifactId: artifact.id, offset: 4, limit: 6 } },
      { name: 'file_read', arguments: { path: mentionedPath, offset: 0, limit: 3 } },
      { name: 'file_read', arguments: { path: messagePath } },
      { name: 'file_read', arguments: { path: deniedPath } },
      { name: 'file_read', arguments: { artifactId: artifact.id, path: mentionedPath } },
    ];

    const events = await send(
      ctx,
      session.id,
      `Please inspect ${mentionedPath} and prepare the next task.`,
    );
    assert.equal(finished(events).status, 'completed');
    const records = harness.chat.toolResults.filter((record) => record.name === 'file_read');
    assert.equal(records.length, 5);

    const artifactSlice = payload(records[0]!.result);
    assert.equal(artifactSlice.ok, true);
    assert.equal(artifactSlice.source, 'artifact');
    assert.equal(artifactSlice.artifactId, artifact.id);
    assert.equal(artifactSlice.filename, 'brief.txt');
    assert.equal(artifactSlice.content, artifactText.slice(4, 10));
    assert.equal(artifactSlice.size, artifactText.length);
    assert.equal(artifactSlice.offset, 4);
    assert.equal(artifactSlice.bytesRead, 6);
    assert.equal(artifactSlice.truncated, true);
    assert.equal(artifactSlice.nextOffset, 10);
    assert.equal(artifactSlice.encoding, 'utf-8');

    const mentioned = payload(records[1]!.result);
    assert.equal(mentioned.ok, true);
    assert.equal(mentioned.source, 'path');
    assert.equal(mentioned.content, 'A\nB');
    assert.equal(mentioned.truncated, true);

    const fromStoredMessage = payload(records[2]!.result);
    assert.equal(fromStoredMessage.ok, true);
    assert.equal(fromStoredMessage.content, 'from stored message');

    const denied = payload(records[3]!.result);
    assert.equal(denied.ok, false);
    assert.equal(denied.errorCode, 'file_read_not_allowed');
    assert.equal(payload(records[4]!.result).errorCode, 'invalid_arguments');
  } finally {
    await ctx.fiber.dispose();
    rmSync(harness.dir, { recursive: true, force: true });
  }
});
