import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import type { Context } from '@deepseek-ai/cordis';
import {
  RISK_LEVELS,
  inferActionTarget,
  type BudgetScope,
  type BudgetAmounts,
  type EngagementInput,
  type EngagementRecord,
  type PolicyActionInput,
  type RiskLevel,
  type ScopeUpdateInput,
  type TaskAction,
  type ApprovalStatus,
} from '@screwllum/core';
import type { CreateTaskInput, TaskDetails } from '@screwllum/host';
import {
  allStrings,
  booleanFlag,
  optionalInteger,
  optionalString,
  parseCliArgs,
  requiredString,
  type ParsedCliArgs,
} from './args.js';

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function readYamlObject(path: string): Record<string, unknown> {
  const text = readFileSync(path, 'utf8');
  const parsed: unknown = path.endsWith('.json') ? JSON.parse(text) : parseYaml(text);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`File ${path} must contain an object`);
  }
  return parsed as Record<string, unknown>;
}

function formatEngagement(record: EngagementRecord | undefined): string {
  if (record === undefined) return '(not found)';
  const lines = [
    `Engagement ${record.id}`,
    `  name: ${record.name}`,
    `  authorization: ${record.authorizationRef}`,
    `  status: ${record.status}; scopeVersion: ${record.scopeVersion}`,
    `  allow: ${record.allow.map((rule) => `${rule.kind}:${rule.value}`).join(', ') || '(none)'}`,
    `  deny: ${record.deny.map((rule) => `${rule.kind}:${rule.value}`).join(', ') || '(none)'}`,
    `  ports: ${record.ports === null ? '(unrestricted)' : record.ports.join(',')}`,
    `  allowedRisks: ${record.allowedRisks.join(', ')}; autoApproveRisks: ${record.autoApproveRisks.join(', ') || '(none)'}`,
    `  allowedCapabilities: ${record.allowedCapabilities.join(', ') || '(any)'}`,
    `  budget: ${JSON.stringify(record.budget)}`,
  ];
  return lines.join('\n');
}

function formatTaskDetails(details: TaskDetails): string {
  const lines = [
    `Task ${details.task.id}`,
    `  engagement: ${details.task.engagementId}`,
    `  title: ${details.task.title}`,
    `  status: ${details.task.status}; revision: ${details.task.revision}`,
    `  goals: ${details.goals.length}`,
  ];
  for (const goal of details.goals) {
    lines.push(`    - ${goal.id} [${goal.status}] ${goal.text}`);
  }
  lines.push(`  intents: ${details.intents.length}`);
  for (const intent of details.intents) {
    lines.push(`    - ${intent.id} [${intent.status}] ${intent.summary}`);
  }
  lines.push(`  facts: ${details.facts.length}`);
  for (const fact of details.facts.slice(-10)) {
    lines.push(`    - ${fact.id} [${fact.source}/${fact.confidence}] ${fact.summary}`);
  }
  if (details.wrapup !== null) {
    const reason = details.wrapup.reason === null ? '' : ` reason=${details.wrapup.reason}`;
    lines.push(`  wrapup: ${details.wrapup.phase}${reason}`);
  }
  if (details.lastCheckpoint !== null) {
    lines.push(
      `  last checkpoint [${details.lastCheckpoint.origin}] ${details.lastCheckpoint.createdAt}`,
    );
    lines.push(`    summary: ${details.lastCheckpoint.summary}`);
    for (const step of details.lastCheckpoint.nextSteps) {
      lines.push(`    next: ${step}`);
    }
    for (const question of details.lastCheckpoint.openQuestions) {
      lines.push(`    open question: ${question}`);
    }
  }
  return lines.join('\n');
}

function ensureSubcommand(parsed: ParsedCliArgs, allowed: string[], usage: string): string {
  const subcommand = parsed.positionals[0];
  if (subcommand === undefined || !allowed.includes(subcommand)) {
    throw new Error(`Usage: ${usage}`);
  }
  return subcommand;
}

