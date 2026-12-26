import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { PiPlugin, defaultWorkerEntryPath } from '@screwllum/plugin-pi';
import {
  ApprovalPlugin,
  BudgetPlugin,
  EngagementPlugin,
  EnginePlugin,
  EvidencePlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
} from '../src/index.js';
import { startScriptedOpenAiServer } from './support/scripted-openai.js';

test('real Pi worker executes a builtin Bash tool through the host gateway and records evidence-backed Fact', async () => {
  const mock = await startScriptedOpenAiServer('bash');
  const work = mkdtempSync(join(tmpdir(), 'screwllum-real-pi-builtin-'));
  const agentDir = join(work, 'pi');
  const evidenceDir = join(work, 'evidence');
  const ctx = new Context();
  try {
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, 'models.json'),
      JSON.stringify({
        providers: {
          mock: {
            baseUrl: `${mock.url}/v1`,
            api: 'openai-completions',
            apiKey: 'screwllum-test-key',
            models: [
              {
                id: 'mock-model',
                name: 'Mock Model',
                reasoning: false,
                input: ['text'],
                contextWindow: 32_000,
                maxTokens: 1_024,
              },
            ],
          },
        },
      }),
    );
    await ctx.plugin(StorePlugin, { path: ':memory:' });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(PolicyPlugin);
    await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
    await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
    await ctx.plugin(ToolsPlugin);
    await ctx.plugin(PiPlugin, {
      agentDir,
      defaultModel: 'mock/mock-model',
      startupTimeoutMs: 10_000,
      cancelGraceMs: 2_000,
      workerEntryPath: defaultWorkerEntryPath(),
      thinkingLevel: 'off',
    });
    await ctx.plugin(EnginePlugin);

    const engagement = ctx.screwEngagement.createEngagement({
      name: 'Real Pi builtin gateway lab',
      authorizationRef: 'AUTH-REAL-PI-BUILTIN',
      allow: [{ kind: 'domain', value: 'example.test' }],
      ports: [80],
      allowedRisks: ['passive', 'active'],
      autoApproveRisks: ['passive', 'active'],
      allowedCapabilities: ['http_probe'],
      budget: { tokens: 10_000, turns: 10, toolCalls: 5 },
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      title: 'Real Pi builtin loop',
      goals: [{ text: 'Run one harmless bash command and record a fact' }],
    }).task;
    ctx.screwEngagement.transitionTask(task.id, 'start');

    const result = await ctx.screwEngine.runTask(task.id, { maxSteps: 8 });
    assert.deepEqual(result, {
      taskId: task.id,
      status: 'paused',
      reason: 'planner-no-new-intents',
      steps: 3,
    });

    const details = ctx.screwEngagement.getTaskDetails(task.id);
    assert.ok(details !== undefined);
    assert.equal(details.intents.length, 1);
    assert.equal(details.intents[0]?.status, 'done');
    assert.equal(details.facts.length, 1);
    const evidence = ctx.screwEvidence.listEvidence(task.id);
    assert.equal(evidence.length, 1);
    assert.equal(evidence[0]?.metadata.toolName, 'bash');
    assert.deepEqual(details.facts[0]?.evidenceRefs, [evidence[0]?.id]);
    assert.equal(details.facts[0]?.source, 'tool_output');
    assert.equal(details.facts[0]?.confidence, 'observed');
    const payload = JSON.parse(ctx.screwEvidence.readEvidence(evidence[0]!.id).toString('utf8')) as {
      toolName: string;
      input: { command: string };
      result: string;
      isError: boolean;
    };
    assert.equal(payload.toolName, 'bash');
    assert.equal(payload.input.command, 'echo pi-gateway-ok');
    assert.match(payload.result, /pi-gateway-ok/);
    assert.equal(payload.isError, false);

    const workerRequest = mock.requests.find((request) =>
      (request.tools ?? []).some((tool) => tool.function?.name === 'bash'),
    );
    assert.ok(workerRequest, 'Worker model request must expose Pi builtin bash');
    const kinds = ctx.screwStore.listActivity(200).map((entry) => entry.kind);
    assert.ok(kinds.includes('tool.builtin-authorized'));
    assert.ok(kinds.includes('tool.executed'));
    assert.equal(ctx.screwApprovals.list(task.id).length, 0);
    const balances = new Map(
      ctx.screwBudget
        .getBalances({ kind: 'task', id: task.id })
        .map((balance) => [balance.unit, balance.used]),
    );
    assert.equal(balances.get('toolCalls'), 1);
    assert.equal(balances.get('turns'), 3);
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(work, { recursive: true, force: true });
  }
});
