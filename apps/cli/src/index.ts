#!/usr/bin/env node
import { getOverview } from '@screwllum/host';
import { createCliHost } from './runtime.js';
import { runTui } from './tui.js';
import { runM1Command } from './commands.js';
import { runM3Command } from './m3.js';
import { runChatCommand } from './chat.js';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const VERSION = '0.0.0-m3';

const HELP = `Screwllum — authorized security testing agent (M3)

Usage:
  screwllum chat [--continue] [--resume <session-id>] [--json]
                 [--max-total-turns N] [--max-total-tool-calls N] [--max-topups N]
  screwllum doctor [--json]
  screwllum engagement create --file <engagement.yaml> [--json]
  screwllum engagement list [--json]
  screwllum engagement show <id> [--json]
  screwllum engagement scope-update <id> --file <scope.yaml> [--json]
  screwllum task create --engagement <id> --file <task.yaml> [--json]
  screwllum task list [--engagement <id>] [--json]
  screwllum task show <id> [--json]
  screwllum task start|pause|resume|cancel <id> [--json]
  screwllum task close <id> --result completed|failed|cancelled [--json]
  screwllum task run <id> [--max-steps <n>] [--workers <n>] [--json]
  screwllum policy check --engagement <id> --capability <name> --risk <level>
                         --target <host-or-ip> [--port <n>] [--json]
  screwllum budget show <taskId> [--json]
  screwllum budget top-up <taskId> --turns N [--tool-calls N] [--tokens N] [--wall-clock-ms N] [--json]
  screwllum approvals list [--task <id>] [--status <status>] [--json]
  screwllum approvals show|approve|deny <approval-id> [--note <text>] [--json]
  screwllum finding list [--task <id>] [--status candidate|verified|rejected] [--json]
  screwllum finding show <finding-id> [--json]
  screwllum finding create --task <id> --title <t> --summary <s> --severity info|low|medium|high|critical
                         --evidence <ev1,ev2> [--facts <fact1,fact2>] [--goal <goalId>]
                         [--vuln-class <class>] [--json]
  screwllum finding verify <finding-id> --note <text> [--evidence <ev1,ev2>] [--by <name>] [--json]
  screwllum finding reject <finding-id> --note <text> [--by <name>] [--json]
  screwllum report <taskId> [--format markdown|json] [--verified-only] [--output <file>] [--json]
  screwllum tui
  screwllum --help | --version

M3 adds evidence-bound finding verification and Markdown/JSON reports on top
of the built-in read-only http_probe executor and Pi native tool gateway.
`;

function printError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`screwllum: ${message}\n`);
}

async function runDoctor(json: boolean): Promise<number> {
  const ctx = await createCliHost({ storePath: ':memory:' });
  try {
    const overview = await getOverview(ctx);
    if (json) {
      process.stdout.write(`${JSON.stringify(overview, null, 2)}\n`);
    } else {
      process.stdout.write(`Screwllum ${VERSION} doctor\n`);
      process.stdout.write(
        `store=${overview.services.screwStore ? 'ok' : 'missing'} ` +
          `budget=${overview.services.screwBudget ? 'ok' : 'missing'} ` +
          `engagement=${overview.services.screwEngagement ? 'ok' : 'missing'} ` +
          `policy=${overview.services.screwPolicy ? 'ok' : 'missing'} ` +
          `evidence=${overview.services.screwEvidence ? 'ok' : 'missing'} ` +
          `findings=${overview.services.screwFindings ? 'ok' : 'missing'} ` +
          `approvals=${overview.services.screwApprovals ? 'ok' : 'missing'} ` +
          `tools=${overview.services.screwTools ? 'ok' : 'missing'} ` +
          `pi=${overview.services.screwPi ? 'ok' : 'missing'} ` +
          `engine=${overview.services.screwEngine ? 'ok' : 'missing'}\n`,
      );
      process.stdout.write(
        `pi-runtime=${overview.runtime.available ? 'ok' : 'unavailable'} ` +
          `version=${overview.runtime.version ?? 'unknown'}\n`,
      );
      if (overview.runtime.detail !== undefined) {
        process.stdout.write(`detail: ${overview.runtime.detail}\n`);
      }
    }
    return overview.ok ? 0 : 1;
  } finally {
    await ctx.fiber.dispose();
  }
}

async function runTuiCommand(): Promise<number> {
  const dataDir = process.env.SCREWLLUM_HOME ?? join(homedir(), '.screwllum');
  const ctx = await createCliHost({
    storePath: join(dataDir, 'screwllum.db'),
    agentDir: join(dataDir, 'pi'),
    ...(process.env.SCREWLLUM_MODEL === undefined ? {} : { model: process.env.SCREWLLUM_MODEL }),
  });
  try {
    await runTui({ ctx, version: VERSION });
    return 0;
  } finally {
    await ctx.fiber.dispose();
  }
}

async function runStatefulCommand(
  command: string,
  argv: string[],
  useM3 = false,
): Promise<number> {
  const dataDir = process.env.SCREWLLUM_HOME ?? join(homedir(), '.screwllum');
  const ctx = await createCliHost({
    storePath: join(dataDir, 'screwllum.db'),
    agentDir: join(dataDir, 'pi'),
    ...(process.env.SCREWLLUM_MODEL === undefined ? {} : { model: process.env.SCREWLLUM_MODEL }),
  });
  try {
    return useM3
      ? await runM3Command(ctx, command, argv)
      : await runM1Command(ctx, command, argv);
  } finally {
    await ctx.fiber.dispose();
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const command = argv[0] ?? 'help';
  const rest = argv.slice(1);
  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  if (command === 'doctor') {
    return runDoctor(rest.includes('--json'));
  }
  if (command === 'chat') {
    return runChatCommand(rest);
  }
  if (command === 'tui') {
    return runTuiCommand();
  }
  if (
    command === 'engagement' ||
    command === 'task' ||
    command === 'policy' ||
    command === 'budget' ||
    command === 'approvals' ||
    command === 'finding' ||
    command === 'report'
  ) {
    if (command === 'finding' || command === 'report') {
      return runStatefulCommand(command, rest, true);
    }
    return runStatefulCommand(command, rest);
  }
  process.stderr.write(`screwllum: unknown command "${command}"\n\n${HELP}`);
  return 1;
}

try {
  const code = await main();
  if (code !== 0) process.exitCode = code;
} catch (error) {
  printError(error);
  process.exitCode = 1;
}