function runEngagement(ctx: Context, argv: string[]): number {
  const parsed = parseCliArgs(argv);
  const subcommand = ensureSubcommand(
    parsed,
    ['create', 'list', 'show', 'scope-update'],
    'screwllum engagement create --file <file> | list | show <id> | scope-update <id> --file <file> [--json]',
  );
  const json = booleanFlag(parsed.flags, 'json');

  if (subcommand === 'create') {
    const raw = readYamlObject(requiredString(parsed.flags, 'file'));
    const record = ctx.screwEngagement.createEngagement(raw as unknown as EngagementInput);
    if (json) printJson(record);
    else process.stdout.write(`${formatEngagement(record)}\n`);
    return 0;
  }
  if (subcommand === 'list') {
    const records = ctx.screwEngagement.listEngagements();
    if (json) {
      printJson(records);
    } else if (records.length === 0) {
      process.stdout.write('No engagements.\n');
    } else {
      for (const record of records) {
        process.stdout.write(
          `${record.id}  ${record.status}  v${record.scopeVersion}  ${record.name}\n`,
        );
      }
    }
    return 0;
  }
  if (subcommand === 'show') {
    const id = parsed.positionals[1];
    if (id === undefined) throw new Error('Usage: screwllum engagement show <id> [--json]');
    const record = ctx.screwEngagement.getEngagement(id);
    if (record === undefined) throw new Error(`Engagement not found: ${id}`);
    if (json) printJson(record);
    else process.stdout.write(`${formatEngagement(record)}\n`);
    return 0;
  }

  const id = parsed.positionals[1];
  if (id === undefined) {
    throw new Error('Usage: screwllum engagement scope-update <id> --file <file> [--json]');
  }
  const raw = readYamlObject(requiredString(parsed.flags, 'file'));
  const record = ctx.screwEngagement.updateEngagementScope(
    id,
    raw as unknown as ScopeUpdateInput,
  );
  if (json) printJson(record);
  else process.stdout.write(`${formatEngagement(record)}\n`);
  return 0;
}

function parseTaskInput(raw: Record<string, unknown>, engagementId: string): CreateTaskInput {
  return {
    engagementId,
    title: raw.title as string,
    description: raw.description as string | undefined,
    goals: raw.goals as CreateTaskInput['goals'],
  };
}

async function runTask(ctx: Context, argv: string[]): Promise<number> {
  const parsed = parseCliArgs(argv);
  const subcommand = ensureSubcommand(
    parsed,
    ['create', 'list', 'show', 'start', 'pause', 'resume', 'close', 'cancel', 'run'],
    'screwllum task create --engagement <id> --file <file> | list | show <id> | start|pause|resume|close|cancel|run <id> [--json]',
  );
  const json = booleanFlag(parsed.flags, 'json');

  if (subcommand === 'create') {
    const engagementId = requiredString(parsed.flags, 'engagement');
    const raw = readYamlObject(requiredString(parsed.flags, 'file'));
    const details = ctx.screwEngagement.createTask(parseTaskInput(raw, engagementId));
    if (json) printJson(details);
    else process.stdout.write(`${formatTaskDetails(details)}\n`);
    return 0;
  }
  if (subcommand === 'list') {
    const engagementId = optionalString(parsed.flags, 'engagement');
    const tasks = ctx.screwEngagement.listTasks(engagementId);
    if (json) {
      printJson(tasks);
    } else if (tasks.length === 0) {
      process.stdout.write('No tasks.\n');
    } else {
      for (const task of tasks) {
        process.stdout.write(
          `${task.id}  ${task.status}  rev=${task.revision}  ${task.title}\n`,
        );
      }
    }
    return 0;
  }
  if (subcommand === 'show') {
    const id = parsed.positionals[1];
    if (id === undefined) throw new Error('Usage: screwllum task show <id> [--json]');
    const details = ctx.screwEngagement.getTaskDetails(id);
    if (details === undefined) throw new Error(`Task not found: ${id}`);
    if (json) printJson(details);
    else process.stdout.write(`${formatTaskDetails(details)}\n`);
    return 0;
  }
  if (subcommand === 'run') {
    const id = parsed.positionals[1];
    if (id === undefined) {
      throw new Error('Usage: screwllum task run <id> [--max-steps <n>] [--workers <n>] [--json]');
    }
    const maxSteps = optionalInteger(parsed.flags, 'max-steps');
    const workers = optionalInteger(parsed.flags, 'workers');
    const result = await ctx.screwEngine.runTask(id, {
      ...(maxSteps === undefined ? {} : { maxSteps }),
      ...(workers === undefined ? {} : { maxWorkers: workers }),
    });
    if (json) {
      printJson(result);
    } else {
      process.stdout.write(
        `Engine run finished: task=${result.taskId} status=${result.status} reason=${result.reason} steps=${result.steps}\n`,
      );
    }
    return 0;
  }

  const id = parsed.positionals[1];
  if (id === undefined) throw new Error(`Usage: screwllum task ${subcommand} <id> [--json]`);
  let updated;
  if (subcommand === 'start' || subcommand === 'pause' || subcommand === 'resume') {
    updated = ctx.screwEngagement.transitionTask(id, subcommand as TaskAction);
  } else if (subcommand === 'cancel') {
    updated = ctx.screwEngagement.transitionTask(id, 'cancel');
  } else {
    const result = requiredString(parsed.flags, 'result');
    if (result !== 'completed' && result !== 'failed' && result !== 'cancelled') {
      throw new Error('Option --result must be completed, failed, or cancelled');
    }
    updated = ctx.screwEngagement.closeTask(id, result);
  }
  if (json) printJson(updated);
  else {
    const details = ctx.screwEngagement.getTaskDetails(updated.id);
    process.stdout.write(`${details === undefined ? '' : formatTaskDetails(details)}\n`);
  }
  return 0;
}

