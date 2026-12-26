import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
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

async function setupBuiltinHost(options: { autoApproveActive: boolean }): Promise<{
  ctx: Context;
  evidenceDir: string;
  taskId: string;
  intentId: string;
  cwd: string;
}> {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'screwllum-builtin-evidence-'));
  const cwd = mkdtempSync(join(tmpdir(), 'screwllum-builtin-cwd-'));
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: ':memory:' });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(PolicyPlugin);
  await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
  await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
  await ctx.plugin(ToolsPlugin);
  const engagement = ctx.screwEngagement.createEngagement({
    name: 'Builtin gateway lab',
    authorizationRef: 'AUTH-BUILTIN-GATEWAY',
    allow: [{ kind: 'domain', value: 'example.test' }],
    ports: [80],
    allowedRisks: ['passive', 'active'],
    autoApproveRisks: options.autoApproveActive ? ['passive', 'active'] : ['passive'],
    allowedCapabilities: ['http_probe'],
    budget: { tokens: 10_000, turns: 10, toolCalls: 1 },
  });
  const task = ctx.screwEngagement.createTask({
    engagementId: engagement.id,
    title: 'Builtin gateway task',
    goals: [{ text: 'Exercise a builtin tool through the host gate' }],
  }).task;
  ctx.screwEngagement.transitionTask(task.id, 'start');
  const intent = ctx.screwEngagement.createIntent({
    taskId: task.id,
    summary: 'Run one builtin tool',
    initialState: 'ready',
  });
  return { ctx, evidenceDir, taskId: task.id, intentId: intent.id, cwd };
}

test('auto-approved builtin Bash reserves toolCalls and records Evidence through the gateway', async () => {
  const { ctx, evidenceDir, taskId, intentId, cwd } = await setupBuiltinHost({
    autoApproveActive: true,
  });
  try {
    const authorization = await ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'bash-1', name: 'bash', arguments: { command: 'echo hello' } },
    });
    assert.deepEqual(authorization, { allow: true });
    let toolCalls = ctx.screwBudget
      .getBalances({ kind: 'task', id: taskId })
      .find((balance) => balance.unit === 'toolCalls');
    assert.equal(toolCalls?.reserved, 1);
    assert.equal(toolCalls?.used, 0);
    const after = ctx.screwTools.recordBuiltinToolResult({
      taskId,
      intentId,
      cwd,
      call: { callId: 'bash-1', name: 'bash', arguments: { command: 'echo hello' } },
      result: { content: 'hello\n', isError: false },
    });
    assert.match(after?.appendText ?? '', /screwllum evidenceId=ev_[0-9a-f]+/);
    const evidence = ctx.screwEvidence.listEvidence(taskId);
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0]?.metadata.toolName, 'bash');
    assert.equal(evidence[0]?.metadata.capability, 'builtin:bash');
    assert.match(
      ctx.screwEvidence.readEvidence(evidence[0]!.id).toString('utf8'),
      /echo hello/,
    );
    toolCalls = ctx.screwBudget
      .getBalances({ kind: 'task', id: taskId })
      .find((balance) => balance.unit === 'toolCalls');
    assert.equal(toolCalls?.reserved, 0);
    assert.equal(toolCalls?.used, 1);
    assert.equal(ctx.screwApprovals.list(taskId).length, 0);
    assert.equal(
      ctx.screwTools.recordBuiltinToolResult({
        taskId,
        intentId,
        call: { callId: 'bash-1', name: 'bash', arguments: { command: 'echo hello' } },
        result: { content: 'hello\n' },
      }),
      undefined,
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('builtin Bash requires approval when active risk is not auto-approved and denial blocks it', async () => {
  const { ctx, evidenceDir, taskId, intentId, cwd } = await setupBuiltinHost({
    autoApproveActive: false,
  });
  try {
    const pending = ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'bash-approve', name: 'bash', arguments: { command: 'echo approved' } },
    });
    const approvals = ctx.screwApprovals.list(taskId, 'pending');
    assert.equal(approvals.length, 1);
    assert.equal(approvals[0]?.capability, 'builtin:bash');
    assert.equal((approvals[0]?.details as { toolName?: string }).toolName, 'bash');
    assert.equal(
      ctx.screwApprovals.approve(approvals[0]!.id, 'test-operator').status,
      'approved',
    );
    assert.equal((await pending).allow, true);
    ctx.screwTools.recordBuiltinToolResult({
      taskId,
      intentId,
      cwd,
      call: { callId: 'bash-approve', name: 'bash', arguments: { command: 'echo approved' } },
      result: { content: 'approved\n' },
    });

    // The budget was 1 and is now used, so a second approved Bash call is blocked.
    const second = ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'bash-deny', name: 'bash', arguments: { command: 'echo denied' } },
    });
    const secondApproval = ctx.screwApprovals.list(taskId, 'pending')[0];
    assert.ok(secondApproval !== undefined);
    assert.equal(ctx.screwApprovals.deny(secondApproval.id, 'test-operator').status, 'denied');
    const denied = await second;
    assert.equal(denied.allow, false);
    assert.match(denied.reason ?? '', /Approval denied/);
    assert.ok(
      ctx.screwStore.listActivity(200).some((entry) => entry.kind === 'tool.approval-blocked'),
    );
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('builtin file tools are confined to the Worker cwd and unknown builtins fail closed', async () => {
  const { ctx, evidenceDir, taskId, intentId, cwd } = await setupBuiltinHost({
    autoApproveActive: true,
  });
  try {
    const inside = await ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'read-inside', name: 'read', arguments: { path: 'notes/file.txt' } },
    });
    assert.equal(inside.allow, true);
    ctx.screwTools.recordBuiltinToolResult({
      taskId,
      intentId,
      cwd,
      call: { callId: 'read-inside', name: 'read', arguments: { path: 'notes/file.txt' } },
      result: { content: 'contents' },
    });

    const outside = await ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'read-outside', name: 'read', arguments: { path: '/etc/passwd' } },
    });
    assert.equal(outside.allow, false);
    assert.match(outside.reason ?? '', /escapes the Worker workspace/);

    symlinkSync(tmpdir(), join(cwd, 'escape'));
    const symlinkEscape = await ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'read-symlink-escape', name: 'read', arguments: { path: 'escape/anything' } },
    });
    assert.equal(symlinkEscape.allow, false);
    assert.match(symlinkEscape.reason ?? '', /resolves outside the Worker workspace/);

    const noCwd = await ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      call: { callId: 'read-no-cwd', name: 'read', arguments: { path: '.' } },
    });
    assert.equal(noCwd.allow, false);
    assert.match(noCwd.reason ?? '', /require the Worker workspace cwd/);

    const unknown = await ctx.screwTools.authorizeBuiltinTool({
      taskId,
      intentId,
      cwd,
      call: { callId: 'unknown', name: 'future_pi_tool', arguments: {} },
    });
    assert.equal(unknown.allow, false);
    assert.match(unknown.reason ?? '', /No gateway policy adapter/);
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
});
