import type { DatabaseSync } from 'node:sqlite';
import type {
  ChatBudgetEnvelope,
  ChatBudgetState,
  ChatApprovalMode,
  ChatLoopMode,
  ChatMessageRecord,
  ChatSessionRecord,
  ChatSessionStatus,
  ChatToolCallRecord,
  JsonObject,
  JsonValue,
} from '@screwllum/core';

interface ChatSessionRow {
  id: string;
  title: string | null;
  status: ChatSessionStatus;
  pinned: number;
  version: number;
  engagement_id: string | null;
  task_id: string | null;
  active_task_id: string | null;
  pi_session_file: string | null;
  model: string | null;
  approval_mode: ChatApprovalMode;
  loop_mode: ChatLoopMode;
  max_loop_iterations: number;
  auto_continue: number;
  auto_continue_pending: number;
  auto_continue_generation: number;
  budget_envelope_json: string;
  budget_state_json: string;
  active_turn_id: string | null;
  turn_lease_expires_at: string | null;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
  archived_at: string | null;
}

interface ChatMessageRow {
  id: number;
  session_id: string;
  turn_id: string;
  seq: number;
  role: ChatMessageRecord['role'];
  content_json: string;
  created_at: string;
}

interface ChatToolCallRow {
  id: string;
  session_id: string;
  turn_id: string;
  call_id: string;
  tool_name: string;
  arguments_json: string;
  result_json: string | null;
  is_error: number | null;
  status: ChatToolCallRecord['status'];
  started_at: string;
  finished_at: string | null;
}

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

