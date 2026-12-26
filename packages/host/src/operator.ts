import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import {
  DomainValidationError,
  FINDING_STATUSES,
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
  type FindingStatus,
  type JsonObject,
  type JsonValue,
  type ScopeRule,
} from '@screwllum/core';
import type { ChatAgentRuntime, ChatTurnRequest } from '@screwllum/core';
import { newId } from './ids.js';
import { buildTaskReport, formatTaskReportMarkdown } from './reports.js';
import { OPERATOR_TOOL_SPECS } from './operator-tools.js';
import { buildOperatorSystemPrompt } from './operator-playbook.js';
import type {} from './contracts.js';

export const DEFAULT_CHAT_BUDGET_ENVELOPE: ChatBudgetEnvelope = {
  maxTotalTurns: 45,
  maxTotalToolCalls: 240,
  maxTopups: 2,
};

export const DEFAULT_CHAT_ENGAGEMENT_BUDGET = { turns: 15, toolCalls: 70 } as const;

const AUTONOMOUS_CONTINUATION_PROMPT =
  'Continue autonomously toward the user objective without asking the user. ' +
  'Use task_show to inspect the bound Task, then take the next tool actions: task_run again, ' +
  'budget_top_up and task_resume when allowed, task_resume + task_add_intents when no new directions remain, ' +
  'verify evidence-backed findings, generate the report, and call task_close when complete. ' +
  'Do not stop for routine confirmations.';

export interface OperatorServiceConfig {
  sessionDir: string;
  reportDir: string;
  defaultBudgetEnvelope?: Partial<ChatBudgetEnvelope>;
  defaultEngagementBudget?: Partial<{ turns: number; toolCalls: number }>;
  defaultMaxSteps?: number;
  defaultMaxWorkers?: number;
  leaseMs?: number;
  defaultModel?: string;
  defaultApprovalMode?: ChatApprovalMode;
  defaultLoopMode?: ChatLoopMode;
  defaultMaxLoopIterations?: number;
}

