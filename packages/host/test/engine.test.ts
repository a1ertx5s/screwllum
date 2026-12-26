import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import type { AgentToolCall } from '@screwllum/core';
import { FakePiPlugin } from '@screwllum/testkit';
import {
  ApprovalPlugin,
  BudgetPlugin,
  EngagementPlugin,
  EvidencePlugin,
  FindingPlugin,
  EnginePlugin,
  PolicyPlugin,
  StorePlugin,
  ToolsPlugin,
  getOverview,
} from '../src/index.js';

test('Engine is driven through the same screwPi service by a fake runtime plugin', async () => {
  const ctx = new Context();
  const evidenceDir = mkdtempSync(join(tmpdir(), 'screwllum-engine-evidence-'));
  await ctx.plugin(StorePlugin, { path: ':memory:' });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(FindingPlugin);
  await ctx.plugin(PolicyPlugin);
  await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
  await ctx.plugin(ApprovalPlugin, { ttlMs: 5_000, pollIntervalMs: 5 });
  await ctx.plugin(ToolsPlugin);
  await ctx.plugin(FakePiPlugin, {
    toolCalls: [{ name: 'lookup', arguments: { q: 'demo' } }],
    summary: 'fake worker finished',
  });
  await ctx.plugin(EnginePlugin);

  const seen: AgentToolCall[] = [];
  try {
    const result = await ctx.screwEngine.runRole({
      role: 'worker',
      prompt: 'Run the fake worker.',
      taskId: 'task-1',
      tools: [
        {
          name: 'lookup',
          description: 'Look up something.',
          parameters: { type: 'object', properties: { q: { type: 'string' } } },
        },
      ],
      toolHandler: async (call) => {
        seen.push(call);
        return { content: `found:${String(call.arguments.q)}` };
      },
    });

    assert.equal(result.status, 'completed');
    assert.equal(result.summary, 'fake worker finished');
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.name, 'lookup');
    assert.deepEqual(seen[0]?.arguments, { q: 'demo' });

    const activity = ctx.screwStore.listActivity(50);
    assert.ok(activity.some((entry) => entry.kind === 'run.requested'));
    assert.ok(activity.some((entry) => entry.kind === 'agent.activity'));
    assert.ok(activity.some((entry) => entry.kind === 'run.finished'));
    assert.ok(activity.every((entry) => entry.taskId === 'task-1'));

    const overview = await getOverview(ctx);
    assert.equal(overview.ok, true);
    assert.equal(overview.runtime.runtime, 'fake-pi');
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});

test('host does not depend on the Pi SDK package; only plugin-pi does', () => {
  const manifestPath = fileURLToPath(new URL('../../package.json', import.meta.url));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  assert.equal(manifest.dependencies?.['@earendil-works/pi-coding-agent'], undefined);
  const piPluginManifestPath = fileURLToPath(
    new URL('../../../plugin-pi/package.json', import.meta.url),
  );
  const piPluginManifest = JSON.parse(readFileSync(piPluginManifestPath, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  assert.equal(
    piPluginManifest.dependencies?.['@earendil-works/pi-coding-agent'],
    '1.11.0',
  );
});
