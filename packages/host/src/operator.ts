import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import {
  DomainValidationError,
  FINDING_STATUSES,
  TASK_KINDS,
  TASK_STATUSES,
  type AgentToolCall,
  type AgentToolHandler,
  type AgentToolResult,
  type BudgetAmounts,
  type ChatApprovalMode,
  type ChatBudgetEnvelope,
  type ChatLoopMode,
  type ChatSessionRecord,
  type ChatTurnEvent,
  type ChatTurnHandle,
  type EngagementInput,
  type EngagementRecord,
  type FindingStatus,
  type JsonObject,
  type JsonValue,
  type ScopeRule,
  type TaskKind,
} from '@screwllum/core';
import type { ChatAgentRuntime, ChatTurnRequest } from '@screwllum/core';
import { newId } from './ids.js';
import { buildTaskReport, formatTaskReportMarkdown } from './reports.js';
import { OPERATOR_TOOL_SPECS } from './operator-tools.js';
import { buildOperatorSystemPrompt } from './operator-playbook.js';
import { calendarDateInShanghai } from './web-authorization.js';
import type {} from './contracts.js';

export const DEFAULT_CHAT_BUDGET_ENVELOPE: ChatBudgetEnvelope = {
  maxTotalTurns: 45,
  maxTotalToolCalls: 240,
  maxTopups: 2,
};

export const DEFAULT_CHAT_ENGAGEMENT_BUDGET = { turns: 15, toolCalls: 70 } as const;

const WEB_FETCH_TIMEOUT_MS = 15_000;
const WEB_FETCH_DEFAULT_BYTES = 131_072;
const WEB_FETCH_MAX_BYTES = 524_288;
const FILE_READ_DEFAULT_BYTES = 65_536;
const FILE_READ_MAX_BYTES = 262_144;
const FORBIDDEN_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'upgrade',
  'expect',
  'trailer',
  'te',
]);
const PATH_CONTINUATION_CHARS = new Set(
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-/\\',
);
const PATH_TOKEN_CHARS = new Set([...PATH_CONTINUATION_CHARS, '.']);

const AUTONOMOUS_CONTINUATION_PROMPT =
  'Continue autonomously toward the user objective without asking the user. ' +
  'Use file_read or web_fetch to inspect briefing and API metadata directly when that helps you plan; do not create a Task just to fetch readable information. ' +
  'Use task_list to see all Tasks in this session and continue unfinished Tasks; when the user requested ' +
  'parallel work, keep multiple Tasks running concurrently up to the permitted limit instead of waiting for one ' +
  'Task to finish before starting another. If the user supplied more ' +
  'challenge files, use artifact_list and create its Task with artifactIds and the right kind. ' +
  'Use task_show to inspect the active Task, then take the next tool actions: task_run again, ' +
  'budget_top_up and task_resume when allowed, task_resume + task_add_intents when no new directions remain, ' +
  'verify evidence-backed findings, generate the report, and call task_close when complete. ' +
  'After a Task closes, start or continue the next unfinished Task(s) instead of stopping. ' +
  'Do not ask for routine confirmations.';

export interface OperatorServiceConfig {
  sessionDir: string;
  reportDir: string;
  defaultBudgetEnvelope?: Partial<ChatBudgetEnvelope>;
  defaultEngagementBudget?: Partial<{ turns: number; toolCalls: number }>;
  defaultTaskInputFiles?: string[];
  defaultMaxSteps?: number;
  defaultMaxWorkers?: number;
  leaseMs?: number;
  defaultModel?: string;
  defaultApprovalMode?: ChatApprovalMode;
  defaultLoopMode?: ChatLoopMode;
  defaultMaxLoopIterations?: number;
  /** Web profile: no local path import or task_run; engagement_create goes through business authorization. */
  webProfile?: boolean;
}

interface ResolvedOperatorConfig {
  sessionDir: string;
  reportDir: string;
  defaultBudgetEnvelope: ChatBudgetEnvelope;
  defaultEngagementBudget: { turns: number; toolCalls: number };
  defaultTaskInputFiles: string[];
  defaultMaxSteps: number;
  defaultMaxWorkers: number;
  leaseMs: number;
  defaultModel?: string;
  defaultApprovalMode: ChatApprovalMode;
  defaultLoopMode: ChatLoopMode;
  defaultMaxLoopIterations: number;
  webProfile: boolean;
}

class OperatorToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

interface ActiveTurn {
  turnId: string;
  handle: ChatTurnHandle;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function messageContentText(content: JsonValue): string {
  if (typeof content === 'string') return content;
  if (isRecord(content) && typeof content.text === 'string') return content.text;
  return JSON.stringify(content);
}

function containsUserPath(text: string, candidate: string): boolean {
  if (candidate === '') return false;
  let from = 0;
  for (;;) {
    const index = text.indexOf(candidate, from);
    if (index < 0) return false;
    const before = text[index - 1];
    const afterIndex = index + candidate.length;
    const after = text[afterIndex];
    const next = text[afterIndex + 1];
    const beforeBoundary = before === undefined || !PATH_TOKEN_CHARS.has(before);
    let afterBoundary = after === undefined || !PATH_CONTINUATION_CHARS.has(after);
    if (!afterBoundary && after === '.') {
      afterBoundary = next === undefined || !PATH_TOKEN_CHARS.has(next);
    }
    if (beforeBoundary && afterBoundary) return true;
    from = afterIndex;
  }
}

function parseRequestHeaders(value: unknown): Record<string, string> {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    throw new OperatorToolError('invalid_arguments', 'headers must be an object');
  }
  const entries = Object.entries(value);
  if (entries.length > 32) {
    throw new OperatorToolError('invalid_arguments', 'headers supports at most 32 entries');
  }
  const headers: Record<string, string> = {};
  const names = new Set<string>();
  for (const [name, raw] of entries) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) {
      throw new OperatorToolError('invalid_arguments', `Invalid header name: ${name}`);
    }
    const lower = name.toLowerCase();
    if (FORBIDDEN_REQUEST_HEADERS.has(lower) || lower.startsWith('proxy-')) {
      throw new OperatorToolError('invalid_arguments', `Request header is not allowed: ${name}`);
    }
    if (names.has(lower)) {
      throw new OperatorToolError('invalid_arguments', `Duplicate request header: ${name}`);
    }
    if (typeof raw !== 'string' || raw.length > 4_096 || /[\r\n]/.test(raw)) {
      throw new OperatorToolError('invalid_arguments', `Invalid value for header: ${name}`);
    }
    names.add(lower);
    headers[name] = raw;
  }
  return headers;
}

function auditToolArguments(call: AgentToolCall): JsonObject {
  if (call.name !== 'web_fetch' || call.arguments.headers === undefined) return call.arguments;
  if (!isRecord(call.arguments.headers)) {
    return { ...call.arguments, headers: '[REDACTED]' };
  }
  const headers: Record<string, string> = {};
  for (const name of Object.keys(call.arguments.headers)) headers[name] = '[REDACTED]';
  return { ...call.arguments, headers };
}

function boundedInteger(
  args: JsonObject,
  key: 'limit' | 'maxBytes',
  fallback: number,
  max: number,
): number {
  const value = optionalInteger(args, key, 1) ?? fallback;
  if (value > max) {
    throw new OperatorToolError('invalid_arguments', `${key} must be <= ${max}`);
  }
  return value;
}

function requiredString(args: JsonObject, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new OperatorToolError('invalid_arguments', `${key} must be a non-empty string`);
  }
  return value;
}

function optionalString(args: JsonObject, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new OperatorToolError('invalid_arguments', `${key} must be a string`);
  }
  return value;
}

function optionalBoolean(args: JsonObject, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') {
    throw new OperatorToolError('invalid_arguments', `${key} must be a boolean`);
  }
  return value;
}

function optionalInteger(args: JsonObject, key: string, min = 1): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    throw new OperatorToolError('invalid_arguments', `${key} must be an integer >= ${min}`);
  }
  return value;
}