export class ChatSessionRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(record: ChatSessionRecord): void {
    this.db
      .prepare(
        `INSERT INTO chat_sessions
          (id, title, status, pinned, version, engagement_id, task_id, active_task_id, pi_session_file, model,
           approval_mode, loop_mode, max_loop_iterations,
           auto_continue, auto_continue_pending, auto_continue_generation,
           budget_envelope_json, budget_state_json, active_turn_id,
           turn_lease_expires_at, created_at, updated_at, last_activity_at, archived_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.title,
        record.status,
        record.pinned ? 1 : 0,
        record.version,
        record.engagementId,
        record.taskId,
        record.activeTaskId,
        record.piSessionFile,
        record.model,
        record.approvalMode,
        record.loopMode,
        record.maxLoopIterations,
        record.autoContinue ? 1 : 0,
        record.autoContinuePending ? 1 : 0,
        record.autoContinueGeneration,
        JSON.stringify(record.budgetEnvelope),
        JSON.stringify(record.budgetState),
        record.activeTurnId,
        record.turnLeaseExpiresAt,
        record.createdAt,
        record.updatedAt,
        record.lastActivityAt,
        record.archivedAt,
      );
  }

  updateAutoContinue(id: string, enabled: boolean, updatedAt: string): ChatSessionRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET auto_continue = ?, auto_continue_pending = 0,
             version = version + 1, updated_at = ?, last_activity_at = ?
         WHERE id = ? AND status = 'open' AND auto_continue != ?`,
      )
      .run(enabled ? 1 : 0, updatedAt, updatedAt, id, enabled ? 1 : 0);
    return result.changes === 0 ? undefined : this.get(id);
  }

  markAutoContinueTrigger(id: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET auto_continue_pending = 1,
             auto_continue_generation = auto_continue_generation + 1
         WHERE id = ? AND status = 'open' AND auto_continue = 1`,
      )
      .run(id);
    return result.changes > 0;
  }

  clearAutoContinueTrigger(id: string, generation: number): void {
    this.db
      .prepare(
        `UPDATE chat_sessions
         SET auto_continue_pending = 0
         WHERE id = ? AND auto_continue = 1 AND auto_continue_generation = ?`,
      )
      .run(id, generation);
  }

  get(id: string): ChatSessionRecord | undefined {
    const row = this.db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(id) as
      | ChatSessionRow
      | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  getByTaskId(taskId: string): ChatSessionRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT cs.* FROM chat_sessions cs
         JOIN chat_session_tasks cst ON cst.session_id = cs.id
         WHERE cst.task_id = ?`,
      )
      .get(taskId) as ChatSessionRow | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  list(): ChatSessionRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_sessions ORDER BY rowid DESC')
      .all() as unknown as ChatSessionRow[];
    return rows.map((row) => this.map(row));
  }

  latestOpen(): ChatSessionRecord | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM chat_sessions WHERE status = 'open' ORDER BY last_activity_at DESC, rowid DESC LIMIT 1",
      )
      .get() as ChatSessionRow | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  bindEngagement(id: string, engagementId: string, updatedAt: string): ChatSessionRecord | undefined {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO chat_session_engagements (session_id, engagement_id, created_at)
         VALUES (?, ?, ?)`,
      )
      .run(id, engagementId, updatedAt);
    this.db
      .prepare(
        `UPDATE chat_sessions
         SET engagement_id = COALESCE(engagement_id, ?),
             updated_at = ?, last_activity_at = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(engagementId, updatedAt, updatedAt, id);
    return this.get(id);
  }

  bindTask(
    id: string,
    engagementId: string,
    taskId: string,
    title: string | null,
    updatedAt: string,
  ): ChatSessionRecord | undefined {
    this.db
      .prepare(
        `INSERT INTO chat_session_tasks (session_id, task_id, created_at)
         VALUES (?, ?, ?)`,
      )
      .run(id, taskId, updatedAt);
    this.db
      .prepare(
        `UPDATE chat_sessions
         SET task_id = COALESCE(task_id, ?),
             active_task_id = ?,
             title = COALESCE(title, ?),
             updated_at = ?, last_activity_at = ?, version = version + 1
         WHERE id = ? AND status = 'open'`,
      )
      .run(taskId, taskId, title, updatedAt, updatedAt, id);
    return this.get(id);
  }

  listEngagementIds(sessionId: string): string[] {
    const rows = this.db
      .prepare(
        'SELECT engagement_id FROM chat_session_engagements WHERE session_id = ? ORDER BY rowid ASC',
      )
      .all(sessionId) as Array<{ engagement_id: string }>;
    return rows.map((row) => row.engagement_id);
  }

  listTaskIds(sessionId: string): string[] {
    const rows = this.db
      .prepare('SELECT task_id FROM chat_session_tasks WHERE session_id = ? ORDER BY rowid ASC')
      .all(sessionId) as Array<{ task_id: string }>;
    return rows.map((row) => row.task_id);
  }

  setActiveTask(id: string, taskId: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE chat_sessions
         SET active_task_id = ?, updated_at = ?, last_activity_at = ?, version = version + 1
         WHERE id = ? AND status = 'open'`,
      )
      .run(taskId, updatedAt, updatedAt, id);
  }

  setPiSessionFile(id: string, path: string, updatedAt: string): ChatSessionRecord | undefined {
    const result = this.db
      .prepare('UPDATE chat_sessions SET pi_session_file = ?, updated_at = ? WHERE id = ?')
      .run(path, updatedAt, id);
    return result.changes === 0 ? undefined : this.get(id);
  }

  setModel(id: string, model: string, updatedAt: string): ChatSessionRecord | undefined {
    const result = this.db
      .prepare('UPDATE chat_sessions SET model = ?, updated_at = ? WHERE id = ?')
      .run(model, updatedAt, id);
    return result.changes === 0 ? undefined : this.get(id);
  }

  updatePolicy(
    id: string,
    policy: { approvalMode: ChatApprovalMode; loopMode: ChatLoopMode; maxLoopIterations: number },
    updatedAt: string,
  ): ChatSessionRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET approval_mode = ?, loop_mode = ?, max_loop_iterations = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        policy.approvalMode,
        policy.loopMode,
        policy.maxLoopIterations,
        updatedAt,
        id,
      );
    return result.changes === 0 ? undefined : this.get(id);
  }

  updateBudget(
    id: string,
    envelope: ChatBudgetEnvelope,
    state: ChatBudgetState,
    updatedAt: string,
  ): ChatSessionRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET budget_envelope_json = ?, budget_state_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(JSON.stringify(envelope), JSON.stringify(state), updatedAt, id);
    return result.changes === 0 ? undefined : this.get(id);
  }

  archive(id: string, archivedAt: string): ChatSessionRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET status = 'archived', archived_at = ?, updated_at = ?
         WHERE id = ? AND status = 'open'`,
      )
      .run(archivedAt, archivedAt, id);
    return result.changes === 0 ? undefined : this.get(id);
  }

  acquireTurn(id: string, turnId: string, now: string, expiresAt: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET active_turn_id = ?, turn_lease_expires_at = ?, updated_at = ?
         WHERE id = ? AND status = 'open'
           AND (active_turn_id IS NULL OR turn_lease_expires_at IS NULL OR turn_lease_expires_at <= ?)`,
      )
      .run(turnId, expiresAt, now, id, now);
    return result.changes > 0;
  }

  releaseTurn(id: string, turnId: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE chat_sessions
         SET active_turn_id = NULL, turn_lease_expires_at = NULL, updated_at = ?
         WHERE id = ? AND active_turn_id = ?`,
      )
      .run(updatedAt, id, turnId);
  }

  renewTurn(id: string, turnId: string, expiresAt: string, updatedAt: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE chat_sessions
         SET turn_lease_expires_at = ?, updated_at = ?
         WHERE id = ? AND active_turn_id = ? AND status = 'open'`,
      )
      .run(expiresAt, updatedAt, id, turnId);
    return result.changes > 0;
  }

  touch(id: string, updatedAt: string): void {
    this.db
      .prepare('UPDATE chat_sessions SET updated_at = ?, last_activity_at = ? WHERE id = ?')
      .run(updatedAt, updatedAt, id);
  }

  private map(row: ChatSessionRow): ChatSessionRecord {
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      pinned: row.pinned !== 0,
      version: Math.max(1, row.version),
      engagementId: row.engagement_id,
      taskId: row.task_id,
      activeTaskId: row.active_task_id,
      piSessionFile: row.pi_session_file,
      model: row.model,
      approvalMode: row.approval_mode,
      loopMode: row.loop_mode,
      maxLoopIterations: row.max_loop_iterations,
      autoContinue: row.auto_continue === 1,
      autoContinuePending: row.auto_continue_pending === 1,
      autoContinueGeneration: row.auto_continue_generation,
      budgetEnvelope: parseJson<ChatBudgetEnvelope>(row.budget_envelope_json),
      budgetState: parseJson<ChatBudgetState>(row.budget_state_json),
      activeTurnId: row.active_turn_id,
      turnLeaseExpiresAt: row.turn_lease_expires_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastActivityAt: row.last_activity_at,
      archivedAt: row.archived_at,
    };
  }
}

export class ChatMessageRepository {
  constructor(private readonly db: DatabaseSync) {}

  append(
    sessionId: string,
    turnId: string,
    role: ChatMessageRecord['role'],
    content: JsonValue,
    createdAt: string,
  ): ChatMessageRecord {
    const row = this.db
      .prepare(
        'SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM chat_messages WHERE session_id = ? AND turn_id = ?',
      )
      .get(sessionId, turnId) as { seq: number };
    const seq = row.seq;
    const result = this.db
      .prepare(
        `INSERT INTO chat_messages (session_id, turn_id, seq, role, content_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(sessionId, turnId, seq, role, JSON.stringify(content), createdAt);
    const id = Number(result.lastInsertRowid);
    this.db
      .prepare(
        'UPDATE chat_messages SET message_uid = ?, session_sequence = ? WHERE id = ? AND message_uid IS NULL',
      )
      .run(`msg_${id}`, id, id);
    return {
      id,
      sessionId,
      turnId,
      seq,
      role,
      content,
      createdAt,
    };
  }

  list(sessionId: string): ChatMessageRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC')
      .all(sessionId) as unknown as ChatMessageRow[];
    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      turnId: row.turn_id,
      seq: row.seq,
      role: row.role,
      content: parseJson<JsonValue>(row.content_json),
      createdAt: row.created_at,
    }));
  }
}