function runApprovals(ctx: Context, argv: string[]): number {
  const parsed = parseCliArgs(argv);
  const subcommand = ensureSubcommand(
    parsed,
    ['list', 'show', 'approve', 'deny'],
    'screwllum approvals list [--task <id>] [--status <status>] | show|approve|deny <approval-id> [--note <text>] [--json]',
  );
  const json = booleanFlag(parsed.flags, 'json');
  if (subcommand === 'list') {
    const taskId = optionalString(parsed.flags, 'task');
    const status = optionalString(parsed.flags, 'status');
    const approvals = ctx.screwApprovals.list(
      taskId,
      status as ApprovalStatus | undefined,
    );
    if (json) {
      printJson(approvals);
    } else if (approvals.length === 0) {
      process.stdout.write('No approvals.\n');
    } else {
      for (const approval of approvals) {
        process.stdout.write(
          `${approval.id}  ${approval.status}  ${approval.capability}  ${approval.summary}\n`,
        );
      }
    }
    return 0;
  }
  const id = parsed.positionals[1];
  if (id === undefined) {
    throw new Error(
      `Usage: screwllum approvals ${subcommand} <approval-id> [--note <text>] [--json]`,
    );
  }
  if (subcommand === 'show') {
    const record = ctx.screwApprovals.get(id);
    if (record === undefined) throw new Error(`Approval not found: ${id}`);
    if (json) printJson(record);
    else process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
    return 0;
  }
  const note = optionalString(parsed.flags, 'note');
  const updated =
    subcommand === 'approve'
      ? ctx.screwApprovals.approve(id, 'operator', note)
      : ctx.screwApprovals.deny(id, 'operator', note);
  if (json) printJson(updated);
  else process.stdout.write(`Approval ${updated.id} ${updated.status}.\n`);
  return 0;
}

