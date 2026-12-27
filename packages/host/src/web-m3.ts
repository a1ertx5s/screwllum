import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type { DatabaseSync } from 'node:sqlite';
import type { ChatSessionRecord, ChatTurnEvent, JsonValue } from '@screwllum/core';
import type {} from './contracts.js';
import { newId } from './ids.js';
import { presentSession, type SessionView, type TaskRowForView, type TaskView } from './web-presenters.js';
import { WebApplicationError, webIdempotencyConflict, webNotFound, webReferenceInvalid } from './web-errors.js';
import { webRequestHash } from './web-batch-b.js';
import { presentTask } from './web-presenters.js';

export const AUTO_CONTINUE_PREFIX = '[自动续跑]';
export const AUTO_CONTINUE_PROMPT =
  `${AUTO_CONTINUE_PREFIX} 继续推进当前会话的用户目标，不要请求用户确认。` +
  '需要读取简报、附件或题目接口元数据时，直接用 file_read 或 web_fetch 读取，不要只为获取这些信息创建任务。' +
  '先调用 task_list 和 task_show 检查任务状态：继续处理暂停的任务（必要时补充意图或恢复任务），' +
  '处理有证据支撑的发现、生成报告并在完成时关闭任务，再处理下一个未完成任务或创建必要的后续任务。' +
  '不要把正在后台执行的任务当成已经完成；如果用户目标已经完成或目前只能等待外部条件，简要说明并结束本轮，不要虚构下一步。' +
  'Web 模式下任务由后台执行，task_start 和 task_resume 会立即返回；不要调用不存在的 task_run，也不要在本轮等待后台结果。' +
  '系统会在任务再次暂停或结束时自动触发下一轮。';

export interface AutoContinueState {
  sessionId: string;
  enabled: boolean;
}

export interface WebTurnView {
  turnId: string;
  sessionId: string;
  taskId: string | null;
  userMessageId: string;
  assistantMessageId: string;
  attempt: number;
  status: 'queued' | 'streaming' | 'completed' | 'stopped' | 'interrupted' | 'failed';
  reason: string | null;
  retryable: boolean;
  version: number;
}

export interface WebMessageView {
  messageId: string;
  sessionId: string;
  turnId: string;
  taskId: string | null;
  sequence: number;
  role: 'user' | 'assistant' | 'system';
  text: string;
  state: 'streaming' | 'complete' | 'stopped' | 'interrupted' | 'failed';
  lastIndex: number;
  replyTo: string | null;
  citations: unknown[];
  attachmentIds: string[];
  links: unknown[];
  createdAt: string;
  version: number;
}

export interface SendMessageInput {
  taskId: string | null;
  text: string;
  replyTo?: string;
  citations?: unknown[];
  attachmentIds?: string[];
}

interface TurnRow {
  turn_id: string;
  session_id: string;
  task_id: string | null;
  user_message_id: string;
  assistant_message_id: string;
  attempt: number;
  status: WebTurnView['status'];
  reason: string | null;
  retryable: number;
  version: number;
  retry_of: string | null;
  created_at: string;
  updated_at: string;
}

interface MessageRow {
  id: number;
  session_id: string;
  turn_id: string;
  seq: number;
  role: WebMessageView['role'];
  content_json: string;
  created_at: string;
  message_uid: string | null;
  session_sequence: number | null;
  task_id: string | null;
  state: string | null;
  last_index: number | null;
  reply_to: string | null;
  citations_json: string | null;
  attachments_json: string | null;
  links_json: string | null;
  version: number | null;
}

interface ActiveRun {
  controller: AbortController;
  stopRequested: boolean;
  finished: boolean;
  sessionId: string;
}

interface AutoTurn {
  sessionId: string;
  generation: number;
}

export function messageText(content: string): string {
  try {
    const parsed = JSON.parse(content) as unknown;
    if (typeof parsed === 'string') return parsed;
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const value = (parsed as { text?: unknown }).text;
      if (typeof value === 'string') return value;
    }
    return content;
  } catch {
    return content;
  }
}

