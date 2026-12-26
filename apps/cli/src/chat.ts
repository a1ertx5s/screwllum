import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type {
  ChatBudgetEnvelope,
  ChatSessionRecord,
  ChatTurnEvent,
} from '@screwllum/core';
import { createCliHost } from './runtime.js';

export interface ChatCliOptions {
  continue: boolean;
  resume?: string;
  json: boolean;
  budgetEnvelope?: Partial<ChatBudgetEnvelope>;
}

export const CHAT_HELP = `Screwllum chat — conversational Operator Agent

Usage:
  screwllum chat [--continue] [--resume <session-id>] [--json]
                 [--max-total-turns N] [--max-total-tool-calls N] [--max-topups N]

Without arguments, a new chat session is created automatically. The Operator
Agent talks with you naturally and uses Screwllum control tools to create and
run authorized engagements and tasks. You never need to type internal IDs.

Options:
  --continue             Resume the most recent open chat session
  --resume <id>          Resume a specific open session (advanced/debug)
  --json                 Print chat events as newline-delimited JSON
  --max-total-turns N    Override session total turns envelope (default 45)
  --max-total-tool-calls N  Override total tool calls envelope (default 240)
  --max-topups N         Override maximum budget top-ups (default 2)

Local input commands: /help, /exit, /quit. Ctrl+C cancels the active turn.
`;