function runPolicy(ctx: Context, argv: string[]): number {
  const parsed = parseCliArgs(argv);
  ensureSubcommand(
    parsed,
    ['check'],
    'screwllum policy check --engagement <id> --capability <name> --risk <level> --target <host-or-ip> [--port <n>] [--json]',
  );
  const json = booleanFlag(parsed.flags, 'json');
  const engagementId = requiredString(parsed.flags, 'engagement');
  const capability = requiredString(parsed.flags, 'capability');
  const riskText = requiredString(parsed.flags, 'risk');
  if (!(RISK_LEVELS as readonly string[]).includes(riskText)) {
    throw new Error(`Unknown risk level "${riskText}" (expected passive, active, or intrusive)`);
  }
  const port = optionalInteger(parsed.flags, 'port');
  const targets = allStrings(parsed.flags, 'target').map((value) =>
    inferActionTarget(value, port),
  );
  const action: PolicyActionInput = {
    engagementId,
    capability,
    risk: riskText as RiskLevel,
    targets,
  };
  const decision = ctx.screwPolicy.checkAction(action);
  if (json) {
    printJson(decision);
  } else {
    process.stdout.write(`Decision: ${decision.outcome}\n`);
    process.stdout.write(`engagement: ${decision.engagementId}; scopeVersion: ${decision.scopeVersion}\n`);
    for (const reason of decision.reasons) {
      process.stdout.write(
        `  - ${reason.code}: ${reason.message}${reason.target === undefined ? '' : ` [${reason.target}]`}\n`,
      );
    }
  }
  return 0;
}

function runBudget(ctx: Context, argv: string[]): number {
  const parsed = parseCliArgs(argv);
  const subcommand = ensureSubcommand(
    parsed,
    ['show', 'top-up'],
    'screwllum budget show <taskId> [--json] | budget top-up <taskId> --turns N [--tool-calls N] [--tokens N] [--wall-clock-ms N] [--json]',
  );
  const id = parsed.positionals[1];
  if (id === undefined) {
    throw new Error(
      subcommand === 'top-up'
        ? 'Usage: screwllum budget top-up <taskId> --turns N [--tool-calls N] [--tokens N] [--wall-clock-ms N] [--json]'
        : 'Usage: screwllum budget show <taskId> [--json]',
    );
  }
  if (ctx.screwEngagement.getTask(id) === undefined) throw new Error(`Task not found: ${id}`);
  const scope: BudgetScope = { kind: 'task', id };
  const json = booleanFlag(parsed.flags, 'json');
  let balances;
  if (subcommand === 'top-up') {
    const amounts: BudgetAmounts = {};
    const turns = optionalInteger(parsed.flags, 'turns');
    const toolCalls = optionalInteger(parsed.flags, 'tool-calls');
    const tokens = optionalInteger(parsed.flags, 'tokens');
    const wallClockMs = optionalInteger(parsed.flags, 'wall-clock-ms');
    if (turns !== undefined) amounts.turns = turns;
    if (toolCalls !== undefined) amounts.toolCalls = toolCalls;
    if (tokens !== undefined) amounts.tokens = tokens;
    if (wallClockMs !== undefined) amounts.wallClockMs = wallClockMs;
    if (Object.keys(amounts).length === 0) {
      throw new Error(
        'budget top-up requires at least one of --turns, --tool-calls, --tokens, --wall-clock-ms',
      );
    }
    balances = ctx.screwBudget.topUp(scope, amounts);
    if (json) {
      printJson({ taskId: id, added: amounts, balances });
      return 0;
    }
    process.stdout.write(`Task ${id} budget topped up.\n`);
  } else {
    balances = ctx.screwBudget.getBalances(scope);
  }
  if (json) {
    printJson(balances);
  } else if (balances.length === 0) {
    process.stdout.write(`Task ${id} has no budget accounts.\n`);
  } else {
    process.stdout.write('unit          limit     used   reserved   available\n');
    for (const balance of balances) {
      process.stdout.write(
        `${balance.unit.padEnd(12)} ${String(balance.limit).padStart(7)} ${String(balance.used).padStart(8)} ${String(balance.reserved).padStart(10)} ${String(balance.available).padStart(11)}\n`,
      );
    }
  }
  return 0;
}

export async function runM1Command(
  ctx: Context,
  command: string,
  argv: string[],
): Promise<number> {
  switch (command) {
    case 'engagement':
      return runEngagement(ctx, argv);
    case 'task':
      return runTask(ctx, argv);
    case 'policy':
      return runPolicy(ctx, argv);
    case 'budget':
      return runBudget(ctx, argv);
    case 'approvals':
      return runApprovals(ctx, argv);
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}
