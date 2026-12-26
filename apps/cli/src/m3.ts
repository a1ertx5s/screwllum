import { writeFileSync } from 'node:fs';
import type { Context } from '@deepseek-ai/cordis';
import {
  FINDING_STATUSES,
  type FindingRecord,
  type FindingSeverity,
  type FindingStatus,
  type FindingVerdict,
  type FindingVerificationRecord,
} from '@screwllum/core';
import { buildTaskReport, formatTaskReportMarkdown } from '@screwllum/host';
import {
  allStrings,
  booleanFlag,
  optionalString,
  parseCliArgs,
  requiredString,
} from './args.js';

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function csvAll(flags: Record<string, ReturnType<typeof parseCliArgs>['flags'][string]>, name: string): string[] {
  return allStrings(flags, name)
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter((value) => value !== '');
}

function formatFinding(finding: FindingRecord): string {
  return [
    `Finding ${finding.id}`,
    `  status: ${finding.status}  severity: ${finding.severity}  revision: ${finding.revision}`,
    `  title: ${finding.title}`,
    `  summary: ${finding.summary}`,
    `  evidenceRefs: ${finding.evidenceRefs.join(', ')}`,
    ...(finding.factRefs.length === 0 ? [] : [`  factRefs: ${finding.factRefs.join(', ')}`]),
    ...(finding.goalId === null ? [] : [`  goalId: ${finding.goalId}`]),
  ].join('\n');
}

function formatVerification(verification: FindingVerificationRecord): string {
  return (
    `  ${verification.verdict} by ${verification.verifiedBy} at ${verification.createdAt}: ` +
    `${verification.note} [${verification.evidenceRefs.join(', ')}]`
  );
}

function runFinding(ctx: Context, argv: string[]): number {
  const parsed = parseCliArgs(argv);
  const subcommand = parsed.positionals[0];
  const json = booleanFlag(parsed.flags, 'json');
  if (subcommand === 'list') {
    const taskId = optionalString(parsed.flags, 'task');
    const rawStatus = optionalString(parsed.flags, 'status');
    if (
      rawStatus !== undefined &&
      !(FINDING_STATUSES as readonly string[]).includes(rawStatus)
    ) {
      throw new Error(`Unknown finding status: ${rawStatus}`);
    }
    const findings = ctx.screwFindings.listFindings(
      taskId,
      rawStatus as FindingStatus | undefined,
    );
    if (json) {
      printJson(findings);
    } else if (findings.length === 0) {
      process.stdout.write('No findings.\n');
    } else {
      process.stdout.write('id                              status     severity  title\n');
      for (const finding of findings) {
        process.stdout.write(
          `${finding.id.padEnd(32)} ${finding.status.padEnd(10)} ${finding.severity.padEnd(9)} ${finding.title}\n`,
        );
      }
    }
    return 0;
  }
  if (subcommand === 'show') {
    const id = parsed.positionals[1];
    if (id === undefined) throw new Error('finding show requires a finding id');
    const details = ctx.screwFindings.getFindingDetails(id);
    if (details === undefined) throw new Error(`Finding not found: ${id}`);
    if (json) {
      printJson(details);
    } else {
      const lines = [formatFinding(details.finding), '  verifications:'];
      if (details.verifications.length === 0) lines.push('    (none)');
      else for (const verification of details.verifications) lines.push(formatVerification(verification));
      process.stdout.write(`${lines.join('\n')}\n`);
    }
    return 0;
  }
  if (subcommand === 'create') {
    const finding = ctx.screwFindings.createFinding({
      taskId: requiredString(parsed.flags, 'task'),
      title: requiredString(parsed.flags, 'title'),
      summary: requiredString(parsed.flags, 'summary'),
      severity: requiredString(parsed.flags, 'severity') as FindingSeverity,
      evidenceRefs: csvAll(parsed.flags, 'evidence'),
      factRefs: csvAll(parsed.flags, 'facts'),
      ...(optionalString(parsed.flags, 'goal') === undefined
        ? {}
        : { goalId: optionalString(parsed.flags, 'goal') }),
      ...(optionalString(parsed.flags, 'vuln-class') === undefined
        ? {}
        : { vulnClass: optionalString(parsed.flags, 'vuln-class') }),
      createdBy: 'operator',
    });
    if (json) printJson(finding);
    else process.stdout.write(`${formatFinding(finding)}\n`);
    return 0;
  }
  if (subcommand === 'verify' || subcommand === 'reject') {
    const id = parsed.positionals[1];
    if (id === undefined) throw new Error(`finding ${subcommand} requires a finding id`);
    const finding = ctx.screwFindings.verifyFinding(id, {
      verdict: (subcommand === 'verify' ? 'verified' : 'rejected') as FindingVerdict,
      note: requiredString(parsed.flags, 'note'),
      evidenceRefs: csvAll(parsed.flags, 'evidence'),
      ...(optionalString(parsed.flags, 'by') === undefined
        ? {}
        : { verifiedBy: optionalString(parsed.flags, 'by') }),
    });
    if (json) printJson(finding);
    else process.stdout.write(`${formatFinding(finding)}\n`);
    return 0;
  }
  throw new Error('Usage: screwllum finding list|show|create|verify|reject ...');
}

function runReport(ctx: Context, argv: string[]): number {
  const parsed = parseCliArgs(argv);
  const taskId = parsed.positionals[0];
  if (taskId === undefined) throw new Error('report requires a task id');
  const formatFlag = optionalString(parsed.flags, 'format');
  if (formatFlag !== undefined && formatFlag !== 'markdown' && formatFlag !== 'json') {
    throw new Error('Option --format must be markdown or json');
  }
  const json = booleanFlag(parsed.flags, 'json') || formatFlag === 'json';
  const report = buildTaskReport(ctx, taskId, {
    verifiedOnly: booleanFlag(parsed.flags, 'verified-only'),
  });
  const text = json ? `${JSON.stringify(report, null, 2)}\n` : formatTaskReportMarkdown(report);
  const outputPath = optionalString(parsed.flags, 'output');
  if (outputPath === undefined) {
    process.stdout.write(text);
  } else {
    writeFileSync(outputPath, text, 'utf8');
    if (json) printJson({ taskId, format: json ? 'json' : 'markdown', output: outputPath });
    else process.stdout.write(`Report written to ${outputPath}\n`);
  }
  return 0;
}

export async function runM3Command(
  ctx: Context,
  command: string,
  argv: string[],
): Promise<number> {
  if (command === 'finding') return runFinding(ctx, argv);
  if (command === 'report') return runReport(ctx, argv);
  throw new Error(`Unknown command: ${command}`);
}
