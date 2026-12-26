import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import {
  BudgetPlugin,
  EngagementPlugin,
  EvidencePlugin,
  FindingPlugin,
  PolicyPlugin,
  StorePlugin,
} from '@screwllum/host';

const cliEntry = fileURLToPath(new URL('../src/index.js', import.meta.url));

function runCli(args: string[], env: NodeJS.ProcessEnv): string {
  return execFileSync(process.execPath, [cliEntry, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('M3 CLI creates, verifies, lists and reports an evidence-bound finding', async () => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-cli-m3-'));
  const env = { SCREWLLUM_HOME: home };
  try {
    const ctx = new Context();
    await ctx.plugin(StorePlugin, { path: join(home, 'screwllum.db') });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(FindingPlugin);
    await ctx.plugin(PolicyPlugin);
    await ctx.plugin(EvidencePlugin, { dir: join(home, 'evidence') });
    const engagement = ctx.screwEngagement.createEngagement({
      name: 'CLI M3 lab',
      authorizationRef: 'AUTH-CLI-M3',
      allow: [{ kind: 'domain', value: 'example.test' }],
      ports: [443],
      allowedRisks: ['passive'],
      autoApproveRisks: ['passive'],
      allowedCapabilities: ['http_probe'],
      budget: { tokens: 10_000, turns: 10, toolCalls: 10 },
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      title: 'CLI finding report task',
      goals: [{ text: 'Verify the CLI finding flow', vulnClass: 'web' }],
    }).task;
    ctx.screwEngagement.transitionTask(task.id, 'start');
    const goal = ctx.screwEngagement.getTaskDetails(task.id)?.goals[0];
    assert.ok(goal !== undefined);
    const evidence = ctx.screwEvidence.store({
      taskId: task.id,
      content: 'CLI observed response',
      mediaType: 'text/plain',
      metadata: { lab: 'm3-cli' },
    });
    const repro = ctx.screwEvidence.store({
      taskId: task.id,
      content: 'CLI independent reproduction',
      mediaType: 'text/plain',
      metadata: { lab: 'm3-cli-repro' },
    });
    await ctx.fiber.dispose();

    const created = JSON.parse(
      runCli(
        [
          'finding',
          'create',
          '--task',
          task.id,
          '--title',
          'CLI observed exposure',
          '--summary',
          'A candidate with evidence.',
          '--severity',
          'high',
          '--evidence',
          evidence.id,
          '--goal',
          goal.id,
          '--json',
        ],
        env,
      ),
    ) as { id: string; status: string };
    assert.equal(created.status, 'candidate');

    const listed = JSON.parse(
      runCli(['finding', 'list', '--task', task.id, '--status', 'candidate', '--json'], env),
    ) as Array<{ id: string }>;
    assert.deepEqual(listed.map((entry) => entry.id), [created.id]);

    const verified = JSON.parse(
      runCli(
        [
          'finding',
          'verify',
          created.id,
          '--note',
          'Reproduced by the CLI test.',
          '--evidence',
          repro.id,
          '--by',
          'cli-test',
          '--json',
        ],
        env,
      ),
    ) as { status: string; evidenceRefs: string[] };
    assert.equal(verified.status, 'verified');
    assert.deepEqual(verified.evidenceRefs, [evidence.id, repro.id]);

    const shown = JSON.parse(
      runCli(['finding', 'show', created.id, '--json'], env),
    ) as { finding: { status: string }; verifications: Array<{ verifiedBy: string }> };
    assert.equal(shown.finding.status, 'verified');
    assert.equal(shown.verifications.length, 1);
    assert.equal(shown.verifications[0]?.verifiedBy, 'cli-test');

    const report = JSON.parse(
      runCli(['report', task.id, '--format', 'json'], env),
    ) as {
      summary: { findings: number; verified: number };
      findings: Array<{ id: string; status: string }>;
      goals: Array<{ status: string }>;
    };
    assert.equal(report.summary.findings, 1);
    assert.equal(report.summary.verified, 1);
    assert.equal(report.findings[0]?.status, 'verified');
    assert.equal(report.goals[0]?.status, 'achieved');

    const markdown = runCli(['report', task.id], env);
    assert.match(markdown, /# Screwllum Report: CLI finding report task/);
    assert.match(markdown, /### finding_.* — CLI observed exposure/);
    assert.match(markdown, /Reproduced by the CLI test\./);
    assert.match(markdown, /\[x\] Verify the CLI finding flow/);

    const output = join(home, 'report.md');
    const ack = runCli(['report', task.id, '--format', 'markdown', '--output', output], env);
    assert.match(ack, /Report written to/);
    assert.match(readFileSync(output, 'utf8'), /## Verified \(1\)/);

    const verifiedOnly = JSON.parse(
      runCli(['report', task.id, '--json', '--verified-only'], env),
    ) as { findings: Array<{ status: string }> };
    assert.equal(verifiedOnly.findings.length, 1);
    assert.equal(verifiedOnly.findings[0]?.status, 'verified');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
