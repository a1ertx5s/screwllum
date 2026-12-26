import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  BudgetPlugin,
  EngagementPlugin,
  EvidencePlugin,
  FindingPlugin,
  PolicyPlugin,
  StorePlugin,
  buildTaskReport,
  formatTaskReportMarkdown,
} from '../src/index.js';

test('finding candidates require Evidence and explicit verification, and verification can achieve a goal', async () => {
  const evidenceDir = mkdtempSync(join(tmpdir(), 'screwllum-finding-'));
  const ctx = new Context();
  try {
    await ctx.plugin(StorePlugin, { path: ':memory:' });
    await ctx.plugin(BudgetPlugin);
    await ctx.plugin(EngagementPlugin);
    await ctx.plugin(FindingPlugin);
    await ctx.plugin(PolicyPlugin);
    await ctx.plugin(EvidencePlugin, { dir: evidenceDir });
    const engagement = ctx.screwEngagement.createEngagement({
      name: 'Finding lab',
      authorizationRef: 'AUTH-M3',
      allow: [{ kind: 'domain', value: 'example.test' }],
      ports: [443],
      allowedRisks: ['passive'],
      autoApproveRisks: ['passive'],
      allowedCapabilities: ['http_probe'],
      budget: { tokens: 10_000, turns: 10, toolCalls: 10 },
    });
    const task = ctx.screwEngagement.createTask({
      engagementId: engagement.id,
      title: 'Finding report task',
      goals: [{ text: 'Confirm the observed exposure', vulnClass: 'web' }],
    }).task;
    ctx.screwEngagement.transitionTask(task.id, 'start');
    const goal = ctx.screwEngagement.getTaskDetails(task.id)?.goals[0];
    assert.ok(goal !== undefined);

    const firstEvidence = ctx.screwEvidence.store({
      taskId: task.id,
      content: 'first observed response',
      mediaType: 'text/plain',
      metadata: { lab: 'm3' },
    });
    const secondEvidence = ctx.screwEvidence.store({
      taskId: task.id,
      content: 'independent reproduction response',
      mediaType: 'text/plain',
      metadata: { lab: 'm3-repro' },
    });

    assert.throws(
      () =>
        ctx.screwFindings.createFinding({
          taskId: task.id,
          title: 'No-evidence claim',
          summary: 'Should be rejected',
          severity: 'high',
          evidenceRefs: ['ev_does_not_exist'],
        }),
      /not available/,
    );

    const rejectedCandidate = ctx.screwFindings.createFinding({
      taskId: task.id,
      title: 'Possible reflection',
      summary: 'Observed a possible reflection in one response.',
      severity: 'low',
      evidenceRefs: [firstEvidence.id],
      goalId: goal.id,
      createdBy: 'worker',
    });
    assert.equal(rejectedCandidate.status, 'candidate');
    assert.equal(rejectedCandidate.revision, 1);
    const rejected = ctx.screwFindings.verifyFinding(rejectedCandidate.id, {
      verdict: 'rejected',
      note: 'Could not reproduce on a second request.',
      verifiedBy: 'operator-test',
    });
    assert.equal(rejected.status, 'rejected');
    assert.equal(rejected.revision, 2);
    assert.equal(
      ctx.screwEngagement.getTaskDetails(task.id)?.goals.find((entry) => entry.id === goal.id)?.status,
      'open',
    );
    assert.throws(
      () =>
        ctx.screwFindings.verifyFinding(rejectedCandidate.id, {
          verdict: 'verified',
          note: 'late approval must not rewrite a rejected finding',
        }),
      /already rejected/,
    );

    const verifiedCandidate = ctx.screwFindings.createFinding({
      taskId: task.id,
      title: 'Confirmed exposure',
      summary: 'Reproduced with an independent request.',
      severity: 'high',
      vulnClass: 'web',
      evidenceRefs: [firstEvidence.id],
      goalId: goal.id,
    });
    const verified = ctx.screwFindings.verifyFinding(verifiedCandidate.id, {
      verdict: 'verified',
      note: 'Reproduced with a new response.',
      evidenceRefs: [secondEvidence.id],
      verifiedBy: 'operator-test',
    });
    assert.equal(verified.status, 'verified');
    assert.equal(verified.revision, 2);
    assert.deepEqual(verified.evidenceRefs, [firstEvidence.id, secondEvidence.id]);
    const details = ctx.screwFindings.getFindingDetails(verified.id);
    assert.equal(details?.verifications.length, 1);
    assert.equal(details?.verifications[0]?.verdict, 'verified');
    assert.equal(details?.verifications[0]?.verifiedBy, 'operator-test');
    assert.equal(
      ctx.screwEngagement.getTaskDetails(task.id)?.goals.find((entry) => entry.id === goal.id)?.status,
      'achieved',
    );

    const report = buildTaskReport(ctx, task.id);
    assert.equal(report.summary.findings, 2);
    assert.equal(report.summary.verified, 1);
    assert.equal(report.summary.rejected, 1);
    assert.equal(report.findings.length, 2);
    assert.equal(report.findings.find((entry) => entry.id === verified.id)?.verifications.length, 1);
    assert.deepEqual(
      report.findings.find((entry) => entry.id === verified.id)?.evidence.map((entry) => entry.id),
      [firstEvidence.id, secondEvidence.id],
    );
    const markdown = formatTaskReportMarkdown(report);
    assert.match(markdown, /## Verified \(1\)/);
    assert.match(markdown, /## Rejected \(1\)/);
    assert.match(markdown, /Confirmed exposure/);
    assert.match(markdown, /Reproduced with a new response/);
    assert.match(markdown, new RegExp(secondEvidence.sha256));
    assert.match(markdown, /\[x\] Confirm the observed exposure/);
    const verifiedOnly = buildTaskReport(ctx, task.id, { verifiedOnly: true });
    assert.equal(verifiedOnly.findings.length, 1);
    assert.equal(verifiedOnly.findings[0]?.status, 'verified');
    const kinds = ctx.screwStore.listActivity(100).map((entry) => entry.kind);
    assert.ok(kinds.includes('finding.created'));
    assert.ok(kinds.includes('finding.verified'));
    assert.ok(kinds.includes('finding.rejected'));
    assert.ok(kinds.includes('goal.achieved'));
  } finally {
    await ctx.fiber.dispose();
    rmSync(evidenceDir, { recursive: true, force: true });
  }
});
