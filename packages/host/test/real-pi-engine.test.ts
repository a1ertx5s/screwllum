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
import { FakeExecutorPlugin, type FakeExecutorService } from '@screwllum/testkit';
import { startScriptedOpenAiServer } from './support/scripted-openai.js';

test('real Pi SDK drives Engine Planner/Worker/ToolGateway/Evidence end to end with a scripted model', async () => {
  const mock = await startScriptedOpenAiServer();
  const work = mkdtempSync(join(tmpdir(), 'screwllum-real-pi-'));
  const agentDir = join(work, 'pi');
  const evidenceDir = join(work, 'evidence');
  const ctx = new Context();
  try {
    const models = {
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
    };
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(join(agentDir, 'models.json'), JSON.stringify(models));

    await ctx.plugin(StorePlugin, { path: ':memory:' });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(PolicyPlugin);
    await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
    await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
    await ctx.plugin(ToolsPlugin);
    await ctx.plugin(FakeExecutorPlugin, {
      result: { ok: true, data: { status: 200, body: 'real-pi-lab' } },
    });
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
      name: 'Real Pi engine lab',
      authorizationRef: 'AUTH-REAL-PI',
      allow: [{ kind: 'domain', value: 'example.test' }],
      ports: [80],
      allowedRisks: ['passive'],
      autoApproveRisks: ['passive'],
      allowedCapabilities: ['http_probe'],
      budget: { tokens: 10_000, turns: 10, toolCalls: 10 },
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      title: 'Real Pi loop',
      goals: [{ text: 'Observe the HTTP home page' }],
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
    assert.deepEqual(details.facts[0]?.evidenceRefs, [ctx.screwEvidence.listEvidence(task.id)[0]?.id]);
    assert.equal(ctx.screwEvidence.listEvidence(task.id).length, 1);
    const executor = ctx.get('screwExecutor') as unknown as FakeExecutorService;
    assert.equal(executor.calls.length, 1);
    assert.equal(executor.calls[0]?.params.url, 'http://example.test/');
    assert.ok(mock.requests.length >= 6, 'planner + worker sessions include model/tool turns');
  } finally {
    await ctx.fiber.dispose();
    await mock.close();
    rmSync(work, { recursive: true, force: true });
  }
});