function parseNonNegativeInt(value: string | undefined, flag: string): number {
  if (value === undefined || !/^\d+$/.test(value)) {
    throw new Error(`${flag} requires a non-negative integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new Error(`${flag} is out of range`);
  return parsed;
}

export function parseChatArgs(argv: string[]): ChatCliOptions {
  const options: ChatCliOptions = { continue: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--continue') {
      options.continue = true;
    } else if (flag === '--json') {
      options.json = true;
    } else if (flag === '--resume') {
      const value = argv[index + 1];
      if (value === undefined || value.trim() === '' || value.startsWith('--')) {
        throw new Error('--resume requires a session id');
      }
      options.resume = value;
      index += 1;
    } else if (
      flag === '--max-total-turns' ||
      flag === '--max-total-tool-calls' ||
      flag === '--max-topups'
    ) {
      const value = parseNonNegativeInt(argv[index + 1], flag);
      if (flag === '--max-topups') {
        options.budgetEnvelope = { ...(options.budgetEnvelope ?? {}), maxTopups: value };
      } else if (value < 1) {
        throw new Error(`${flag} must be a positive integer`);
      } else if (flag === '--max-total-turns') {
        options.budgetEnvelope = { ...(options.budgetEnvelope ?? {}), maxTotalTurns: value };
      } else {
        options.budgetEnvelope = {
          ...(options.budgetEnvelope ?? {}),
          maxTotalToolCalls: value,
        };
      }
      index += 1;
    } else {
      throw new Error(`unknown chat option "${flag ?? ''}"`);
    }
  }
  if (options.continue && options.resume !== undefined) {
    throw new Error('--continue and --resume cannot be combined');
  }
  return options;
}

function resolveSession(
  ctx: Context,
  options: ChatCliOptions,
): { session: ChatSessionRecord; resumed: boolean } {
  if (options.resume !== undefined) {
    const session = ctx.screwOperator.getSession(options.resume);
    if (session === undefined) throw new Error(`Chat session not found: ${options.resume}`);
    if (session.status !== 'open') throw new Error(`Chat session is ${session.status}: ${session.id}`);
    return { session, resumed: true };
  }
  if (options.continue) {
    const session = ctx.screwOperator.resumeLatest();
    if (session !== undefined) return { session, resumed: true };
  }
  const envelope = options.budgetEnvelope;
  const session = ctx.screwOperator.createSession({
    ...(envelope?.maxTotalTurns === undefined ? {} : { maxTotalTurns: envelope.maxTotalTurns }),
    ...(envelope?.maxTotalToolCalls === undefined
      ? {}
      : { maxTotalToolCalls: envelope.maxTotalToolCalls }),
    ...(envelope?.maxTopups === undefined ? {} : { maxTopups: envelope.maxTopups }),
  });
  return { session, resumed: false };
}

function compact(value: unknown, limit = 200): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function toolOutcome(event: Extract<ChatTurnEvent, { type: 'tool.finished' }>): string {
  if (event.result.isError === true) {
    try {
      const parsed = JSON.parse(event.result.content) as { error?: string; errorCode?: string };
      return `${parsed.errorCode ?? 'error'}: ${parsed.error ?? event.result.content}`;
    } catch {
      return event.result.content;
    }
  }
  try {
    const parsed = JSON.parse(event.result.content) as Record<string, unknown>;
    const keys = Object.keys(parsed).filter((key) => key !== 'ok');
    return keys.length === 0 ? 'ok' : `ok ${compact(keys, 120)}`;
  } catch {
    return compact(event.result.content, 120);
  }
}

interface RenderState {
  assistantOpen: boolean;
  streamedText: string;
}

function renderHuman(event: ChatTurnEvent, state: RenderState): void {
  switch (event.type) {
    case 'assistant.delta': {
      if (!state.assistantOpen) {
        process.stdout.write('Operator> ');
        state.assistantOpen = true;
        state.streamedText = '';
      }
      process.stdout.write(event.text);
      state.streamedText += event.text;
      return;
    }
    case 'assistant.message': {
      if (state.assistantOpen) {
        if (event.text.startsWith(state.streamedText)) {
          process.stdout.write(`${event.text.slice(state.streamedText.length)}\n`);
        } else {
          process.stdout.write(`\nOperator> ${event.text}\n`);
        }
        state.assistantOpen = false;
        state.streamedText = '';
      } else {
        process.stdout.write(`Operator> ${event.text}\n`);
      }
      return;
    }
    case 'tool.started':
      process.stdout.write(`  [tool] ${event.name} ${compact(event.arguments, 160)}\n`);
      return;
    case 'tool.finished':
      process.stdout.write(
        `  [tool${event.result.isError === true ? ' error' : ''}] ${event.name}: ${compact(
          toolOutcome(event),
          240,
        )}\n`,
      );
      return;
    case 'session.task_bound':
      process.stdout.write(`  [session] task ${event.taskId} bound\n`);
      return;
    case 'turn.started':
    case 'user.message':
      return;
    case 'turn.finished':
      if (state.assistantOpen) {
        process.stdout.write('\n');
        state.assistantOpen = false;
        state.streamedText = '';
      }
      if (event.status === 'failed') {
        process.stdout.write(`[turn failed] ${event.error ?? 'unknown error'}\n`);
      } else if (event.status === 'aborted') {
        process.stdout.write('[turn aborted]\n');
      }
  }
}

function renderEvent(event: ChatTurnEvent, options: ChatCliOptions, state: RenderState): void {
  if (options.json) {
    process.stdout.write(`${JSON.stringify(event)}\n`);
  } else {
    renderHuman(event, state);
  }
}

function approvalNotice(
  ctx: Context,
  sessionId: string,
  options: ChatCliOptions,
  seen: Set<string>,
): void {
  const session = ctx.screwOperator.getSession(sessionId);
  if (session?.taskId === null || session?.taskId === undefined) return;
  const pending = ctx.screwApprovals.list(session.taskId, 'pending');
  for (const approval of pending) {
    if (seen.has(approval.id)) continue;
    seen.add(approval.id);
    if (options.json) {
      process.stdout.write(
        `${JSON.stringify({
          type: 'approval.pending',
          approvalId: approval.id,
          taskId: approval.taskId,
          risk: approval.risk,
          summary: approval.summary,
          command: `screwllum approvals approve ${approval.id}`,
        })}\n`,
      );
    } else {
      process.stdout.write(`\n[approval needed] ${approval.id} (${approval.risk}) ${approval.summary}\n`);
      process.stdout.write(
        `  run in another terminal: screwllum approvals approve ${approval.id} --note "reason"\n`,
      );
    }
  }
}

async function runChatRepl(
  ctx: Context,
  session: ChatSessionRecord,
  resumed: boolean,
  options: ChatCliOptions,
): Promise<void> {
  if (options.json) {
    process.stdout.write(
      `${JSON.stringify({
        type: 'session.created',
        sessionId: session.id,
        status: session.status,
        taskId: session.taskId,
        resumed,
        budgetEnvelope: session.budgetEnvelope,
      })}\n`,
    );
  } else {
    process.stdout.write(`${session.id} · Operator Pi ready${resumed ? ' (continued)' : ''}\n`);
  }

  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: interactive,
    prompt: interactive ? 'You> ' : '',
  });
  const seenApprovals = new Set<string>();
  const onSigint = (): void => {
    if (!options.json) process.stdout.write('\n[cancelling current turn…]\n');
    void ctx.screwOperator.abort(session.id).catch(() => {});
  };
  process.on('SIGINT', onSigint);
  try {
    if (interactive) rl.prompt();
    for await (const line of rl) {
      const text = line.trim();
      if (text === '') {
        if (interactive) rl.prompt();
        continue;
      }
      if (text === '/exit' || text === '/quit') break;
      if (text === '/help') {
        if (options.json) {
          process.stdout.write(`${JSON.stringify({ type: 'chat.help', text: CHAT_HELP })}\n`);
        } else {
          process.stdout.write(CHAT_HELP);
        }
        if (interactive) rl.prompt();
        continue;
      }
      const renderState: RenderState = { assistantOpen: false, streamedText: '' };
      const approvalTimer = setInterval(() => {
        approvalNotice(ctx, session.id, options, seenApprovals);
      }, 500);
      approvalTimer.unref?.();
      try {
        approvalNotice(ctx, session.id, options, seenApprovals);
        for await (const event of ctx.screwOperator.send(session.id, text)) {
          renderEvent(event, options, renderState);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (options.json) {
          process.stdout.write(`${JSON.stringify({ type: 'chat.error', error: message })}\n`);
        } else {
          process.stderr.write(`screwllum: ${message}\n`);
        }
      } finally {
        clearInterval(approvalTimer);
      }
      if (interactive) rl.prompt();
    }
  } finally {
    rl.close();
    process.off('SIGINT', onSigint);
  }
}

export async function runChatCommand(argv: string[]): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(CHAT_HELP);
    return 0;
  }
  const options = parseChatArgs(argv);
  const dataDir = process.env.SCREWLLUM_HOME ?? join(homedir(), '.screwllum');
  const ctx = await createCliHost({
    storePath: join(dataDir, 'screwllum.db'),
    agentDir: join(dataDir, 'pi'),
    ...(process.env.SCREWLLUM_MODEL === undefined ? {} : { model: process.env.SCREWLLUM_MODEL }),
  });
  try {
    const { session, resumed } = resolveSession(ctx, options);
    await runChatRepl(ctx, session, resumed, options);
    return 0;
  } finally {
    await ctx.fiber.dispose();
  }
}