function parseStringArray(json: string | null): string[] {
  if (json === null) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parseJsonArray(json: string | null): unknown[] {
  if (json === null) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export class WebM3Service extends Service {
  private readonly active = new Map<string, ActiveRun>();
  private readonly autoTurns = new Map<string, AutoTurn>();
  private disposed = false;

  constructor(private readonly host: Context) {
    super(host, 'screwWebM3');
  }

  async start(): Promise<void> {
    const db = this.host.screwStore.database;
    const stale = db
      .prepare("SELECT * FROM chat_turns WHERE status IN ('queued','streaming')")
      .all() as unknown as TurnRow[];
    for (const row of stale) {
      db.prepare(
        `UPDATE chat_turns
         SET status = 'interrupted', reason = ?, retryable = 1, version = version + 1, updated_at = ?
         WHERE turn_id = ? AND status IN ('queued','streaming')`,
      ).run('服务重启，回复已中断，可重试', new Date().toISOString(), row.turn_id);
      db.prepare(
        `UPDATE chat_messages SET state = 'interrupted', version = version + 1
         WHERE message_uid = ? AND state = 'streaming'`,
      ).run(row.assistant_message_id);
      this.host.screwChatSessions.releaseTurn(row.session_id, row.turn_id);
      const turn = this.getTurnRow(row.turn_id);
      if (turn !== undefined) this.emitTurn(turn, 'turn.finished', row.session_id);
    }
    // Repair assistant messages left as streaming by an older build where a
    // late delta could arrive after stopTurn() had already finalized the Turn.
    db.prepare(
      `UPDATE chat_messages
       SET state = CASE (SELECT t.status FROM chat_turns t WHERE t.turn_id = chat_messages.turn_id)
                      WHEN 'completed' THEN 'complete'
                      WHEN 'stopped' THEN 'stopped'
                      WHEN 'interrupted' THEN 'interrupted'
                      ELSE 'failed'
                    END,
           version = version + 1
       WHERE role = 'assistant' AND state = 'streaming' AND turn_id IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM chat_turns t
           WHERE t.turn_id = chat_messages.turn_id AND t.status NOT IN ('queued','streaming')
         )`,
    ).run();

    const pendingAuto = db
      .prepare(
        `SELECT id FROM chat_sessions
         WHERE status = 'open' AND auto_continue = 1 AND auto_continue_pending = 1`,
      )
      .all() as Array<{ id: string }>;
    for (const row of pendingAuto) this.scheduleAutoCheck(row.id);
  }

  dispose(): void {
    this.disposed = true;
    for (const state of this.active.values()) {
      state.stopRequested = true;
      state.controller.abort();
    }
  }

  private getTurnRow(turnId: string): TurnRow | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM chat_turns WHERE turn_id = ?')
      .get(turnId) as TurnRow | undefined;
  }

  private presentTurn(row: TurnRow): WebTurnView {
    return {
      turnId: row.turn_id,
      sessionId: row.session_id,
      taskId: row.task_id,
      userMessageId: row.user_message_id,
      assistantMessageId: row.assistant_message_id,
      attempt: row.attempt,
      status: row.status,
      reason: row.reason,
      retryable: row.retryable !== 0,
      version: Math.max(1, row.version),
    };
  }

  private getMessageRow(messageId: string): MessageRow | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM chat_messages WHERE message_uid = ?')
      .get(messageId) as MessageRow | undefined;
  }

  private presentMessage(row: MessageRow): WebMessageView {
    return {
      messageId: row.message_uid ?? `msg_${row.id}`,
      sessionId: row.session_id,
      turnId: row.turn_id,
      taskId: row.task_id,
      sequence: Math.max(1, row.session_sequence ?? row.id),
      role: row.role,
      text: messageText(row.content_json),
      state: (row.state ?? 'complete') as WebMessageView['state'],
      lastIndex: row.last_index ?? 0,
      replyTo: row.reply_to,
      citations: parseJsonArray(row.citations_json),
      attachmentIds: parseStringArray(row.attachments_json),
      links: parseJsonArray(row.links_json),
      createdAt: row.created_at,
      version: Math.max(1, row.version ?? 1),
    };
  }

  getTurn(sessionId: string, turnId: string): WebTurnView {
    const row = this.getTurnRow(turnId);
    if (row === undefined || row.session_id !== sessionId) {
      throw webNotFound(`Turn not found: ${turnId}`);
    }
    return this.presentTurn(row);
  }

  getActiveTurn(sessionId: string): WebTurnView | null {
    const row = this.host.screwStore.database
      .prepare(
        `SELECT * FROM chat_turns
         WHERE session_id = ? AND status IN ('queued','streaming')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(sessionId) as TurnRow | undefined;
    return row === undefined ? null : this.presentTurn(row);
  }

  getAutoContinue(sessionId: string): AutoContinueState {
    const session = this.host.screwChatSessions.getSession(sessionId);
    if (session === undefined) throw webNotFound(`Session not found: ${sessionId}`);
    return { sessionId, enabled: session.autoContinue };
  }

  setAutoContinue(sessionId: string, enabled: boolean): AutoContinueState {
    const current = this.host.screwChatSessions.getSession(sessionId);
    if (current === undefined) throw webNotFound(`Session not found: ${sessionId}`);
    if (current.status !== 'open') {
      throw webReferenceInvalid('sessionId', '会话已归档，不能修改自动续跑');
    }
    if (current.autoContinue === enabled) {
      return { sessionId, enabled: current.autoContinue };
    }
    const changed = this.host.screwStore.transaction((db) => {
      const result = this.host.screwChatSessions.setAutoContinue(sessionId, enabled);
      if (!result.changed) return false;
      if (enabled && !this.sessionHasActiveTask(sessionId)) {
        this.host.screwChatSessions.markAutoContinueTrigger(sessionId);
      }
      const session = this.host.screwChatSessions.getSession(sessionId);
      if (session === undefined) throw new Error('Chat session disappeared');
      this.host.screwEvents.append({
        type: 'session.updated',
        sessionId,
        payload: presentSession(db, session) as unknown as JsonValue,
      });
      return true;
    });
    if (changed) {
      if (enabled) this.scheduleAutoCheck(sessionId);
      else this.cancelAutoTurns(sessionId);
    }
    const session = this.host.screwChatSessions.getSession(sessionId);
    return { sessionId, enabled: session?.autoContinue === true };
  }

  /**
   * Called by the task state transition hook for Web sessions. User-initiated
   * pauses do not trigger continuation; engine pauses and all terminal
   * transitions do. The marker is coalesced per session and has no turn cap.
   */
  onTaskTransition(taskId: string, action: string, actor = 'operator'): void {
    if (this.disposed) return;
    if (!['pause', 'complete', 'fail', 'cancel'].includes(action)) return;
    if (action === 'pause' && actor === 'operator') return;
    const session = this.host.screwChatSessions.getSessionByTaskId(taskId);
    if (session === undefined || session.status !== 'open' || !session.autoContinue) return;
    if (!this.host.screwChatSessions.markAutoContinueTrigger(session.id)) return;
    this.host.screwStore.afterCommit(() => this.scheduleAutoCheck(session.id));
  }

  private scheduleAutoCheck(sessionId: string): void {
    if (this.disposed) return;
    setImmediate(() => {
      if (!this.disposed) this.maybeAutoContinue(sessionId);
    });
  }

  private maybeAutoContinue(sessionId: string): void {
    if (this.disposed) return;
    const session = this.host.screwChatSessions.getSession(sessionId);
    if (
      session === undefined ||
      session.status !== 'open' ||
      !session.autoContinue ||
      !session.autoContinuePending
    )
      return;
    if (this.getActiveTurn(sessionId) !== null || this.hasActiveRun(sessionId)) return;
    if (this.sessionHasActiveTask(sessionId)) return;
    this.enqueueAutoTurn(session);
  }

  private hasActiveRun(sessionId: string): boolean {
    for (const state of this.active.values()) {
      if (state.sessionId === sessionId) return true;
    }
    return false;
  }

  private sessionHasActiveTask(sessionId: string): boolean {
    return (
      this.host.screwStore.database
        .prepare(
          `SELECT 1 AS found
           FROM chat_session_tasks st
           JOIN tasks t ON t.id = st.task_id
           WHERE st.session_id = ? AND t.status IN ('active', 'closing')
           LIMIT 1`,
        )
        .get(sessionId) !== undefined
    );
  }

  private enqueueAutoTurn(session: ChatSessionRecord): void {
    const now = new Date().toISOString();
    const turnId = newId('turn');
    const turn = this.host.screwStore.transaction((): TurnRow => {
      const prompt = this.insertMessage({
        sessionId: session.id,
        turnId,
        role: 'system',
        text: AUTO_CONTINUE_PROMPT,
        taskId: null,
        state: 'complete',
        replyTo: null,
        attachments: [],
        links: [],
        now,
      });
      const assistant = this.insertMessage({
        sessionId: session.id,
        turnId,
        role: 'assistant',
        text: '',
        taskId: null,
        state: 'streaming',
        replyTo: null,
        attachments: [],
        links: [],
        now,
      });
      this.host.screwStore.database
        .prepare(
          `INSERT INTO chat_turns
            (turn_id, session_id, task_id, user_message_id, assistant_message_id,
             attempt, status, reason, retryable, version, retry_of, created_at, updated_at)
           VALUES (?, ?, NULL, ?, ?, 1, 'queued', NULL, 0, 1, NULL, ?, ?)`,
        )
        .run(turnId, session.id, prompt.message_uid, assistant.message_uid, now, now);
      this.host.screwStore.database
        .prepare(
          'UPDATE chat_sessions SET version = version + 1, updated_at = ?, last_activity_at = ? WHERE id = ?',
        )
        .run(now, now, session.id);
      const created = this.getTurnRow(turnId) as TurnRow;
      this.appendTurnEvent(created, 'turn.started');
      this.emitMessage('user.message', created, prompt);
      return created;
    });
    this.autoTurns.set(turnId, {
      sessionId: session.id,
      generation: session.autoContinueGeneration,
    });
    this.schedule(turn.turn_id);
  }

  private onTurnSettled(turnId: string): void {
    const auto = this.autoTurns.get(turnId);
    if (auto !== undefined) {
      this.autoTurns.delete(turnId);
      this.host.screwChatSessions.clearAutoContinueTrigger(auto.sessionId, auto.generation);
    }
    const row = this.getTurnRow(turnId);
    if (row === undefined) return;
    const session = this.host.screwChatSessions.getSession(row.session_id);
    if (session !== undefined && session.autoContinue && session.autoContinuePending) {
      this.scheduleAutoCheck(row.session_id);
    }
  }

  private cancelAutoTurns(sessionId: string): void {
    for (const [turnId, auto] of [...this.autoTurns]) {
      if (auto.sessionId !== sessionId) continue;
      const row = this.getTurnRow(turnId);
      if (
        row === undefined ||
        row.status === 'completed' ||
        row.status === 'failed' ||
        row.status === 'stopped' ||
        row.status === 'interrupted'
      )
        continue;
      const active = this.active.get(turnId);
      if (active !== undefined) active.stopRequested = true;
      this.finalizeTurn(turnId, 'stopped', '自动续跑已关闭');
      active?.controller.abort();
    }
  }

  private insertMessage(input: {
    sessionId: string;
    turnId: string;
    role: WebMessageView['role'];
    text: string;
    taskId: string | null;
    state: WebMessageView['state'];
    replyTo: string | null;
    attachments: string[];
    links: unknown[];
    now: string;
  }): MessageRow {
    const db = this.host.screwStore.database;
    const messageId = newId('msg');
    const max = db
      .prepare('SELECT COALESCE(MAX(session_sequence), 0) + 1 AS next, COALESCE(MAX(seq), 0) + 1 AS seq FROM chat_messages WHERE session_id = ?')
      .get(input.sessionId) as { next: number; seq: number };
    const result = db
      .prepare(
        `INSERT INTO chat_messages
          (session_id, turn_id, seq, role, content_json, created_at,
           message_uid, session_sequence, task_id, state, last_index, reply_to,
           citations_json, attachments_json, links_json, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, '[]', ?, ?, 1)`,
      )
      .run(
        input.sessionId,
        input.turnId,
        max.seq,
        input.role,
        JSON.stringify({ text: input.text }),
        input.now,
        messageId,
        max.next,
        input.taskId,
        input.state,
        input.replyTo,
        JSON.stringify(input.attachments),
        JSON.stringify(input.links),
      );
    void result;
    return this.getMessageRow(messageId) as MessageRow;
  }

  private appendTurnEvent(
    row: TurnRow,
    type: 'turn.started' | 'turn.finished',
  ): void {
    this.emitTurn(row, type, row.session_id);
  }

  private emitTurn(row: TurnRow, type: 'turn.started' | 'turn.finished', sessionId: string): void {
    this.host.screwEvents.append({
      type,
      sessionId,
      taskId: row.task_id,
      turnId: row.turn_id,
      payload: this.presentTurn(row) as unknown as JsonValue,
    });
  }

  private emitMessage(
    type: 'user.message' | 'assistant.message',
    turn: TurnRow,
    message: MessageRow,
  ): void {
    this.host.screwEvents.append({
      type,
      sessionId: turn.session_id,
      taskId: turn.task_id,
      turnId: turn.turn_id,
      payload: this.presentMessage(message) as unknown as JsonValue,
    });
  }

  private emitDelta(turn: TurnRow, message: MessageRow, index: number, text: string): void {
    this.host.screwEvents.append({
      type: 'assistant.delta',
      sessionId: turn.session_id,
      taskId: turn.task_id,
      turnId: turn.turn_id,
      payload: { messageId: message.message_uid, index, text } as unknown as JsonValue,
    });
  }

  private idempotent<T>(
    scopeKey: string,
    requestHash: string,
    make: () => { statusCode: number; body: T },
  ): { statusCode: number; body: T } {
    const existing = this.host.screwIdempotency.lookup(scopeKey, requestHash);
    if (existing.kind === 'conflict') throw webIdempotencyConflict();
    if (existing.kind === 'replay') {
      return { statusCode: existing.record.statusCode, body: existing.record.response as unknown as T };
    }
    return this.host.screwStore.transaction(() => {
      const second = this.host.screwIdempotency.lookup(scopeKey, requestHash);
      if (second.kind === 'conflict') throw webIdempotencyConflict();
      if (second.kind === 'replay') {
        return { statusCode: second.record.statusCode, body: second.record.response as unknown as T };
      }
      const result = make();
      this.host.screwIdempotency.save({
        scopeKey,
        requestHash,
        statusCode: result.statusCode,
        response: result.body as unknown as JsonValue,
      });
      return result;
    });
  }

  sendMessage(
    sessionId: string,
    input: SendMessageInput,
    idempotencyKey: string,
  ): WebTurnView {
    const scope = `POST /api/sessions/${sessionId}/messages|${idempotencyKey}`;
    const hash = webRequestHash(input);
    const result = this.idempotent(scope, hash, () => {
      const session = this.host.screwChatSessions.getSession(sessionId);
      if (session === undefined) throw webNotFound(`Session not found: ${sessionId}`);
      if (session.status !== 'open') {
        throw new WebApplicationError(422, 'REFERENCE_INVALID', '会话已归档，不能发送消息');
      }
      if (session.loopMode !== 'single') {
        throw new WebApplicationError(422, 'POLICY_UNSUPPORTED', 'Web 首版仅支持 single 会话回复');
      }
      const text = input.text.trim();
      if (text.length < 1 || text.length > 1800) {
        throw new WebApplicationError(422, 'VALIDATION_FAILED', '消息必须为 1..1800 个字符', {
          fields: [{ field: 'text', reason: '消息必须为 1..1800 个字符' }],
        });
      }
      if (input.taskId !== null && !this.sessionHasTask(sessionId, input.taskId)) {
        throw webReferenceInvalid('taskId', '任务不属于当前会话');
      }
      const active = this.getActiveTurn(sessionId);
      if (active !== null) {
        throw new WebApplicationError(409, 'TURN_BUSY', '当前会话已有活动回复', {
          extras: { activeTurnId: active.turnId },
        });
      }
      if (input.replyTo !== undefined) {
        const reply = this.getMessageRow(input.replyTo);
        if (reply === undefined || reply.session_id !== sessionId || (reply.task_id ?? null) !== input.taskId) {
          throw webReferenceInvalid('replyTo', '回复的原消息不属于当前会话或相同目标');
        }
      }
      for (const attachmentId of input.attachmentIds ?? []) {
        const artifact = this.host.screwStore.database
          .prepare('SELECT session_id FROM artifacts WHERE id = ?')
          .get(attachmentId) as { session_id: string } | undefined;
        if (artifact === undefined || artifact.session_id !== sessionId) {
          throw webReferenceInvalid('attachmentIds', `附件不属于当前会话：${attachmentId}`);
        }
      }
      const now = new Date().toISOString();
      const turnId = newId('turn');
      const user = this.insertMessage({
        sessionId,
        turnId,
        role: 'user',
        text,
        taskId: input.taskId,
        state: 'complete',
        replyTo: input.replyTo ?? null,
        attachments: input.attachmentIds ?? [],
        links: input.taskId === null ? [] : [{ type: 'task', id: input.taskId, label: input.taskId }],
        now,
      });
      const assistant = this.insertMessage({
        sessionId,
        turnId,
        role: 'assistant',
        text: '',
        taskId: input.taskId,
        state: 'streaming',
        replyTo: null,
        attachments: [],
        links: [],
        now,
      });
      this.host.screwStore.database
        .prepare(
          `INSERT INTO chat_turns
            (turn_id, session_id, task_id, user_message_id, assistant_message_id,
             attempt, status, reason, retryable, version, retry_of, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, 'queued', NULL, 0, 1, NULL, ?, ?)`,
        )
        .run(turnId, sessionId, input.taskId, user.message_uid, assistant.message_uid, now, now);
      this.host.screwStore.database
        .prepare('UPDATE chat_sessions SET version = version + 1, updated_at = ?, last_activity_at = ? WHERE id = ?')
        .run(now, now, sessionId);
      const turn = this.getTurnRow(turnId) as TurnRow;
      this.appendTurnEvent(turn, 'turn.started');
      this.emitMessage('user.message', turn, user);
      this.schedule(turnId);
      return { statusCode: 202, body: this.presentTurn(turn) };
    });
    return result.body;
  }

  private sessionHasTask(sessionId: string, taskId: string): boolean {
    return (
      this.host.screwStore.database
        .prepare('SELECT 1 AS found FROM chat_session_tasks WHERE session_id = ? AND task_id = ?')
        .get(sessionId, taskId) !== undefined
    );
  }

  private schedule(turnId: string): void {
    if (this.disposed) return;
    setImmediate(() => {
      if (this.disposed) return;
      void this.runTurn(turnId)
        .catch((error: unknown) => {
          if (!this.disposed) this.failBackground(turnId, error);
        })
        .finally(() => {
          if (this.disposed) {
            this.autoTurns.delete(turnId);
            return;
          }
          this.onTurnSettled(turnId);
        });
    });
  }

  private failBackground(turnId: string, error: unknown): void {
    const row = this.getTurnRow(turnId);
    if (row === undefined) return;
    if (row.status === 'queued' || row.status === 'streaming') {
      this.finalizeTurn(turnId, 'failed', error instanceof Error ? error.message : String(error));
    }
  }

  private async runTurn(turnId: string): Promise<void> {
    let row = this.getTurnRow(turnId);
    if (row === undefined) return;
    if (row.status !== 'queued') return;
    const controller = new AbortController();
    const active: ActiveRun = {
      controller,
      stopRequested: false,
      finished: false,
      sessionId: row.session_id,
    };
    this.active.set(turnId, active);
    if (this.host.screwChatSessions.getSession(row.session_id) === undefined) return;
    this.host.screwStore.database
      .prepare(
        `UPDATE chat_turns SET status = 'streaming', version = version + 1, updated_at = ? WHERE turn_id = ? AND status = 'queued'`,
      )
      .run(new Date().toISOString(), turnId);
    row = this.getTurnRow(turnId) as TurnRow;
    this.appendTurnEvent(row, 'turn.started');
    const userMessage = this.getMessageRow(row.user_message_id);
    const prompt = userMessage === undefined ? '' : messageText(userMessage.content_json);
    let renewal: NodeJS.Timeout | undefined;
    let finalText: string | undefined;
    try {
      renewal = setInterval(() => {
        this.host.screwChatSessions.renewTurn(row!.session_id, turnId, 120_000);
      }, 30_000);
      renewal.unref?.();
      for await (const event of this.host.screwOperator.send(row.session_id, prompt, {
        signal: controller.signal,
        turnId,
        persistMessages: false,
      })) {
        this.handleTurnEvent(turnId, event);
        if (event.type === 'assistant.delta') finalText = (finalText ?? '') + event.text;
        if (event.type === 'assistant.message') finalText = event.text;
      }
      const final = this.getTurnRow(turnId);
      if (final !== undefined && (final.status === 'streaming' || final.status === 'queued')) {
        const reason = final.reason;
        const stopped = active.stopRequested;
        this.finalizeTurn(
          turnId,
          stopped ? 'stopped' : 'completed',
          stopped ? reason ?? '已手动停止' : null,
          finalText,
        );
      }
    } catch (error) {
      const current = this.getTurnRow(turnId);
      if (current !== undefined && (current.status === 'streaming' || current.status === 'queued')) {
        this.finalizeTurn(
          turnId,
          active.stopRequested ? 'stopped' : 'failed',
          active.stopRequested ? '已手动停止' : error instanceof Error ? error.message : String(error),
          finalText,
        );
      }
    } finally {
      if (renewal !== undefined) clearInterval(renewal);
      this.host.screwChatSessions.releaseTurn(row.session_id, turnId);
      active.finished = true;
      this.active.delete(turnId);
    }
  }

  private handleTurnEvent(turnId: string, event: ChatTurnEvent): void {
    const turn = this.getTurnRow(turnId);
    if (turn === undefined) return;
    // stopTurn() finalizes the Turn immediately, then aborts the runtime. A
    // model/runtime may still deliver an already-queued delta/message/tool
    // event after abort; it must not flip the message back to streaming or
    // append text to a stopped/interrupted/failed turn.
    if (turn.status !== 'queued' && turn.status !== 'streaming') return;
    const db = this.host.screwStore.database;
    const now = new Date().toISOString();
    const assistant = this.getMessageRow(turn.assistant_message_id);
    if (event.type === 'assistant.delta') {
      if (assistant === undefined) return;
      const nextIndex = (assistant.last_index ?? 0) + 1;
      const nextText = messageText(assistant.content_json) + event.text;
      db.prepare(
        `UPDATE chat_messages
         SET content_json = ?, last_index = ?, state = 'streaming', version = version + 1
         WHERE message_uid = ?`,
      ).run(JSON.stringify({ text: nextText }), nextIndex, turn.assistant_message_id);
      this.emitDelta(turn, { ...assistant, content_json: JSON.stringify({ text: nextText }) }, nextIndex, event.text);
      return;
    }
    if (event.type === 'assistant.message') {
      if (assistant === undefined) return;
      db.prepare(
        `UPDATE chat_messages
         SET content_json = ?, state = 'streaming', version = version + 1
         WHERE message_uid = ?`,
      ).run(JSON.stringify({ text: event.text }), turn.assistant_message_id);
      const updated = this.getMessageRow(turn.assistant_message_id);
      if (updated !== undefined) this.emitMessage('assistant.message', turn, updated);
      return;
    }
    if (event.type === 'tool.started' || event.type === 'tool.finished') {
      const base = {
        sessionId: turn.session_id,
        taskId: turn.task_id,
        turnId: turn.turn_id,
      };
      if (event.type === 'tool.started') {
        this.host.screwEvents.append({
          type: 'tool.started',
          ...base,
          payload: {
            stepId: event.callId,
            label: event.name || '工具',
            summary: `正在调用 ${event.name || '工具'}`.slice(0, 500),
          },
        });
      } else {
        this.host.screwEvents.append({
          type: 'tool.finished',
          ...base,
          payload: {
            stepId: event.callId,
            label: event.name || '工具',
            summary: (event.result.content || '工具已返回').slice(0, 500),
            success: event.result.isError !== true,
          },
        });
      }
      return;
    }
    if (event.type === 'turn.finished') {
      const current = this.getTurnRow(turnId);
      if (current === undefined) return;
      if (current.status === 'stopped' || current.status === 'interrupted') {
        return;
      }
      const status = event.status === 'completed' ? 'completed' : event.status === 'aborted' ? 'stopped' : 'failed';
      this.finalizeTurn(turnId, status, event.error ?? (status === 'stopped' ? '已手动停止' : null));
    }
  }

  private finalizeTurn(
    turnId: string,
    status: Exclude<WebTurnView['status'], 'queued' | 'streaming'>,
    reason: string | null,
    finalText?: string,
  ): void {
    this.host.screwStore.transaction((db) => {
      const current = this.getTurnRow(turnId);
      if (current === undefined) return;
      if (current.status !== 'queued' && current.status !== 'streaming') return;
      const now = new Date().toISOString();
      const retryable = status === 'stopped' || status === 'interrupted' || status === 'failed' ? 1 : 0;
      db.prepare(
        `UPDATE chat_turns
         SET status = ?, reason = ?, retryable = ?, version = version + 1, updated_at = ?
         WHERE turn_id = ?`,
      ).run(status, reason, retryable, now, turnId);
      const assistant = this.getMessageRow(current.assistant_message_id);
      const messageState =
        status === 'completed' ? 'complete' : status === 'stopped' ? 'stopped' : status === 'interrupted' ? 'interrupted' : 'failed';
      if (assistant !== undefined) {
        db.prepare(
          `UPDATE chat_messages
           SET state = ?, content_json = ?, version = version + 1
           WHERE message_uid = ?`,
        ).run(
          messageState,
          JSON.stringify({ text: finalText ?? messageText(assistant.content_json) }),
          current.assistant_message_id,
        );
      }
      db.prepare('UPDATE chat_sessions SET version = version + 1, last_activity_at = ?, updated_at = ? WHERE id = ?')
        .run(now, now, current.session_id);
      const updated = this.getTurnRow(turnId) as TurnRow;
      this.appendTurnEvent(updated, 'turn.finished');
    });
  }

  stopTurn(sessionId: string, turnId: string, idempotencyKey: string): WebTurnView {
    const scope = `POST /api/sessions/${sessionId}/turns/${turnId}/stop|${idempotencyKey}`;
    const result = this.idempotent(scope, webRequestHash({}), () => {
      const row = this.getTurnRow(turnId);
      if (row === undefined || row.session_id !== sessionId) throw webNotFound(`Turn not found: ${turnId}`);
      if (row.status === 'completed' || row.status === 'failed' || row.status === 'interrupted') {
        return { statusCode: 200, body: this.presentTurn(row) };
      }
      if (row.status === 'stopped') return { statusCode: 200, body: this.presentTurn(row) };
      const active = this.active.get(turnId);
      if (active !== undefined) active.stopRequested = true;
      this.finalizeTurn(turnId, 'stopped', '已手动停止');
      active?.controller.abort();
      return { statusCode: 200, body: this.getTurn(sessionId, turnId) };
    });
    return result.body;
  }

  retryTurn(sessionId: string, turnId: string, idempotencyKey: string): WebTurnView {
    const scope = `POST /api/sessions/${sessionId}/turns/${turnId}/retry|${idempotencyKey}`;
    const result = this.idempotent(scope, webRequestHash({}), () => {
      const original = this.getTurnRow(turnId);
      if (original === undefined || original.session_id !== sessionId) throw webNotFound(`Turn not found: ${turnId}`);
      if (!['stopped', 'failed', 'interrupted'].includes(original.status) || original.retryable === 0) {
        throw new WebApplicationError(409, 'STATE_CHANGED', '当前回复不能重试');
      }
      if (this.getActiveTurn(sessionId) !== null) {
        throw new WebApplicationError(409, 'TURN_BUSY', '当前会话已有活动回复', {
          extras: { activeTurnId: this.getActiveTurn(sessionId)?.turnId },
        });
      }
      const user = this.getMessageRow(original.user_message_id);
      if (user === undefined) throw webNotFound('原用户消息不存在');
      const now = new Date().toISOString();
      const newTurnId = newId('turn');
      const assistant = this.insertMessage({
        sessionId,
        turnId: newTurnId,
        role: 'assistant',
        text: '',
        taskId: original.task_id,
        state: 'streaming',
        replyTo: null,
        attachments: [],
        links: [],
        now,
      });
      this.host.screwStore.database
        .prepare(
          `INSERT INTO chat_turns
            (turn_id, session_id, task_id, user_message_id, assistant_message_id,
             attempt, status, reason, retryable, version, retry_of, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'queued', NULL, 0, 1, ?, ?, ?)`,
        )
        .run(
          newTurnId,
          sessionId,
          original.task_id,
          original.user_message_id,
          assistant.message_uid,
          original.attempt + 1,
          original.turn_id,
          now,
          now,
        );
      const turn = this.getTurnRow(newTurnId) as TurnRow;
      this.appendTurnEvent(turn, 'turn.started');
      this.schedule(newTurnId);
      return { statusCode: 202, body: this.presentTurn(turn) };
    });
    return result.body;
  }

  listMessages(
    sessionId: string,
    query: {
      scope?: 'all' | 'session' | 'task';
      taskId?: string;
      limit?: number;
      offset?: number;
    },
  ): { items: WebMessageView[]; total: number } {
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw webNotFound(`Session not found: ${sessionId}`);
    }
    const db = this.host.screwStore.database;
    const scope = query.scope ?? 'all';
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const where = ['session_id = ?'];
    const params: Array<string | number> = [sessionId];
    if (scope === 'task') {
      where.push('task_id = ?');
      params.push(query.taskId ?? '');
    } else if (scope === 'session') {
      where.push('task_id IS NULL');
    }
    const sqlWhere = `WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS count FROM chat_messages ${sqlWhere}`).get(...params) as {
      count: number;
    };
    const rows = db
      .prepare(
        `SELECT * FROM chat_messages ${sqlWhere}
         ORDER BY COALESCE(session_sequence, id) DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as MessageRow[];
    return { items: rows.reverse().map((row) => this.presentMessage(row)), total: total.count };
  }

  getSessionDetailExtended(sessionId: string): {
    session: SessionView;
    tasks: TaskView[];
    activeTurn: WebTurnView | null;
    attachmentCount: number;
  } {
    const base = this.host.screwWebBatchB.getSessionDetail(sessionId);
    return { ...base, activeTurn: this.getActiveTurn(sessionId) };
  }
}

export const WebM3Plugin: Plugin.Object<undefined> = {
  name: 'screw-web-m3',
  inject: [
    'screwStore',
    'screwChatSessions',
    'screwOperator',
    'screwEvents',
    'screwIdempotency',
    'screwWebBatchB',
  ],
  async apply(ctx: Context): Promise<void> {
    const service = new WebM3Service(ctx);
    ctx.effect(() => () => service.dispose());
    await service.start();
  },
};
