import type { Context } from '@deepseek-ai/cordis';
import type {
  EngagementRecord,
  EvidenceRecord,
  FactRecord,
  FindingRecord,
  FindingStatus,
  FindingVerificationRecord,
  GoalRecord,
  TaskRecord,
} from '@screwllum/core';
import type {} from './contracts.js';

export interface ReportFinding extends FindingRecord {
  verifications: FindingVerificationRecord[];
  evidence: Array<Pick<EvidenceRecord, 'id' | 'sha256' | 'mediaType' | 'size' | 'createdAt'>>;
}

export interface TaskReport {
  schemaVersion: 1;
  generatedAt: string;
  task: TaskRecord;
  engagement: EngagementRecord | undefined;
  goals: GoalRecord[];
  summary: {
    findings: number;
    candidate: number;
    verified: number;
    rejected: number;
    facts: number;
  };
  findings: ReportFinding[];
  facts: FactRecord[];
}

export interface BuildTaskReportOptions {
  verifiedOnly?: boolean;
}

export function buildTaskReport(
  ctx: Context,
  taskId: string,
  options: BuildTaskReportOptions = {},
): TaskReport {
  const details = ctx.screwEngagement.getTaskDetails(taskId);
  if (details === undefined) throw new Error(`Task not found: ${taskId}`);
  const allFindings = ctx.screwFindings.listFindings(taskId);
  const verifications = ctx.screwFindings.listVerifications();
  const evidence = new Map(ctx.screwEvidence.listEvidence(taskId).map((entry) => [entry.id, entry]));
  const selected = options.verifiedOnly === true
    ? allFindings.filter((finding) => finding.status === 'verified')
    : allFindings;
  const findings: ReportFinding[] = selected.map((finding) => ({
    ...finding,
    verifications: verifications.filter((verification) => verification.findingId === finding.id),
    evidence: finding.evidenceRefs.flatMap((id) => {
      const entry = evidence.get(id);
      return entry === undefined
        ? []
        : [
            {
              id: entry.id,
              sha256: entry.sha256,
              mediaType: entry.mediaType,
              size: entry.size,
              createdAt: entry.createdAt,
            },
          ];
    }),
  }));
  const counts: Record<FindingStatus, number> = { candidate: 0, verified: 0, rejected: 0 };
  for (const finding of allFindings) counts[finding.status] += 1;
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    task: details.task,
    engagement: ctx.screwEngagement.getEngagement(details.task.engagementId),
    goals: details.goals,
    summary: {
      findings: selected.length,
      candidate: counts.candidate,
      verified: counts.verified,
      rejected: counts.rejected,
      facts: details.facts.length,
    },
    findings,
    facts: details.facts,
  };
}

function statusLabel(status: FindingStatus): string {
  if (status === 'verified') return 'Verified';
  if (status === 'rejected') return 'Rejected';
  return 'Unverified Candidate';
}

export function formatTaskReportMarkdown(report: TaskReport): string {
  const lines: string[] = [];
  lines.push(`# Screwllum Report: ${report.task.title}`);
  lines.push('');
  lines.push(`- Task: \`${report.task.id}\` (${report.task.status})`);
  lines.push(`- Engagement: ${report.engagement?.name ?? report.task.engagementId}`);
  if (report.engagement !== undefined) {
    lines.push(`- Authorization: ${report.engagement.authorizationRef}`);
  }
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(
    `- Findings: ${report.summary.findings} (verified ${report.summary.verified}, ` +
      `candidate ${report.summary.candidate}, rejected ${report.summary.rejected})`,
  );
  lines.push(`- Facts: ${report.summary.facts}`);
  lines.push('');

  if (report.goals.length > 0) {
    lines.push('## Goals');
    lines.push('');
    for (const goal of report.goals) {
      const mark = goal.status === 'achieved' ? 'x' : ' ';
      lines.push(`- [${mark}] ${goal.text} (${goal.status})${goal.vulnClass === null ? '' : ` — ${goal.vulnClass}`}`);
    }
    lines.push('');
  }

  if (report.findings.length === 0) {
    lines.push('## Findings');
    lines.push('');
    lines.push('No findings were recorded for this task.');
    lines.push('');
    return lines.join('\n');
  }

  for (const status of ['verified', 'candidate', 'rejected'] as const) {
    const group = report.findings.filter((finding) => finding.status === status);
    if (group.length === 0) continue;
    lines.push(`## ${statusLabel(status)} (${group.length})`);
    lines.push('');
    for (const finding of group) {
      lines.push(`### ${finding.id} — ${finding.title}`);
      lines.push('');
      lines.push(`- Severity: **${finding.severity}**`);
      if (finding.vulnClass !== null) lines.push(`- Class: ${finding.vulnClass}`);
      if (finding.goalId !== null) lines.push(`- Goal: \`${finding.goalId}\``);
      lines.push(`- Status: ${finding.status}`);
      lines.push(`- Proposed: ${finding.createdAt}`);
      lines.push('');
      lines.push(finding.summary);
      lines.push('');
      lines.push('Evidence:');
      for (const evidence of finding.evidence) {
        lines.push(
          `- \`${evidence.id}\` · ${evidence.mediaType} · ${evidence.size} bytes · sha256 \`${evidence.sha256}\``,
        );
      }
      if (finding.factRefs.length > 0) {
        lines.push(`- Facts: ${finding.factRefs.map((id) => `\`${id}\``).join(', ')}`);
      }
      for (const verification of finding.verifications) {
        lines.push('');
        lines.push(
          `Verification (${verification.verdict}, by ${verification.verifiedBy}, at ${verification.createdAt}): ${verification.note}`,
        );
      }
      lines.push('');
    }
  }
  if (report.summary.candidate > 0) {
    lines.push('> Unverified candidates are leads only and must not be treated as confirmed vulnerabilities.');
    lines.push('');
  }
  return lines.join('\n');
}
