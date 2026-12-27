import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  DomainValidationError,
  type AgentToolCall,
  type AgentToolResult,
  type ChatApprovalMode,
  type ChatBudgetEnvelope,
  type ChatBudgetState,
  type ChatLoopMode,
  type ChatMessageRecord,
  type ChatSessionRecord,
  type ChatToolCallRecord,
  type JsonValue,
  type TaskRecord,
} from '@screwllum/core';
import {
  ChatTaskBudgetRepository,
  ChatMessageRepository,
  ChatSessionRepository,
  ChatToolCallRepository,
} from './chat-repository.js';
import { newId } from './ids.js';
import { EngagementRepository, TaskRepository } from './repositories.js';
import type {} from './contracts.js';

function normalizeEnvelope(envelope: ChatBudgetEnvelope): ChatBudgetEnvelope {
  const isPositive = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value > 0;
  if (!isPositive(envelope.maxTotalTurns)) {
    throw new DomainValidationError('maxTotalTurns must be a positive integer');
  }
  if (!isPositive(envelope.maxTotalToolCalls)) {
    throw new DomainValidationError('maxTotalToolCalls must be a positive integer');
  }
  if (!Number.isInteger(envelope.maxTopups) || envelope.maxTopups < 0) {
    throw new DomainValidationError('maxTopups must be a non-negative integer');
  }
  return {
    maxTotalTurns: envelope.maxTotalTurns,
    maxTotalToolCalls: envelope.maxTotalToolCalls,
    maxTopups: envelope.maxTopups,
  };
}

export class ChatSessionService extends Service {
  private readonly sessions: ChatSessionRepository;
  private readonly messages: ChatMessageRepository;
  private readonly toolCalls: ChatToolCallRepository;
  private readonly engagements: EngagementRepository;
  private readonly tasks: TaskRepository;
  private readonly taskBudgets: ChatTaskBudgetRepository;

  private emitFocusChanged(session: ChatSessionRecord): void {
    const events = this.host.get('screwEvents') as
      | { append(input: { type: string; sessionId?: string | null; payload: JsonValue }): unknown }
      | undefined;
    events?.append({
      type: 'session.focus_changed',
      sessionId: session.id,
      payload: { activeTaskId: session.activeTaskId, version: session.version },
    });
  }

  constructor(private readonly host: Context) {
    super(host, 'screwChatSessions');
    const db = host.screwStore.database;
    this.sessions = new ChatSessionRepository(db);
    this.messages = new ChatMessageRepository(db);
    this.toolCalls = new ChatToolCallRepository(db);
    this.engagements = new EngagementRepository(db);
    this.tasks = new TaskRepository(db);
    this.taskBudgets = new ChatTaskBudgetRepository(db);
  }

  createSession(input: {
    budgetEnvelope: ChatBudgetEnvelope;
    model?: string | null;
    title?: string | null;
    approvalMode?: ChatApprovalMode;
    loopMode?: ChatLoopMode;
    maxLoopIterations?: number;
  }): ChatSessionRecord {
    const now = new Date().toISOString();
    const record: ChatSessionRecord = {
      id: newId('session'),
      title: input.title?.trim() || null,
      status: 'open',
      pinned: false,
      version: 1,
      engagementId: null,
      taskId: null,
      activeTaskId: null,
      piSessionFile: null,
      model: input.model ?? null,
      approvalMode: input.approvalMode ?? 'human',
      loopMode: input.loopMode ?? 'single',
      maxLoopIterations: input.maxLoopIterations ?? 8,
      autoContinue: false,
      autoContinuePending: false,
      autoContinueGeneration: 0,
      budgetEnvelope: normalizeEnvelope(input.budgetEnvelope),
      budgetState: { allocatedTurns: 0, allocatedToolCalls: 0, topups: 0 },
      activeTurnId: null,
      turnLeaseExpiresAt: null,
      createdAt: now,
      updatedAt: now,
      lastActivityAt: now,
      archivedAt: null,
    };
    if (
      record.approvalMode !== 'human' &&
      record.approvalMode !== 'self-approve'
    ) {
      throw new DomainValidationError(`Unknown approval mode: ${String(record.approvalMode)}`);
    }
    if (record.loopMode !== 'single' && record.loopMode !== 'autonomous') {
      throw new DomainValidationError(`Unknown loop mode: ${String(record.loopMode)}`);
    }
    if (
      !Number.isInteger(record.maxLoopIterations) ||
      record.maxLoopIterations < 1 ||
      record.maxLoopIterations > 100
    ) {
      throw new DomainValidationError('maxLoopIterations must be an integer between 1 and 100');
    }
    this.sessions.insert(record);
    return this.sessions.get(record.id) ?? record;
  }