interface ResolvedOperatorConfig {
  sessionDir: string;
  reportDir: string;
  defaultBudgetEnvelope: ChatBudgetEnvelope;
  defaultEngagementBudget: { turns: number; toolCalls: number };
  defaultMaxSteps: number;
  defaultMaxWorkers: number;
  leaseMs: number;
  defaultModel?: string;
  defaultApprovalMode: ChatApprovalMode;
  defaultLoopMode: ChatLoopMode;
  defaultMaxLoopIterations: number;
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

function requireBoundTask(session: ChatSessionRecord, args: JsonObject): string {
  const taskId = requiredString(args, 'taskId');
  if (session.taskId === null) throw new OperatorToolError('task_not_bound', 'No Task is bound to this session');
  if (session.taskId !== taskId) throw new OperatorToolError('task_not_in_session', 'Task does not belong to this session');
  return taskId;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function assertEnvelope(
  session: ChatSessionRecord,
  add: { turns?: number; toolCalls?: number; topup?: boolean; commandTurns?: number; commandToolCalls?: number },
): void {
  const turns = add.turns ?? 0;
  const toolCalls = add.toolCalls ?? 0;
  if (add.topup === true && session.budgetState.topups >= session.budgetEnvelope.maxTopups) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Top-up count limit reached');
  }
  if (add.topup === true && (add.commandTurns ?? 0) < 1 && (add.commandToolCalls ?? 0) < 1) {
    throw new OperatorToolError('invalid_arguments', 'turns or toolCalls is required');
  }
  if (session.budgetState.allocatedTurns + turns > session.budgetEnvelope.maxTotalTurns) {
    throw new OperatorToolError('budget_envelope_exceeded', 'Total turns envelope exceeded');
  }
  if (
    session.budgetState.allocatedToolCalls + toolCalls >
    session.budgetEnvelope.maxTotalToolCalls
  ) {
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
      defaultMaxSteps: config.defaultMaxSteps ?? 12,
      defaultMaxWorkers: config.defaultMaxWorkers ?? 3,
      leaseMs: config.leaseMs ?? 120_000,
      ...(config.defaultModel === undefined ? {} : { defaultModel: config.defaultModel }),
      defaultApprovalMode: config.defaultApprovalMode ?? 'self-approve',
      defaultLoopMode: config.defaultLoopMode ?? 'autonomous',
      defaultMaxLoopIterations: config.defaultMaxLoopIterations ?? 8,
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
    options: { signal?: AbortSignal } = {},
  ): AsyncGenerator<ChatTurnEvent> {
    const initial = this.getSession(sessionId);
    if (initial === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    if (initial.status !== 'open') throw new DomainValidationError(`Chat session is ${initial.status}`);
    const prompt = text.trim();
    if (prompt === '') throw new DomainValidationError('Message must not be empty');

    const turnId = newId('turn');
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
      this.host.screwChatSessions.appendMessage(sessionId, turnId, 'user', text);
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
      const request: ChatTurnRequest = {
        sessionId,
        turnId,
        prompt,
        systemPrompt: buildOperatorSystemPrompt(),
        tools: OPERATOR_TOOL_SPECS,
        cwd: this.config.sessionDir,
        sessionDir: this.config.sessionDir,
        ...(initial.model === null ? {} : { model: initial.model }),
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
            this.host.screwChatSessions.appendMessage(sessionId, turnId, 'assistant', {
              text: event.text,
            });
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
              this.host.screwChatSessions.appendMessage(sessionId, turnId, 'assistant', {
                text: result.summary,
              });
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
      if (session.taskId !== null) {
        const task = this.host.screwEngagement.getTaskDetails(session.taskId)?.task;
        if (task !== undefined) {
          if (task.status === 'completed') {
            yield { type: 'loop.finished', status: 'completed', iterations };
            return;
          }
          if (task.status === 'failed' || task.status === 'cancelled') {
            yield { type: 'loop.finished', status: task.status, iterations };
            return;
          }
        }
        if (this.isBudgetBlocked(session)) {
          yield {
            type: 'loop.finished',
            status: 'blocked',
            iterations,
            reason: 'budget_envelope_exhausted',
          };
          return;
        }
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

  private isBudgetBlocked(session: ChatSessionRecord): boolean {
    if (session.taskId === null) return false;
    const balances = this.host.screwBudget.getBalances({ kind: 'task', id: session.taskId });
    const available = (unit: string): number =>
      balances.find((balance) => balance.unit === unit)?.available ?? 0;
    const needsTurns = available('turns') < 1;
    const needsTools = available('toolCalls') < 1;
    if (!needsTurns && !needsTools) return false;
    if (session.budgetState.topups >= session.budgetEnvelope.maxTopups) return true;
    const turnsRoom = session.budgetEnvelope.maxTotalTurns - session.budgetState.allocatedTurns;
    const toolsRoom =
      session.budgetEnvelope.maxTotalToolCalls - session.budgetState.allocatedToolCalls;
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
    this.host.screwChatSessions.beginToolCall(sessionId, turnId, call);
    push({
      type: 'tool.started',
      callId: call.callId,
      name: call.name,
      arguments: call.arguments,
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
    const args = call.arguments;
    switch (call.name) {
      case 'engagement_create':
        return this.engagementCreate(session, args);
      case 'engagement_show':
        return this.engagementShow(session, args);
      case 'task_create':
        return this.taskCreate(session, args, push);
      case 'task_start':
        return this.taskStart(session, args);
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

  private engagementCreate(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    if (session.status !== 'open') throw new OperatorToolError('session_archived', 'Session is not open');
    if (session.engagementId !== null || session.taskId !== null) {
      throw new OperatorToolError('session_already_has_engagement', 'Session already has an engagement');
    }
    const explicitAllow = args.allow === undefined ? undefined : parseScopeRules(args.allow, 'allow');
    const target = optionalString(args, 'target');
    const fromTarget = target === undefined ? undefined : scopeFromTarget(target);
    const allow = explicitAllow ?? fromTarget?.allow;
    if (allow === undefined) {
      throw new OperatorToolError(
        'target_required',
        'Provide target (URL or host) or explicit allow scope for the engagement',
      );
    }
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
    assertEnvelope(session, { turns, toolCalls });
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
    this.host.screwChatSessions.recordBudgetAllocation(session.id, { turns, toolCalls });
    return ok({ engagementId: engagement.id, engagement });
  }

  private engagementShow(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const engagementId = requiredString(args, 'engagementId');
    if (session.engagementId === null || session.engagementId !== engagementId) {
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
    if (engagementId !== session.engagementId) {
      throw new OperatorToolError('engagement_not_in_session', 'Engagement does not belong to this session');
    }
    if (session.taskId !== null) {
      throw new OperatorToolError('session_already_has_task', 'Session already has a task');
    }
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
    const targetBoundary =
      'Work only against the authorized target and inside the Worker scratch directory. ' +
      'Never inspect the local host filesystem, environment variables, process lists, Docker, /tmp, ' +
      'other sessions, or credentials to find answers. If the target gives no progress, report a blocker.';
    const description =
      requestedDescription === undefined || requestedDescription.trim() === ''
        ? targetBoundary
        : `${requestedDescription.trim()}\n\n${targetBoundary}`;
    const created = this.host.screwEngagement.createTask({
      engagementId,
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
    push({
      type: 'session.task_bound',
      sessionId: session.id,
      taskId: created.task.id,
      engagementId,
    });
    return ok({
      taskId: created.task.id,
      engagementId,
      title,
      goalIds: created.goals.map((goal) => goal.id),
    });
  }

  private taskStart(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireBoundTask(session, args);
    const task = this.host.screwEngagement.transitionTask(taskId, 'start', 'operator-agent');
    return ok({ taskId, task });
  }

  private taskShow(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireBoundTask(session, args);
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
    });
  }

  private async taskRun(
    session: ChatSessionRecord,
    args: JsonObject,
    signal: AbortSignal | undefined,
  ): Promise<AgentToolResult> {
    const taskId = requireBoundTask(session, args);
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
    const taskId = requireBoundTask(session, args);
    const turns = optionalInteger(args, 'turns');
    const toolCalls = optionalInteger(args, 'toolCalls');
    if (turns === undefined && toolCalls === undefined) {
      throw new OperatorToolError('invalid_arguments', 'At least one of turns or toolCalls is required');
    }
    assertEnvelope(session, {
      turns: turns ?? 0,
      toolCalls: toolCalls ?? 0,
      topup: true,
      commandTurns: turns ?? 0,
      commandToolCalls: toolCalls ?? 0,
    });
    const amounts: BudgetAmounts = {
      ...(turns === undefined ? {} : { turns }),
      ...(toolCalls === undefined ? {} : { toolCalls }),
    };
    const balances = this.host.screwBudget.topUp({ kind: 'task', id: taskId }, amounts);
    this.host.screwChatSessions.recordBudgetAllocation(session.id, {
      ...(turns === undefined ? {} : { turns }),
      ...(toolCalls === undefined ? {} : { toolCalls }),
      topup: true,
    });
    return ok({ taskId, balances });
  }

  private taskResume(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireBoundTask(session, args);
    const task = this.host.screwEngagement.transitionTask(taskId, 'resume', 'operator-agent');
    return ok({ taskId, task });
  }

  private taskAddIntents(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireBoundTask(session, args);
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
    const taskId = requireBoundTask(session, args);
    const result = requiredString(args, 'result');
    if (result !== 'completed' && result !== 'failed' && result !== 'cancelled') {
      throw new OperatorToolError('invalid_arguments', 'result must be completed, failed, or cancelled');
    }
    const task = this.host.screwEngagement.closeTask(taskId, result);
    return ok({ taskId, task });
  }

  private findingList(session: ChatSessionRecord, args: JsonObject): AgentToolResult {
    const taskId = requireBoundTask(session, args);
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
    if (session.taskId === null) throw new OperatorToolError('task_not_bound', 'No Task is bound to this session');
    const details = this.host.screwFindings.getFindingDetails(findingId);
    if (details === undefined) throw new OperatorToolError('finding_not_found', 'Finding not found');
    if (details.finding.taskId !== session.taskId) {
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
    const taskId = requireBoundTask(session, args);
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
  defaultMaxSteps: Schema.number(),
  defaultMaxWorkers: Schema.number(),
  leaseMs: Schema.number(),
  defaultModel: Schema.string(),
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
  ],
  apply(ctx: Context, config: OperatorServiceConfig): void {
    new OperatorService(ctx, config);
  },
};