export class ChatToolCallRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(record: ChatToolCallRecord): void {
    this.db
      .prepare(
        `INSERT INTO chat_tool_calls
          (id, session_id, turn_id, call_id, tool_name, arguments_json,
           result_json, is_error, status, started_at, finished_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'running', ?, NULL)`,
      )
      .run(
        record.id,
        record.sessionId,
        record.turnId,
        record.callId,
        record.toolName,
        JSON.stringify(record.arguments),
        record.startedAt,
      );
  }

  finish(
    sessionId: string,
    turnId: string,
    callId: string,
    result: JsonValue,
    isError: boolean,
    status: ChatToolCallRecord['status'],
    finishedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE chat_tool_calls
         SET result_json = ?, is_error = ?, status = ?, finished_at = ?
         WHERE session_id = ? AND turn_id = ? AND call_id = ?`,
      )
      .run(JSON.stringify(result), isError ? 1 : 0, status, finishedAt, sessionId, turnId, callId);
  }

  list(sessionId: string, turnId?: string): ChatToolCallRecord[] {
    const rows = (
      turnId === undefined
        ? this.db
            .prepare('SELECT * FROM chat_tool_calls WHERE session_id = ? ORDER BY rowid ASC')
            .all(sessionId)
        : this.db
            .prepare(
              'SELECT * FROM chat_tool_calls WHERE session_id = ? AND turn_id = ? ORDER BY rowid ASC',
            )
            .all(sessionId, turnId)
    ) as unknown as ChatToolCallRow[];
    return rows.map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      turnId: row.turn_id,
      callId: row.call_id,
      toolName: row.tool_name,
      arguments: parseJson<JsonObject>(row.arguments_json),
      result: row.result_json === null ? null : parseJson<JsonValue>(row.result_json),
      isError: row.is_error === null ? null : row.is_error === 1,
      status: row.status,
      startedAt: row.started_at,
      finishedAt: row.finished_at,
    }));
  }
}

interface ChatTaskBudgetRow {
  task_id: string;
  allocated_turns: number;
  allocated_tool_calls: number;
  topups: number;
}

export class ChatTaskBudgetRepository {
  constructor(private readonly db: DatabaseSync) {}

  get(taskId: string): ChatBudgetState | undefined {
    const row = this.db
      .prepare('SELECT * FROM chat_task_budgets WHERE task_id = ?')
      .get(taskId) as ChatTaskBudgetRow | undefined;
    return row === undefined
      ? undefined
      : {
          allocatedTurns: row.allocated_turns,
          allocatedToolCalls: row.allocated_tool_calls,
          topups: row.topups,
        };
  }

  put(taskId: string, state: ChatBudgetState): void {
    this.db
      .prepare(
        `INSERT INTO chat_task_budgets
          (task_id, allocated_turns, allocated_tool_calls, topups)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           allocated_turns = excluded.allocated_turns,
           allocated_tool_calls = excluded.allocated_tool_calls,
           topups = excluded.topups`,
      )
      .run(taskId, state.allocatedTurns, state.allocatedToolCalls, state.topups);
  }
}