function stringArray(value: unknown, key: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new OperatorToolError('invalid_arguments', `${key} must be an array of strings`);
  }
  return value as string[];
}

function optionalStringArray(args: JsonObject, key: string): string[] | undefined {
  const value = args[key];
  return value === undefined ? undefined : stringArray(value, key);
}

function optionalIntegerArray(args: JsonObject, key: string): number[] | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== 'number' || !Number.isInteger(item) || item < 1)
  ) {
    throw new OperatorToolError('invalid_arguments', `${key} must be an array of positive integers`);
  }
  return value as number[];
}

function parseScopeRules(value: unknown, key: string): ScopeRule[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new OperatorToolError('invalid_arguments', `${key} must be a non-empty array`);
  }
  return value.map((item, index) => {
    if (
      !isRecord(item) ||
      typeof item.kind !== 'string' ||
      typeof item.value !== 'string'
    ) {
      throw new OperatorToolError(
        'invalid_arguments',
        `${key}[${index}] must have string kind and value`,
      );
    }
    return { kind: item.kind as ScopeRule['kind'], value: item.value };
  });
}

function scopeFromTarget(target: string): { allow: ScopeRule[]; ports?: number[] } {
  const trimmed = target.trim();
  if (trimmed === '') throw new OperatorToolError('invalid_arguments', 'target must not be empty');
  const hasScheme = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed);
  let url: URL;
  try {
    url = new URL(hasScheme ? trimmed : `http://${trimmed}`);
  } catch {
    throw new OperatorToolError('invalid_arguments', 'target must be a valid host or URL');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === '') throw new OperatorToolError('invalid_arguments', 'target must contain a host');
  const ipLike = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':');
  const ports = url.port
    ? [Number(url.port)]
    : hasScheme
      ? url.protocol === 'https:'
        ? [443]
        : url.protocol === 'http:'
          ? [80]
          : undefined
      : [80, 443];
  return {
    allow: [{ kind: ipLike ? 'ip' : 'host', value: host }],
    ...(ports === undefined ? {} : { ports }),
  };
}

function parseBudget(value: unknown, key = 'budget'): BudgetAmounts | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    throw new OperatorToolError('invalid_arguments', `${key} must be an object`);
  }
  const result: BudgetAmounts = {};
  for (const unit of ['turns', 'toolCalls', 'tokens', 'wallClockMs'] as const) {
    const raw = value[unit];
    if (raw === undefined) continue;
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1) {
      throw new OperatorToolError('invalid_arguments', `${key}.${unit} must be a positive integer`);
    }
    result[unit] = raw;
  }
  return result;
}

function ok(value: Record<string, unknown>): AgentToolResult {
  return { content: JSON.stringify({ ok: true, ...value }) };
}

function errorResult(code: string, message: string): AgentToolResult {
  return {
    content: JSON.stringify({ ok: false, errorCode: code, error: message }),
    isError: true,
  };
}

function toolErrorFrom(error: unknown): AgentToolResult {
  if (error instanceof OperatorToolError) return errorResult(error.code, error.message);
  return errorResult('operator_tool_error', error instanceof Error ? error.message : String(error));
}

function requireSessionTask(host: Context, sessionId: string, args: JsonObject): string {
  const taskId = requiredString(args, 'taskId');
  if (!host.screwChatSessions.sessionHasTask(sessionId, taskId)) {
    throw new OperatorToolError('task_not_in_session', 'Task does not belong to this session');
  }
  return taskId;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function assertNewTaskEnvelope(
  session: ChatSessionRecord,
  turns: number,
  toolCalls: number,
): void {
  if (turns > session.budgetEnvelope.maxTotalTurns) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Total turns envelope exceeded');
  }
  if (toolCalls > session.budgetEnvelope.maxTotalToolCalls) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Total toolCalls envelope exceeded');
  }
}

function assertTaskEnvelope(
  session: ChatSessionRecord,
  state: { allocatedTurns: number; allocatedToolCalls: number; topups: number },
  add: { turns?: number; toolCalls?: number },
): void {
  const turns = add.turns ?? 0;
  const toolCalls = add.toolCalls ?? 0;
  if (state.topups >= session.budgetEnvelope.maxTopups) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Top-up count limit reached');
  }
  if (state.allocatedTurns + turns > session.budgetEnvelope.maxTotalTurns) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Total turns envelope exceeded');
  }
  if (state.allocatedToolCalls + toolCalls > session.budgetEnvelope.maxTotalToolCalls) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Total toolCalls envelope exceeded');
  }
}

export class OperatorService extends Service {
  private readonly config: ResolvedOperatorConfig;
  private readonly activeTurns = new Map<string, ActiveTurn>();

  constructor(private readonly host: Context, config: OperatorServiceConfig) {
    super(host, 'screwOperator');
    const envelope = { ...DEFAULT_CHAT_BUDGET_ENVELOPE, ...config.defaultBudgetEnvelope };
    const engagementBudget = {
      ...DEFAULT_CHAT_ENGAGEMENT_BUDGET,
      ...config.defaultEngagementBudget,
    };
    this.config = {
      sessionDir: config.sessionDir,
      reportDir: config.reportDir,
      defaultBudgetEnvelope: envelope,
      defaultEngagementBudget: engagementBudget,
      defaultTaskInputFiles: config.defaultTaskInputFiles ?? [],
      defaultMaxSteps: config.defaultMaxSteps ?? 12,
      defaultMaxWorkers: config.defaultMaxWorkers ?? 3,
      leaseMs: config.leaseMs ?? 120_000,
      ...(config.defaultModel === undefined ? {} : { defaultModel: config.defaultModel }),
      defaultApprovalMode: config.defaultApprovalMode ?? 'self-approve',
      defaultLoopMode: config.defaultLoopMode ?? 'autonomous',
      defaultMaxLoopIterations: config.defaultMaxLoopIterations ?? 8,
      webProfile: config.webProfile === true,
    };
    mkdirSync(this.config.sessionDir, { recursive: true });
    mkdirSync(this.config.reportDir, { recursive: true });
  }

  createSession(input?: {
    model?: string;
    maxTotalTurns?: number;
    maxTotalToolCalls?: number;
    maxTopups?: number;
    approvalMode?: ChatApprovalMode;
    loopMode?: ChatLoopMode;
    maxLoopIterations?: number;
  }): ChatSessionRecord {
    const envelope: ChatBudgetEnvelope = {
      ...this.config.defaultBudgetEnvelope,
      ...(input?.maxTotalTurns === undefined ? {} : { maxTotalTurns: input.maxTotalTurns }),
      ...(input?.maxTotalToolCalls === undefined
        ? {}
        : { maxTotalToolCalls: input.maxTotalToolCalls }),
      ...(input?.maxTopups === undefined ? {} : { maxTopups: input.maxTopups }),
    };
    return this.host.screwChatSessions.createSession({
      budgetEnvelope: envelope,
      model: input?.model ?? this.config.defaultModel ?? null,
      approvalMode: input?.approvalMode ?? this.config.defaultApprovalMode,
      loopMode: input?.loopMode ?? this.config.defaultLoopMode,
      maxLoopIterations:
        input?.maxLoopIterations ?? this.config.defaultMaxLoopIterations,
    });
  }

  configureSession(
    sessionId: string,
    patch: {
      approvalMode?: ChatApprovalMode;
      loopMode?: ChatLoopMode;
      maxLoopIterations?: number;
    },
  ): ChatSessionRecord {
    return this.host.screwChatSessions.configureSession(sessionId, patch);
  }

  resumeLatest(): ChatSessionRecord | undefined {
    return this.host.screwChatSessions.latestOpenSession();
  }

  getSession(id: string): ChatSessionRecord | undefined {
    return this.host.screwChatSessions.getSession(id);
  }

  listSessions(): ChatSessionRecord[] {
    return this.host.screwChatSessions.listSessions();
  }

  archiveSession(id: string): ChatSessionRecord | undefined {
    return this.host.screwChatSessions.archiveSession(id);
  }