  getSession(id: string): ChatSessionRecord | undefined {
    return this.sessions.get(id);
  }

  getSessionByTaskId(taskId: string): ChatSessionRecord | undefined {
    return this.sessions.getByTaskId(taskId);
  }

  listSessions(): ChatSessionRecord[] {
    return this.sessions.list();
  }

  latestOpenSession(): ChatSessionRecord | undefined {
    return this.sessions.latestOpen();
  }

  archiveSession(id: string): ChatSessionRecord | undefined {
    const session = this.sessions.get(id);
    if (session === undefined) return undefined;
    if (session.status === 'archived') return session;
    return this.sessions.archive(id, new Date().toISOString());
  }

  appendMessage(
    sessionId: string,
    turnId: string,
    role: ChatMessageRecord['role'],
    content: JsonValue,
  ): ChatMessageRecord {
    if (this.sessions.get(sessionId) === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    const now = new Date().toISOString();
    const message = this.messages.append(sessionId, turnId, role, content, now);
    this.sessions.touch(sessionId, now);
    return message;
  }

  listMessages(sessionId: string): ChatMessageRecord[] {
    return this.messages.list(sessionId);
  }

  beginToolCall(sessionId: string, turnId: string, call: AgentToolCall): string {
    if (this.sessions.get(sessionId) === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    const id = newId('chatcall');
    const now = new Date().toISOString();
    this.toolCalls.insert({
      id,
      sessionId,
      turnId,
      callId: call.callId,
      toolName: call.name,
      arguments: call.arguments,
      result: null,
      isError: null,
      status: 'running',
      startedAt: now,
      finishedAt: null,
    });
    this.sessions.touch(sessionId, now);
    return id;
  }

  finishToolCall(
    sessionId: string,
    turnId: string,
    callId: string,
    result: AgentToolResult,
    status: 'completed' | 'error' | 'aborted' = result.isError === true ? 'error' : 'completed',
  ): void {
    const now = new Date().toISOString();
    this.toolCalls.finish(
      sessionId,
      turnId,
      callId,
      result as unknown as JsonValue,
      result.isError === true,
      status,
      now,
    );
    this.sessions.touch(sessionId, now);
  }

  listToolCalls(sessionId: string, turnId?: string): ChatToolCallRecord[] {
    return this.toolCalls.list(sessionId, turnId);
  }

  bindEngagement(sessionId: string, engagementId: string): ChatSessionRecord {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    if (this.engagements.get(engagementId) === undefined) {
      throw new DomainValidationError(`Engagement not found: ${engagementId}`);
    }
    if (session.status !== 'open') throw new DomainValidationError(`Chat session is ${session.status}`);
    if (this.sessions.listEngagementIds(sessionId).includes(engagementId)) {
      throw new DomainValidationError('Engagement is already linked to this chat session');
    }
    const updated = this.sessions.bindEngagement(sessionId, engagementId, new Date().toISOString());
    if (updated === undefined) throw new DomainValidationError('Chat session binding failed');
    return updated;
  }

  bindTask(
    sessionId: string,
    engagementId: string,
    taskId: string,
    title?: string | null,
  ): ChatSessionRecord {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    if (session.status !== 'open') throw new DomainValidationError(`Chat session is ${session.status}`);
    if (!this.sessions.listEngagementIds(sessionId).includes(engagementId)) {
      throw new DomainValidationError('Engagement does not belong to this chat session');
    }
    if (this.sessions.listTaskIds(sessionId).includes(taskId)) {
      throw new DomainValidationError('Task is already linked to this chat session');
    }
    const owner = this.sessions.getByTaskId(taskId);
    if (owner !== undefined) {
      throw new DomainValidationError('Task is already linked to another chat session');
    }
    const task = this.tasks.getTask(taskId);
    if (task === undefined) throw new DomainValidationError(`Task not found: ${taskId}`);
    if (task.engagementId !== engagementId) {
      throw new DomainValidationError('Task does not belong to the bound engagement');
    }
    try {
      const updated = this.sessions.bindTask(
        sessionId,
        engagementId,
        taskId,
        title ?? task.title,
        new Date().toISOString(),
      );
      if (updated === undefined) throw new DomainValidationError('Chat session binding failed');
      this.emitFocusChanged(updated);
      return updated;
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
        throw new DomainValidationError('Task is already bound to another chat session');
      }
      throw error;
    }
  }

  setPiSessionFile(sessionId: string, path: string): ChatSessionRecord {
    const updated = this.sessions.setPiSessionFile(sessionId, path, new Date().toISOString());
    if (updated === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    return updated;
  }

  listSessionEngagementIds(sessionId: string): string[] {
    if (this.sessions.get(sessionId) === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    return this.sessions.listEngagementIds(sessionId);
  }

  listSessionTasks(sessionId: string): TaskRecord[] {
    if (this.sessions.get(sessionId) === undefined) {
      throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    }
    return this.sessions
      .listTaskIds(sessionId)
      .map((taskId) => this.tasks.getTask(taskId))
      .filter((task): task is TaskRecord => task !== undefined);
  }

  sessionHasTask(sessionId: string, taskId: string): boolean {
    return this.sessions.get(sessionId) !== undefined &&
      this.sessions.listTaskIds(sessionId).includes(taskId);
  }

  sessionHasEngagement(sessionId: string, engagementId: string): boolean {
    return this.sessions.get(sessionId) !== undefined &&
      this.sessions.listEngagementIds(sessionId).includes(engagementId);
  }

  setActiveTask(sessionId: string, taskId: string): ChatSessionRecord {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    if (session.status !== 'open') throw new DomainValidationError(`Chat session is ${session.status}`);
    if (!this.sessions.listTaskIds(sessionId).includes(taskId)) {
      throw new DomainValidationError('Task does not belong to this chat session');
    }
    if (session.activeTaskId === taskId) return session;
    this.sessions.setActiveTask(sessionId, taskId, new Date().toISOString());
    const updated = this.sessions.get(sessionId) as ChatSessionRecord;
    this.emitFocusChanged(updated);
    return updated;
  }

  getTaskBudgetState(taskId: string): ChatBudgetState | undefined {
    return this.taskBudgets.get(taskId);
  }

  setAutoContinue(
    sessionId: string,
    enabled: boolean,
  ): { session: ChatSessionRecord; changed: boolean } {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError('Chat session not found');
    if (session.status !== 'open') throw new DomainValidationError(`Chat session is ${session.status}`);
    if (session.autoContinue === enabled) return { session, changed: false };
    const updated = this.sessions.updateAutoContinue(sessionId, enabled, new Date().toISOString());
    if (updated === undefined) throw new DomainValidationError('Auto-continue update failed');
    return { session: updated, changed: true };
  }

  markAutoContinueTrigger(sessionId: string): boolean {
    return this.sessions.markAutoContinueTrigger(sessionId);
  }

  clearAutoContinueTrigger(sessionId: string, generation: number): void {
    this.sessions.clearAutoContinueTrigger(sessionId, generation);
  }

  initTaskBudget(
    sessionId: string,
    taskId: string,
    turns: number,
    toolCalls: number,
  ): ChatBudgetState {
    if (!this.sessions.get(sessionId)) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    const state: ChatBudgetState = {
      allocatedTurns: turns,
      allocatedToolCalls: toolCalls,
      topups: 0,
    };
    this.taskBudgets.put(taskId, state);
    this.mirrorTaskBudget(sessionId, state);
    return state;
  }

  recordTaskBudgetAllocation(
    sessionId: string,
    taskId: string,
    delta: { turns?: number; toolCalls?: number; topup?: boolean },
  ): ChatBudgetState {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    const turns = delta.turns ?? 0;
    const toolCalls = delta.toolCalls ?? 0;
    if (!Number.isInteger(turns) || turns < 0 || !Number.isInteger(toolCalls) || toolCalls < 0) {
      throw new DomainValidationError('Budget allocation increments must be non-negative integers');
    }
    const current = this.taskBudgets.get(taskId) ?? {
      allocatedTurns: 0,
      allocatedToolCalls: 0,
      topups: 0,
    };
    const state: ChatBudgetState = {
      allocatedTurns: current.allocatedTurns + turns,
      allocatedToolCalls: current.allocatedToolCalls + toolCalls,
      topups: current.topups + (delta.topup === true ? 1 : 0),
    };
    this.taskBudgets.put(taskId, state);
    this.mirrorTaskBudget(sessionId, state);
    return state;
  }

  /**
   * Replace the task's configured allocation while keeping its used/reserved
   * accounting and any top-up count untouched (TSK-10).
   */
  setTaskBudgetAllocation(
    sessionId: string,
    taskId: string,
    turns: number,
    toolCalls: number,
  ): ChatBudgetState {
    if (!this.sessions.get(sessionId)) throw new DomainValidationError('Chat session not found');
    if (!Number.isInteger(turns) || turns < 0 || !Number.isInteger(toolCalls) || toolCalls < 0) {
      throw new DomainValidationError('Task budget allocation must be non-negative integers');
    }
    const current = this.taskBudgets.get(taskId) ?? { allocatedTurns: 0, allocatedToolCalls: 0, topups: 0 };
    const state: ChatBudgetState = {
      allocatedTurns: turns,
      allocatedToolCalls: toolCalls,
      topups: current.topups,
    };
    this.taskBudgets.put(taskId, state);
    this.mirrorTaskBudget(sessionId, state);
    return state;
  }

  private mirrorTaskBudget(sessionId: string, state: ChatBudgetState): void {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return;
    this.sessions.updateBudget(
      sessionId,
      session.budgetEnvelope,
      state,
      new Date().toISOString(),
    );
  }

  setModel(sessionId: string, model: string): ChatSessionRecord {
    const updated = this.sessions.setModel(sessionId, model, new Date().toISOString());
    if (updated === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    return updated;
  }

  configureSession(
    sessionId: string,
    patch: {
      approvalMode?: ChatApprovalMode;
      loopMode?: ChatLoopMode;
      maxLoopIterations?: number;
    },
  ): ChatSessionRecord {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    if (session.status !== 'open') {
      throw new DomainValidationError(`Chat session is ${session.status}`);
    }
    const next = {
      approvalMode: patch.approvalMode ?? session.approvalMode,
      loopMode: patch.loopMode ?? session.loopMode,
      maxLoopIterations: patch.maxLoopIterations ?? session.maxLoopIterations,
    };
    if (next.approvalMode !== 'human' && next.approvalMode !== 'self-approve') {
      throw new DomainValidationError(`Unknown approval mode: ${String(next.approvalMode)}`);
    }
    if (next.loopMode !== 'single' && next.loopMode !== 'autonomous') {
      throw new DomainValidationError(`Unknown loop mode: ${String(next.loopMode)}`);
    }
    if (
      !Number.isInteger(next.maxLoopIterations) ||
      next.maxLoopIterations < 1 ||
      next.maxLoopIterations > 100
    ) {
      throw new DomainValidationError('maxLoopIterations must be an integer between 1 and 100');
    }
    const updated = this.sessions.updatePolicy(sessionId, next, new Date().toISOString());
    if (updated === undefined) throw new DomainValidationError('Session policy update failed');
    return updated;
  }

  recordBudgetAllocation(
    sessionId: string,
    delta: { turns?: number; toolCalls?: number; topup?: boolean },
  ): ChatSessionRecord {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new DomainValidationError(`Chat session not found: ${sessionId}`);
    const turns = delta.turns ?? 0;
    const toolCalls = delta.toolCalls ?? 0;
    if (!Number.isInteger(turns) || turns < 0 || !Number.isInteger(toolCalls) || toolCalls < 0) {
      throw new DomainValidationError('Budget allocation increments must be non-negative integers');
    }
    const state: ChatBudgetState = {
      allocatedTurns: session.budgetState.allocatedTurns + turns,
      allocatedToolCalls: session.budgetState.allocatedToolCalls + toolCalls,
      topups: session.budgetState.topups + (delta.topup === true ? 1 : 0),
    };
    const updated = this.sessions.updateBudget(
      sessionId,
      session.budgetEnvelope,
      state,
      new Date().toISOString(),
    );
    if (updated === undefined) throw new DomainValidationError('Budget state update failed');
    return updated;
  }

  acquireTurn(sessionId: string, turnId: string, leaseMs: number): boolean {
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + leaseMs).toISOString();
    return this.sessions.acquireTurn(sessionId, turnId, now, expiresAt);
  }

  renewTurn(sessionId: string, turnId: string, leaseMs: number): boolean {
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + leaseMs).toISOString();
    return this.sessions.renewTurn(sessionId, turnId, expiresAt, now);
  }

  releaseTurn(sessionId: string, turnId: string): void {
    this.sessions.releaseTurn(sessionId, turnId, new Date().toISOString());
  }

  touch(sessionId: string): void {
    this.sessions.touch(sessionId, new Date().toISOString());
  }
}

export const ChatSessionsPlugin: Plugin.Object<undefined> = {
  name: '@screwllum/chat-sessions',
  inject: ['screwStore'],
  apply(ctx: Context): void {
    new ChatSessionService(ctx);
  },
};