  async abort(sessionId: string): Promise<void> {
    const active = this.activeTurns.get(sessionId);
    if (active !== undefined) await active.handle.abort('aborted');
  }

  private get chatRuntime(): ChatAgentRuntime {
    return this.host.screwPiChat;
  }

  async *send(
    sessionId: string,
    text: string,
    options: {
      signal?: AbortSignal;
      turnId?: string;
      /** Web turns persist their own rich message rows; CLI keeps the default. */
      persistMessages?: boolean;
    } = {},
  ): AsyncGenerator<ChatTurnEvent> {
    const initial = this.getSession(sessionId);
    if (initial === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    if (initial.status !== 'open') throw new DomainValidationError(`Chat session is ${initial.status}`);
    let selectedModel = initial.model;
    if (selectedModel === null) {
      const settings = (this.host.get('screwSettings') as { snapshot?: () => any } | undefined)?.snapshot?.();
      const slot = settings?.allocation?.mode === 'shared' ? 'shared' : 'pi';
      const configured = settings?.allocation?.assignment?.[slot];
      if (typeof configured === 'string' && configured !== '' && configured !== 'unconfigured') {
        selectedModel = configured;
      }
    }
    if (selectedModel === null) selectedModel = this.config.defaultModel ?? null;

    const prompt = text.trim();
    if (prompt === '') throw new DomainValidationError('Message must not be empty');

    const turnId = options.turnId ?? newId('turn');
    if (!this.host.screwChatSessions.acquireTurn(sessionId, turnId, this.config.leaseMs)) {
      throw new OperatorToolError('session_busy', 'Another operator turn is active for this session');
    }

    const queue: ChatTurnEvent[] = [];
    let settled = false;
    let closed = false;
    let wake: (() => void) | undefined;
    const push = (event: ChatTurnEvent): void => {
      if (closed) return;
      queue.push(event);
      wake?.();
      wake = undefined;
    };
    const finish = (event?: ChatTurnEvent): void => {
      if (settled) return;
      if (event !== undefined) queue.push(event);
      settled = true;
      wake?.();
      wake = undefined;
    };
    const waitForEvent = async (): Promise<void> => {
      if (queue.length > 0 || settled) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    };

    let handle: ChatTurnHandle | undefined;
    let renewal: NodeJS.Timeout | undefined;
    try {
      if (options.persistMessages !== false) {
        this.host.screwChatSessions.appendMessage(sessionId, turnId, 'user', text);
      }
      push({ type: 'turn.started', sessionId, turnId });
      push({ type: 'user.message', content: text });

      let assistantFinalSeen = false;
      let piSessionFile = initial.piSessionFile ?? undefined;
      const handler: AgentToolHandler = async (call, toolSignal) => {
        return await this.handleTool(
          sessionId,
          turnId,
          call,
          toolSignal ?? options.signal,
          push,
        );
      };
      const attachedArtifacts = this.host.screwArtifacts?.listSessionArtifacts(sessionId) ?? [];
      const artifactPrompt =
        attachedArtifacts.length === 0
          ? ''
          : `\nSession local artifacts already attached by the user:\n${attachedArtifacts
              .map(
                (artifact) =>
                  `- artifactId=${artifact.id} filename=${artifact.filename} size=${artifact.size}` +
                  `${artifact.taskId === null ? '' : ` taskId=${artifact.taskId}`}`,
              )
              .join('\n')}\nUse artifact_list when you need fresh IDs. Pass artifactIds to task_create.`;
      const request: ChatTurnRequest = {
        sessionId,
        turnId,
        prompt,
        systemPrompt: buildOperatorSystemPrompt() + artifactPrompt,
        tools: this.config.webProfile
          ? OPERATOR_TOOL_SPECS.filter((tool) => tool.name !== 'task_run')
          : OPERATOR_TOOL_SPECS,
        cwd: this.config.sessionDir,
        sessionDir: this.config.sessionDir,
        ...(selectedModel === null ? {} : { model: selectedModel }),
        ...(piSessionFile === undefined ? {} : { piSessionFile }),
      };
      try {
        handle = this.chatRuntime.runTurn(request, handler, {
          ...(options.signal === undefined ? {} : { signal: options.signal }),
          onEvent: (event) => {
            if (event.type === 'assistant.delta') {
              push({ type: 'assistant.delta', text: event.text });
              return;
            }
            assistantFinalSeen = true;
            if (options.persistMessages !== false) {
              this.host.screwChatSessions.appendMessage(sessionId, turnId, 'assistant', {
                text: event.text,
              });
            }
            push({ type: 'assistant.message', text: event.text });
          },
        });
        this.activeTurns.set(sessionId, { turnId, handle });
        renewal = setInterval(() => {
          this.host.screwChatSessions.renewTurn(sessionId, turnId, this.config.leaseMs);
        }, Math.max(1_000, Math.min(30_000, Math.floor(this.config.leaseMs / 2))));
        renewal.unref?.();
        void handle.completed.then(
          (result) => {
            const status =
              result.status === 'completed'
                ? 'completed'
                : result.status === 'cancelled'
                  ? 'aborted'
                  : 'failed';
            if (!assistantFinalSeen && typeof result.summary === 'string' && result.summary.trim() !== '') {
              if (options.persistMessages !== false) {
                this.host.screwChatSessions.appendMessage(sessionId, turnId, 'assistant', {
                  text: result.summary,
                });
              }
              push({ type: 'assistant.message', text: result.summary });
              assistantFinalSeen = true;
            }
            if (result.piSessionFile !== undefined) {
              try {
                this.host.screwChatSessions.setPiSessionFile(sessionId, result.piSessionFile);
              } catch (error) {
                this.host.screwStore.appendActivity({
                  kind: 'chat.session-file-failed',
                  actor: 'engine',
                  taskId: initial.taskId,
                  message: `Could not save Pi session file: ${
                    error instanceof Error ? error.message : String(error)
                  }`,
                  data: { sessionId, turnId },
                });
              }
            }
            finish({
              type: 'turn.finished',
              status,
              ...(result.error === undefined ? {} : { error: result.error }),
            });
          },
          (error: unknown) => {
            finish({
              type: 'turn.finished',
              status: 'failed',
              error: error instanceof Error ? error.message : String(error),
            });
          },
        );
      } catch (error) {
        finish({
          type: 'turn.finished',
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        });
      }

      while (true) {
        await waitForEvent();
        if (queue.length === 0 && settled) break;
        const event = queue.shift();
        if (event !== undefined) yield event;
      }
    } finally {
      closed = true;
      if (renewal !== undefined) clearInterval(renewal);
      const active = this.activeTurns.get(sessionId);
      if (active?.turnId === turnId) this.activeTurns.delete(sessionId);
      if (!settled && handle !== undefined) await handle.abort('aborted').catch(() => {});
      this.host.screwChatSessions.releaseTurn(sessionId, turnId);
    }
  }

  async *runObjective(
    sessionId: string,
    objective: string,
    options: { signal?: AbortSignal } = {},
  ): AsyncGenerator<ChatTurnEvent> {
    const initial = this.getSession(sessionId);
    if (initial === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    if (initial.status !== 'open') {
      throw new DomainValidationError(`Chat session is ${initial.status}`);
    }
    if (initial.loopMode !== 'autonomous') {
      throw new DomainValidationError(
        'Session loop mode is not autonomous; use send() or configure the session first',
      );
    }
    const maxIterations = initial.maxLoopIterations;
    let prompt = objective;
    let iterations = 0;
    const terminalStatuses = new Set<string>(['completed', 'failed', 'cancelled']);
    const blockedTaskIds = new Set<string>();
    while (iterations < maxIterations) {
      if (isAborted(options.signal)) {
        yield { type: 'loop.finished', status: 'aborted', iterations };
        return;
      }
      iterations += 1;
      let turnStatus: 'completed' | 'failed' | 'aborted' = 'completed';
      let turnError: string | undefined;
      for await (const event of this.send(
        sessionId,
        prompt,
        options.signal === undefined ? {} : { signal: options.signal },
      )) {
        if (event.type === 'turn.finished') {
          turnStatus = event.status;
          turnError = event.error;
        }
        yield event;
      }
      if (turnStatus === 'aborted' || isAborted(options.signal)) {
        yield { type: 'loop.finished', status: 'aborted', iterations };
        return;
      }
      if (turnStatus === 'failed') {
        yield {
          type: 'loop.finished',
          status: 'failed',
          iterations,
          ...(turnError === undefined ? {} : { reason: turnError }),
        };
        return;
      }
      const session = this.getSession(sessionId);
      if (session === undefined) {
        yield {
          type: 'loop.finished',
          status: 'failed',
          iterations,
          reason: 'Chat session disappeared',
        };
        return;
      }
      const tasks = this.host.screwChatSessions.listSessionTasks(sessionId);
      let activeTask =
        session.activeTaskId === null
          ? undefined
          : tasks.find((task) => task.id === session.activeTaskId);
      if (activeTask === undefined) {
        const next = tasks.find(
          (task) => !blockedTaskIds.has(task.id) && !terminalStatuses.has(task.status),
        );
        if (next !== undefined) {
          this.host.screwChatSessions.setActiveTask(sessionId, next.id);
          activeTask = next;
        }
      }
      if (activeTask === undefined) {
        if (tasks.length > 0 && tasks.every((task) => terminalStatuses.has(task.status))) {
          const lastStatus = tasks[tasks.length - 1]?.status;
          yield {
            type: 'loop.finished',
            status:
              lastStatus === 'completed'
                ? 'completed'
                : lastStatus === 'failed'
                  ? 'failed'
                  : 'cancelled',
            iterations,
          };
          return;
        }
        if (tasks.length > 0 && blockedTaskIds.size > 0) {
          yield {
            type: 'loop.finished',
            status: 'blocked',
            iterations,
            reason: 'budget_envelope_exhausted',
          };
          return;
        }
      } else if (terminalStatuses.has(activeTask.status)) {
        const next = tasks.find(
          (task) =>
            task.id !== activeTask.id &&
            !blockedTaskIds.has(task.id) &&
            !terminalStatuses.has(task.status),
        );
        if (next === undefined) {
          yield {
            type: 'loop.finished',
            status:
              activeTask.status === 'completed'
                ? 'completed'
                : activeTask.status === 'failed'
                  ? 'failed'
                  : 'cancelled',
            iterations,
          };
          return;
        }
        if (iterations >= maxIterations) {
          yield {
            type: 'loop.finished',
            status: 'max-iterations',
            iterations,
            reason: `Reached maxLoopIterations=${maxIterations} before all session Tasks reached a terminal state`,
          };
          return;
        }
        this.host.screwChatSessions.setActiveTask(sessionId, next.id);
        prompt = AUTONOMOUS_CONTINUATION_PROMPT;
        continue;
      } else if (this.isBudgetBlocked(session, activeTask.id)) {
        blockedTaskIds.add(activeTask.id);
        const next = tasks.find(
          (task) =>
            task.id !== activeTask.id &&
            !blockedTaskIds.has(task.id) &&
            !terminalStatuses.has(task.status),
        );
        if (next === undefined) {
          yield {
            type: 'loop.finished',
            status: 'blocked',
            iterations,
            reason: 'budget_envelope_exhausted',
          };
          return;
        }
        if (iterations >= maxIterations) {
          yield {
            type: 'loop.finished',
            status: 'max-iterations',
            iterations,
            reason: `Reached maxLoopIterations=${maxIterations} before all session Tasks reached a terminal state`,
          };
          return;
        }
        this.host.screwChatSessions.setActiveTask(sessionId, next.id);
        prompt = AUTONOMOUS_CONTINUATION_PROMPT;
        continue;
      }
      if (iterations >= maxIterations) {
        yield {
          type: 'loop.finished',
          status: 'max-iterations',
          iterations,
          reason: `Reached maxLoopIterations=${maxIterations} before the Task reached a terminal state`,
        };
        return;
      }
      prompt = AUTONOMOUS_CONTINUATION_PROMPT;
    }
    yield {
      type: 'loop.finished',
      status: 'max-iterations',
      iterations,
      reason: 'Loop iteration limit reached',
    };
  }

  private isBudgetBlocked(session: ChatSessionRecord, taskId: string): boolean {
    const state = this.host.screwChatSessions.getTaskBudgetState(taskId) ?? {
      allocatedTurns: 0,
      allocatedToolCalls: 0,
      topups: 0,
    };
    const balances = this.host.screwBudget.getBalances({ kind: 'task', id: taskId });
    const available = (unit: string): number =>
      balances.find((balance) => balance.unit === unit)?.available ?? 0;
    const needsTurns = available('turns') < 1;
    const needsTools = available('toolCalls') < 1;
    if (!needsTurns && !needsTools) return false;
    if (state.topups >= session.budgetEnvelope.maxTopups) return true;
    const turnsRoom = session.budgetEnvelope.maxTotalTurns - state.allocatedTurns;
    const toolsRoom =
      session.budgetEnvelope.maxTotalToolCalls - state.allocatedToolCalls;
    if (needsTurns && turnsRoom < 1) return true;
    if (needsTools && toolsRoom < 1) return true;
    return false;
  }

  private async handleTool(
    sessionId: string,
    turnId: string,
    call: AgentToolCall,
    signal: AbortSignal | undefined,
    push: (event: ChatTurnEvent) => void,
  ): Promise<AgentToolResult> {
    const startedAt = new Date().toISOString();
    const auditArguments = auditToolArguments(call);
    this.host.screwChatSessions.beginToolCall(sessionId, turnId, {
      ...call,
      arguments: auditArguments,
    });
    push({
      type: 'tool.started',
      callId: call.callId,
      name: call.name,
      arguments: auditArguments,
    });
    let result: AgentToolResult;
    try {
      const session = this.getSession(sessionId);
      if (session === undefined) throw new OperatorToolError('session_not_found', 'Chat session not found');
      result = await this.executeTool(session, turnId, call, signal, push);
    } catch (error) {
      result = toolErrorFrom(error);
    }
    this.host.screwChatSessions.finishToolCall(sessionId, turnId, call.callId, result);
    push({
      type: 'tool.finished',
      callId: call.callId,
      name: call.name,
      result,
    });
    void startedAt;
    return result;
  }

  private async executeTool(
    session: ChatSessionRecord,
    turnId: string,
    call: AgentToolCall,
    signal: AbortSignal | undefined,
    push: (event: ChatTurnEvent) => void,
  ): Promise<AgentToolResult> {
    if (this.config.webProfile) {
      if (call.name === 'task_run') {
        throw new OperatorToolError(
          'policy_unsupported',
          'Web tasks are started and driven by the Task supervisor, not by a chat turn',
        );
      }
    }
    const args = call.arguments;
    switch (call.name) {
      case 'engagement_create':
        return this.engagementCreate(session, args, `${turnId}:${call.callId}`);
      case 'engagement_show':
        return this.engagementShow(session, args);
      case 'task_create':
        return this.taskCreate(session, args, push);
      case 'task_start':
        return this.taskStart(session, args);
      case 'task_list':
        return this.taskList(session, args);
      case 'task_show':
        return this.taskShow(session, args);
      case 'task_run':
        return await this.taskRun(session, args, signal);
      case 'budget_top_up':
        return this.budgetTopUp(session, args);
      case 'task_resume':
        return this.taskResume(session, args);
      case 'task_add_intents':
        return this.taskAddIntents(session, args);
      case 'task_close':
        return this.taskClose(session, args);
      case 'artifact_list':
        return this.artifactList(session);
      case 'file_read':
        return this.fileRead(session, args);
      case 'web_fetch':
        return await this.webFetch(session, args, signal);
      case 'finding_list':
        return this.findingList(session, args);
      case 'finding_show':
        return this.findingShow(session, args);
      case 'finding_verify':
        return this.findingDecision(session, args, 'verified');
      case 'finding_reject':
        return this.findingDecision(session, args, 'rejected');
      case 'report_generate':
        return this.reportGenerate(session, args);
      default:
        throw new OperatorToolError('unsupported_operator_tool', `Unsupported tool: ${call.name}`);
    }
  }

  private engagementCreate(
    session: ChatSessionRecord,
    args: JsonObject,
    callContext?: string,
  ): AgentToolResult {
    if (session.status !== 'open') throw new OperatorToolError('session_archived', 'Session is not open');
    if (this.config.webProfile) return this.webEngagementCreate(session, args, callContext);
    const explicitAllow = args.allow === undefined ? undefined : parseScopeRules(args.allow, 'allow');
    const target = optionalString(args, 'target');
    const fromTarget = target === undefined ? undefined : scopeFromTarget(target);
    const allow = explicitAllow ??
      fromTarget?.allow ?? [
        { kind: 'host', value: 'local-artifact' } satisfies ScopeRule,
      ];
    const deny = args.deny === undefined ? undefined : parseScopeRules(args.deny, 'deny');
    const risks =
      args.allowedRisks === undefined
        ? ['passive', 'active']
        : stringArray(args.allowedRisks, 'allowedRisks');
    const autoApprove = optionalStringArray(args, 'autoApproveRisks');
    const allowedCapabilities =
      args.allowedCapabilities === undefined
        ? ['http_probe']
        : optionalStringArray(args, 'allowedCapabilities');
    const ports = optionalIntegerArray(args, 'ports') ?? fromTarget?.ports;
    const budgetArg = parseBudget(args.budget);
    const turns = budgetArg?.turns ?? this.config.defaultEngagementBudget.turns;
    const toolCalls = budgetArg?.toolCalls ?? this.config.defaultEngagementBudget.toolCalls;
    assertNewTaskEnvelope(session, turns, toolCalls);
    const now = Date.now();
    const notBefore = optionalString(args, 'notBefore') ?? new Date(now).toISOString();
    const notAfter =
      optionalString(args, 'notAfter') ?? new Date(now + 24 * 60 * 60 * 1000).toISOString();
    const name = optionalString(args, 'name') ?? `Autonomous engagement ${new Date(now).toISOString()}`;
    const authorizationRef =
      optionalString(args, 'authorizationRef') ?? `self-declared://operator-agent/${session.id}`;

    const input: EngagementInput = {
      name,
      authorizationRef,
      allow,
      ...(deny === undefined ? {} : { deny }),
      ...(ports === undefined ? {} : { ports }),
      allowedRisks: risks as EngagementInput['allowedRisks'],
      ...(autoApprove === undefined ? {} : { autoApproveRisks: autoApprove as EngagementInput['autoApproveRisks'] }),
      ...(allowedCapabilities === undefined ? {} : { allowedCapabilities }),
      notBefore,
      notAfter,
      budget: { ...budgetArg, turns, toolCalls },
    };
    const engagement = this.host.screwEngagement.createEngagement(input);
    this.host.screwChatSessions.bindEngagement(session.id, engagement.id);
    return ok({ engagementId: engagement.id, engagement });
  }

  /**
   * Web profile uses the same business authorization record the New Task form
   * uses. The model may only name the target; ownership, scope wording, dates
   * and policy are supplied by the host, and the session is bound after commit.
   */
  private webEngagementCreate(
    session: ChatSessionRecord,
    args: JsonObject,
    callContext?: string,
  ): AgentToolResult {
    if (session.status !== 'open') throw new OperatorToolError('session_archived', 'Session is not open');
    const target = optionalString(args, 'target');
    const explicitAllow = args.allow === undefined ? undefined : parseScopeRules(args.allow, 'allow');
    const resolvedTarget = target ?? explicitAllow?.[0]?.value;
    if (resolvedTarget === undefined || resolvedTarget.trim() === '') {
      throw new OperatorToolError('invalid_arguments', 'target is required to create a Web business engagement');
    }
    const now = new Date();
    const today = calendarDateInShanghai(now);
    const tomorrow = calendarDateInShanghai(new Date(now.getTime() + 86_400_000));
    const toDate = (value: unknown, fallback: string): string => {
      if (typeof value !== 'string' || value.trim() === '') return fallback;
      const date = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      if (date !== undefined) return date;
      const parsed = new Date(value);
      return Number.isNaN(parsed.getTime()) ? fallback : calendarDateInShanghai(parsed);
    };
    const allowedRisks =
      args.allowedRisks === undefined ? ['passive', 'active'] : stringArray(args.allowedRisks, 'allowedRisks');
    if (allowedRisks.includes('intrusive')) {
      throw new OperatorToolError('policy_unsupported', 'Web 业务授权仅支持 passive 与 active 风险');
    }
    const deny = args.deny === undefined ? undefined : parseScopeRules(args.deny, 'deny');
    const nameArg = optionalString(args, 'name');
    let name = nameArg ?? '';
    if (name === '') {
      let host = resolvedTarget;
      try { host = new URL(resolvedTarget).host; } catch { /* target may be a bare host */ }
      name = `已授权目标 ${host}`;
    }
    const business = {
      name: name.slice(0, 80),
      owner: '操作员',
      scope: `用户通过会话明确授权测试目标：${resolvedTarget}`.slice(0, 2000),
      exclusions: (deny ?? []).map((rule) => `${rule.kind}:${rule.value}`.slice(0, 200)),
      validFrom: toDate(args.notBefore, today),
      validTo: toDate(args.notAfter, tomorrow),
      policy: (allowedRisks.includes('active') ? 'confirm_write' : 'read_only') as
        | 'confirm_write'
        | 'read_only',
      target: resolvedTarget,
    };
    const key = `operator-web-engagement:${callContext ?? newId('call')}`;
    const webBatchB = this.host.get('screwWebBatchB') as {
      createEngagement(input: typeof business, key: string): { body: { engagementId: string } };
    } | undefined;
    if (webBatchB === undefined) {
      throw new OperatorToolError('policy_unsupported', 'Web business authorization service is not available');
    }
    const result = webBatchB.createEngagement(business, key);
    const engagementId = result.body.engagementId;
    if (!this.host.screwChatSessions.sessionHasEngagement(session.id, engagementId)) {
      this.host.screwChatSessions.bindEngagement(session.id, engagementId);
    }
    return ok({ engagementId, engagement: result.body });
  }

  private engagementShow(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const engagementId = requiredString(args, 'engagementId');
    if (!this.host.screwChatSessions.sessionHasEngagement(session.id, engagementId)) {
      throw new OperatorToolError('engagement_not_in_session', 'Engagement does not belong to this session');
    }
    const engagement = this.host.screwEngagement.getEngagement(engagementId);
    if (engagement === undefined) throw new OperatorToolError('engagement_not_found', 'Engagement not found');
    return ok({ engagement });
  }

  private taskCreate(
    session: ChatSessionRecord,
    args: JsonObject,
    push: (event: ChatTurnEvent) => void,
  ): AgentToolResult {
    if (session.status !== 'open') throw new OperatorToolError('session_archived', 'Session is not open');
    if (session.engagementId === null) {
      throw new OperatorToolError('engagement_not_bound', 'Create and bind an engagement first');
    }
    const engagementId = requiredString(args, 'engagementId');
    if (!this.host.screwChatSessions.sessionHasEngagement(session.id, engagementId)) {
      throw new OperatorToolError('engagement_not_in_session', 'Engagement does not belong to this session');
    }
    const kindArg = optionalString(args, 'kind') ?? 'general';
    if (!(TASK_KINDS as readonly string[]).includes(kindArg)) {
      throw new OperatorToolError('invalid_arguments', `Unknown task kind: ${kindArg}`);
    }
    const kind = kindArg as TaskKind;
    if (!Array.isArray(args.goals) || args.goals.length === 0) {
      throw new OperatorToolError('invalid_arguments', 'goals must be a non-empty array');
    }
    const goals = args.goals.map((item, index) => {
      if (!isRecord(item) || typeof item.text !== 'string' || item.text.trim() === '') {
        throw new OperatorToolError('invalid_arguments', `goals[${index}].text is required`);
      }
      const vulnClass = item.vulnClass;
      if (vulnClass !== undefined && vulnClass !== null && typeof vulnClass !== 'string') {
        throw new OperatorToolError('invalid_arguments', `goals[${index}].vulnClass must be a string`);
      }
      return {
        text: item.text,
        ...(vulnClass === undefined ? {} : { vulnClass: vulnClass as string | null }),
      };
    });
    const title = requiredString(args, 'title');
    const requestedDescription = optionalString(args, 'description');
    const artifactService = this.host.screwArtifacts;
    const localPaths = [
      ...new Set([
        ...this.config.defaultTaskInputFiles,
        ...(optionalStringArray(args, 'localPaths') ?? []),
      ]),
    ];
    if (this.config.webProfile && localPaths.length > 0) {
      throw new OperatorToolError(
        'policy_unsupported',
        'localPaths are disabled in the Web profile; upload an attachment and use attachmentIds',
      );
    }
    const importedArtifacts = localPaths.map((sourcePath) => {
      try {
        if (artifactService === undefined) throw new Error('Artifact service is not mounted');
        return artifactService.attach(session.id, sourcePath);
      } catch (error) {
        throw new OperatorToolError(
          'artifact_import_failed',
          error instanceof Error ? error.message : String(error),
        );
      }
    });
    const artifactIds = [
      ...new Set([
        ...(optionalStringArray(args, 'artifactIds') ?? []),
        ...importedArtifacts.map((artifact) => artifact.id),
      ]),
    ];
    const artifacts = artifactIds.map((artifactId) => {
      const artifact = artifactService?.getArtifact(artifactId);
      if (artifact === undefined) {
        throw new OperatorToolError('artifact_not_found', `Artifact not found: ${artifactId}`);
      }
      if (artifact.sessionId !== session.id) {
        throw new OperatorToolError('artifact_not_in_session', 'Artifact does not belong to this session');
      }
      if (artifact.taskId !== null) {
        throw new OperatorToolError('artifact_already_attached', 'Artifact is already attached to another task');
      }
      return artifact;
    });
    const targetBoundary =
      'Work only against the authorized target or the explicitly attached task artifacts, and only inside ' +
      'the Worker scratch directory for local files. Never inspect unrelated local host files, ' +
      'environment variables, process lists, Docker, /tmp, other sessions, or credentials to find answers. ' +
      'If the target gives no progress, report a blocker.';
    const artifactSection =
      artifacts.length === 0
        ? ''
        : `Attached local file(s) are staged in the Worker scratch directory: ${artifacts
            .map((artifact) => artifact.filename)
            .join(', ')}. Treat them as the task input.`;
    const description = [requestedDescription?.trim(), artifactSection, targetBoundary]
      .filter((part): part is string => part !== undefined && part !== '')
      .join('\n\n');
    const created = this.host.screwEngagement.createTask({
      engagementId,
      kind,
      title,
      description,
      goals,
    });
    try {
      this.host.screwChatSessions.bindTask(session.id, engagementId, created.task.id, title);
    } catch (error) {
      try {
        this.host.screwEngagement.transitionTask(created.task.id, 'cancel', 'engine');
      } catch {
        // The bind failure is the primary error.
      }
      throw error;
    }
    const engagement = this.host.screwEngagement.getEngagement(engagementId);
    const budget = engagement?.budget;
    this.host.screwChatSessions.initTaskBudget(
      session.id,
      created.task.id,
      budget?.turns ?? this.config.defaultEngagementBudget.turns,
      budget?.toolCalls ?? this.config.defaultEngagementBudget.toolCalls,
    );
    this.host.screwChatSessions.setActiveTask(session.id, created.task.id);
    for (const artifact of artifacts) {
      artifactService?.attachToTask(session.id, artifact.id, created.task.id);
    }
    push({
      type: 'session.task_bound',
      sessionId: session.id,
      taskId: created.task.id,
      engagementId,
    });
    return ok({
      taskId: created.task.id,
      engagementId,
      kind,
      title,
      artifactIds,
      goalIds: created.goals.map((goal) => goal.id),
    });
  }

  private taskStart(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    const task = this.host.screwEngagement.transitionTask(taskId, 'start', 'operator-agent');
    return ok({ taskId, task });
  }

  private taskList(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const status = optionalString(args, 'status');
    if (status !== undefined && !(TASK_STATUSES as readonly string[]).includes(status)) {
      throw new OperatorToolError('invalid_arguments', 'Unknown task status filter');
    }
    const kind = optionalString(args, 'kind');
    if (kind !== undefined && !(TASK_KINDS as readonly string[]).includes(kind)) {
      throw new OperatorToolError('invalid_arguments', 'Unknown task kind filter');
    }
    const tasks = this.host.screwChatSessions
      .listSessionTasks(session.id)
      .filter((task) => (status === undefined || task.status === status) && (kind === undefined || task.kind === kind))
      .map((task) => ({
        taskId: task.id,
        engagementId: task.engagementId,
        kind: task.kind,
        title: task.title,
        status: task.status,
      }));
    return ok({ tasks });
  }

  private taskShow(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    const details = this.host.screwEngagement.getTaskDetails(taskId);
    if (details === undefined) throw new OperatorToolError('task_not_found', 'Task not found');
    return ok({
      taskId,
      task: details.task,
      goals: details.goals,
      intents: details.intents,
      facts: details.facts,
      budget: this.host.screwBudget.getBalances({ kind: 'task', id: taskId }),
      wrapup: details.wrapup,
      lastCheckpoint: details.lastCheckpoint,
      findings: this.host.screwFindings.listFindings(taskId),
      artifacts: this.host.screwArtifacts?.listTaskArtifacts(taskId) ?? [],
    });
  }

  private async taskRun(
    session: ChatSessionRecord,
    args: JsonObject,
    signal: AbortSignal | undefined,
  ): Promise<AgentToolResult> {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    const maxSteps = optionalInteger(args, 'maxSteps') ?? this.config.defaultMaxSteps;
    const maxWorkers = optionalInteger(args, 'maxWorkers') ?? this.config.defaultMaxWorkers;
    const result = await this.host.screwEngine.runTask(taskId, {
      maxSteps,
      maxWorkers,
      ...(signal === undefined ? {} : { signal }),
    });
    return ok({ ...result });
  }

  private budgetTopUp(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    const turns = optionalInteger(args, 'turns');
    const toolCalls = optionalInteger(args, 'toolCalls');
    if (turns === undefined && toolCalls === undefined) {
      throw new OperatorToolError('invalid_arguments', 'At least one of turns or toolCalls is required');
    }
    const state = this.host.screwChatSessions.getTaskBudgetState(taskId) ?? {
      allocatedTurns: 0,
      allocatedToolCalls: 0,
      topups: 0,
    };
    assertTaskEnvelope(session, state, {
      turns: turns ?? 0,
      toolCalls: toolCalls ?? 0,
    });
    const amounts: BudgetAmounts = {
      ...(turns === undefined ? {} : { turns }),
      ...(toolCalls === undefined ? {} : { toolCalls }),
    };
    const balances = this.host.screwBudget.topUp({ kind: 'task', id: taskId }, amounts);
    this.host.screwChatSessions.recordTaskBudgetAllocation(session.id, taskId, {
      ...(turns === undefined ? {} : { turns }),
      ...(toolCalls === undefined ? {} : { toolCalls }),
      topup: true,
    });
    return ok({ taskId, balances });
  }

  private taskResume(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    const task = this.host.screwEngagement.transitionTask(taskId, 'resume', 'operator-agent');
    return ok({ taskId, task });
  }

  private taskAddIntents(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    if (!Array.isArray(args.intents) || args.intents.length === 0) {
      throw new OperatorToolError('invalid_arguments', 'intents must be a non-empty array');
    }
    const inputs = args.intents.map((item, index) => {
      if (!isRecord(item) || typeof item.summary !== 'string' || item.summary.trim() === '') {
        throw new OperatorToolError('invalid_arguments', `intents[${index}].summary is required`);
      }
      const priority = item.priority;
      if (priority !== undefined && (typeof priority !== 'number' || !Number.isInteger(priority))) {
        throw new OperatorToolError('invalid_arguments', `intents[${index}].priority must be an integer`);
      }
      const dedupeKey = item.dedupeKey;
      if (dedupeKey !== undefined && (typeof dedupeKey !== 'string' || dedupeKey.trim() === '')) {
        throw new OperatorToolError('invalid_arguments', `intents[${index}].dedupeKey must be a non-empty string`);
      }
      return {
        summary: item.summary,
        ...(priority === undefined ? {} : { priority }),
        ...(dedupeKey === undefined ? {} : { dedupeKey }),
      };
    });
    const intents = inputs.map((input) =>
      this.host.screwEngagement.createIntent({ taskId, ...input }),
    );
    return ok({ taskId, intentIds: intents.map((intent) => intent.id), intents });
  }

  private taskClose(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    this.host.screwChatSessions.setActiveTask(session.id, taskId);
    const result = requiredString(args, 'result');
    if (result !== 'completed' && result !== 'failed' && result !== 'cancelled') {
      throw new OperatorToolError('invalid_arguments', 'result must be completed, failed, or cancelled');
    }
    const task = this.host.screwEngagement.closeTask(taskId, result);
    return ok({ taskId, task });
  }

  private artifactList(session: ChatSessionRecord): AgentToolResult {
    const artifacts = this.host.screwArtifacts?.listSessionArtifacts(session.id) ?? [];
    return ok({
      artifacts: artifacts.map((artifact) => ({
        artifactId: artifact.id,
        filename: artifact.filename,
        size: artifact.size,
        sha256: artifact.sha256,
        taskId: artifact.taskId,
      })),
    });
  }

  private fileRead(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    if (session.status !== 'open') {
      throw new OperatorToolError('session_archived', 'Session is not open');
    }
    const artifactId = optionalString(args, 'artifactId');
    const rawPath = optionalString(args, 'path');
    if ((artifactId === undefined) === (rawPath === undefined)) {
      throw new OperatorToolError('invalid_arguments', 'Provide exactly one of artifactId or path');
    }
    const offset = optionalInteger(args, 'offset', 0) ?? 0;
    const limit = boundedInteger(args, 'limit', FILE_READ_DEFAULT_BYTES, FILE_READ_MAX_BYTES);

    let source: 'artifact' | 'path' = 'artifact';
    let sourcePath = '';
    let filename = '';
    let localPath: string | undefined;
    let mediaType: string | undefined;
    if (artifactId !== undefined) {
      const artifact = this.host.screwArtifacts.getArtifact(artifactId);
      if (artifact === undefined) {
        throw new OperatorToolError('artifact_not_found', `Artifact not found: ${artifactId}`);
      }
      if (artifact.sessionId !== session.id) {
        throw new OperatorToolError(
          'artifact_not_in_session',
          'Artifact does not belong to this chat session',
        );
      }
      sourcePath = artifact.storagePath;
      filename = artifact.filename;
      mediaType = artifact.mediaType;
    } else {
      const requested = rawPath as string;
      if (requested.trim() === '' || requested.includes('\0')) {
        throw new OperatorToolError('invalid_arguments', 'path must be a non-empty file path');
      }
      const expanded =
        requested === '~'
          ? homedir()
          : requested.startsWith('~/')
            ? join(homedir(), requested.slice(2))
            : requested;
      const resolvedPath = resolve(expanded);
      let realPath = resolvedPath;
      try {
        realPath = realpathSync(resolvedPath);
      } catch {
        // The read below reports a concrete missing/unreadable file error.
      }
      const candidates = [...new Set([requested, expanded, resolvedPath, realPath])];
      const allowed = this.host.screwChatSessions
        .listMessages(session.id)
        .filter((message) => message.role === 'user')
        .some((message) => {
          const text = messageContentText(message.content);
          return candidates.some((candidate) => containsUserPath(text, candidate));
        });
      if (!allowed) {
        throw new OperatorToolError(
          'file_read_not_allowed',
          'Only session attachments or local file paths explicitly provided by the user in this conversation may be read',
        );
      }
      source = 'path';
      sourcePath = realPath;
      filename = basename(realPath);
      localPath = resolvedPath;
    }

    let fd: number | undefined;
    try {
      if (!statSync(sourcePath).isFile()) {
        throw new OperatorToolError('file_read_not_allowed', 'Path is not a regular file');
      }
      fd = openSync(sourcePath, 'r');
      const stat = fstatSync(fd);
      if (!stat.isFile()) {
        throw new OperatorToolError('file_read_not_allowed', 'Path is not a regular file');
      }
      const start = Math.min(offset, stat.size);
      const length = Math.min(limit, stat.size - start);
      const buffer = Buffer.alloc(length);
      const bytesRead = length === 0 ? 0 : readSync(fd, buffer, 0, length, start);
      const content = buffer.subarray(0, bytesRead);
      const truncated = start + bytesRead < stat.size;
      return ok({
        source,
        ...(artifactId === undefined ? { path: localPath } : { artifactId }),
        filename,
        ...(mediaType === undefined ? {} : { mediaType }),
        size: stat.size,
        offset: start,
        bytesRead,
        truncated,
        ...(truncated ? { nextOffset: start + bytesRead } : {}),
        encoding: 'utf-8',
        binary: content.subarray(0, 8_192).includes(0),
        content: content.toString('utf8'),
      });
    } catch (error) {
      if (error instanceof OperatorToolError) throw error;
      throw new OperatorToolError(
        'file_read_failed',
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // Preserve the read result/error when closing fails.
        }
      }
    }
  }

  private requireSessionEngagement(
    session: ChatSessionRecord,
    engagementId: string,
  ): EngagementRecord {
    if (!this.host.screwChatSessions.sessionHasEngagement(session.id, engagementId)) {
      throw new OperatorToolError(
        'engagement_not_in_session',
        'Engagement does not belong to this session',
      );
    }
    const engagement = this.host.screwEngagement.getEngagement(engagementId);
    if (engagement === undefined) {
      throw new OperatorToolError('engagement_not_found', `Engagement not found: ${engagementId}`);
    }
    return engagement;
  }

  private webFetchEngagement(
    session: ChatSessionRecord,
    explicitId: string | undefined,
  ): EngagementRecord {
    if (explicitId !== undefined) return this.requireSessionEngagement(session, explicitId);
    if (session.activeTaskId !== null) {
      const task = this.host.screwEngagement.getTask(session.activeTaskId);
      if (task !== undefined) return this.requireSessionEngagement(session, task.engagementId);
    }
    const ids = this.host.screwChatSessions.listSessionEngagementIds(session.id);
    if (ids.length === 1 && ids[0] !== undefined) return this.requireSessionEngagement(session, ids[0]);
    if (ids.length === 0) {
      throw new OperatorToolError(
        'engagement_required',
        'web_fetch requires a session-bound Engagement for the target. Create one with engagement_create first.',
      );
    }
    throw new OperatorToolError(
      'engagement_required',
      `Multiple Engagements are bound to this session; pass engagementId. Bound Engagements: ${ids.join(', ')}`,
    );
  }

  private async webFetch(
    session: ChatSessionRecord,
    args: JsonObject,
    signal: AbortSignal | undefined,
  ): Promise<AgentToolResult> {
    if (session.status !== 'open') {
      throw new OperatorToolError('session_archived', 'Session is not open');
    }
    const rawUrl = requiredString(args, 'url');
    if (rawUrl.length > 2_048) {
      throw new OperatorToolError('invalid_arguments', 'url must be at most 2048 characters');
    }
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new OperatorToolError('invalid_arguments', 'url must be a valid HTTP(S) URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new OperatorToolError('invalid_arguments', 'Only http:// and https:// URLs are supported');
    }
    if (url.username !== '' || url.password !== '') {
      throw new OperatorToolError('invalid_arguments', 'Credentials in URLs are not allowed; use headers');
    }
    url.hash = '';
    const method = optionalString(args, 'method') ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      throw new OperatorToolError('invalid_arguments', 'method must be GET or HEAD');
    }
    const headers = parseRequestHeaders(args.headers);
    const maxBytes = boundedInteger(args, 'maxBytes', WEB_FETCH_DEFAULT_BYTES, WEB_FETCH_MAX_BYTES);
    const engagement = this.webFetchEngagement(
      session,
      optionalString(args, 'engagementId'),
    );
    const targetHost = url.hostname.replace(/^\[|\]$/g, '');
    const port =
      url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
    const decision = this.host.screwPolicy.checkAction({
      engagementId: engagement.id,
      capability: 'http_probe',
      risk: 'passive',
      targets: [
        {
          kind: isIP(targetHost) === 0 ? 'host' : 'ip',
          value: targetHost,
          port,
        },
      ],
    });
    if (decision.outcome !== 'allow') {
      const settings = this.host.get('screwSettings') as
        | { autoApproveEnabled?: () => boolean }
        | undefined;
      const autoApproved =
        decision.outcome === 'needs_approval' &&
        (session.approvalMode === 'self-approve' || settings?.autoApproveEnabled?.() === true);
      if (!autoApproved) {
        throw new OperatorToolError(
          decision.outcome === 'needs_approval' ? 'approval_required' : 'web_fetch_not_allowed',
          `web_fetch is not allowed by Engagement ${engagement.id}: ${decision.reasons
            .map((reason) => `${reason.code}: ${reason.message}`)
            .join('; ')}`,
        );
      }
    }

    if (isAborted(signal)) {
      throw new OperatorToolError('aborted', 'Web fetch aborted');
    }
    const controller = new AbortController();
    let timedOut = false;
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, WEB_FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        method,
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
      const body = await this.readResponsePrefix(response, method, maxBytes);
      const responseHeaders: Record<string, string> = {};
      for (const [name, value] of response.headers.entries()) {
        if (name === 'set-cookie' || name === 'set-cookie2') continue;
        responseHeaders[name] = value.length > 4_096 ? `${value.slice(0, 4_096)}…` : value;
      }
      return ok({
        url: url.href,
        method,
        engagementId: engagement.id,
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
        contentType: response.headers.get('content-type'),
        body: body.text,
        bytesRead: body.bytesRead,
        truncated: body.truncated,
      });
    } catch (error) {
      if (timedOut) {
        throw new OperatorToolError(
          'web_fetch_timeout',
          `web_fetch timed out after ${WEB_FETCH_TIMEOUT_MS} ms`,
        );
      }
      if (isAborted(signal)) throw new OperatorToolError('aborted', 'Web fetch aborted');
      if (error instanceof OperatorToolError) throw error;
      throw new OperatorToolError(
        'web_fetch_failed',
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private async readResponsePrefix(
    response: Response,
    method: string,
    maxBytes: number,
  ): Promise<{ text: string; bytesRead: number; truncated: boolean }> {
    if (method === 'HEAD' || response.body === null) {
      return { text: '', bytesRead: 0, truncated: false };
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let bytesRead = 0;
    let truncated = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined || value.byteLength === 0) continue;
        const remaining = maxBytes - bytesRead;
        if (remaining <= 0) {
          truncated = true;
          await reader.cancel();
          break;
        }
        if (value.byteLength > remaining) {
          chunks.push(Buffer.from(value.subarray(0, remaining)));
          bytesRead += remaining;
          truncated = true;
          await reader.cancel();
          break;
        }
        chunks.push(Buffer.from(value));
        bytesRead += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    return {
      text: Buffer.concat(chunks).toString('utf8'),
      bytesRead,
      truncated,
    };
  }

  private findingList(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    const status = optionalString(args, 'status');
    if (status !== undefined && !(FINDING_STATUSES as readonly string[]).includes(status)) {
      throw new OperatorToolError('invalid_arguments', 'status must be candidate, verified, or rejected');
    }
    return ok({
      taskId,
      findings: this.host.screwFindings.listFindings(taskId, status as FindingStatus | undefined),
    });
  }

  private findingForSession(session: ChatSessionRecord, args: JsonObject) {
    const findingId = requiredString(args, 'findingId');
    const details = this.host.screwFindings.getFindingDetails(findingId);
    if (details === undefined) throw new OperatorToolError('finding_not_found', 'Finding not found');
    if (!this.host.screwChatSessions.sessionHasTask(session.id, details.finding.taskId)) {
      throw new OperatorToolError('finding_not_in_session', 'Finding does not belong to this session');
    }
    return details;
  }

  private findingShow(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const details = this.findingForSession(session, args);
    return ok({ finding: details.finding, verifications: details.verifications });
  }

  private findingDecision(
    session: ChatSessionRecord,
    args: JsonObject,
    verdict: 'verified' | 'rejected',
  ): AgentToolResult {
    const details = this.findingForSession(session, args);
    const note = requiredString(args, 'note');
    const evidenceRefs = optionalStringArray(args, 'evidenceRefs');
    const updated = this.host.screwFindings.verifyFinding(details.finding.id, {
      verdict,
      note,
      ...(evidenceRefs === undefined ? {} : { evidenceRefs }),
      verifiedBy: 'operator-agent',
    });
    return ok({
      findingId: updated.id,
      status: updated.status,
      finding: updated,
    });
  }

  private reportGenerate(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireSessionTask(this.host, session.id, args);
    const format = optionalString(args, 'format') ?? 'markdown';
    if (format !== 'markdown' && format !== 'json') {
      throw new OperatorToolError('invalid_arguments', 'format must be markdown or json');
    }
    const verifiedOnly = optionalBoolean(args, 'verifiedOnly') ?? false;
    const report = buildTaskReport(this.host, taskId, { verifiedOnly });
    const content =
      format === 'json'
        ? `${JSON.stringify(report, null, 2)}\n`
        : formatTaskReportMarkdown(report);
    const dir = join(this.config.reportDir, session.id);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `${newId('report')}.${format === 'json' ? 'json' : 'md'}`);
    writeFileSync(path, content, 'utf8');
    return ok({ taskId, format, path, verifiedOnly });
  }
}

const OperatorPluginConfigSchema = Schema.object({
  sessionDir: Schema.string().required(),
  reportDir: Schema.string().required(),
  defaultBudgetEnvelope: Schema.object({
    maxTotalTurns: Schema.number(),
    maxTotalToolCalls: Schema.number(),
    maxTopups: Schema.number(),
  }),
  defaultEngagementBudget: Schema.object({
    turns: Schema.number(),
    toolCalls: Schema.number(),
  }),
  defaultTaskInputFiles: Schema.array(Schema.string()),
  defaultMaxSteps: Schema.number(),
  defaultMaxWorkers: Schema.number(),
  leaseMs: Schema.number(),
  defaultModel: Schema.string(),
  defaultApprovalMode: Schema.string(),
  defaultLoopMode: Schema.string(),
  defaultMaxLoopIterations: Schema.number(),
  webProfile: Schema.boolean(),
});

export const OperatorPlugin: Plugin.Object<OperatorServiceConfig> = {
  name: 'screw-operator',
  Config: OperatorPluginConfigSchema as unknown as Plugin.Object<OperatorServiceConfig>['Config'],
  inject: [
    'screwStore',
    'screwChatSessions',
    'screwPiChat',
    'screwEngagement',
    'screwBudget',
    'screwEngine',
    'screwFindings',
    'screwEvidence',
    'screwArtifacts',
    'screwPolicy',
  ],
  apply(ctx: Context, config: OperatorServiceConfig): void {
    new OperatorService(ctx, config);
  },
};
