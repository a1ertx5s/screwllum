import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  TASK_KINDS,
  type JsonValue,
  type TaskKind,
  type TaskStatus,
} from '@screwllum/core';
import type { TaskRowForView, TaskView, SessionView } from './web-presenters.js';
import { presentSession, presentTask } from './web-presenters.js';
import {
  compileBusinessEngagement,
  presentBusinessEngagement,
  snapshotEngagement,
  validateBusinessDates,
  type BusinessEngagementInput,
  type BusinessEngagementRow,
  type EngagementSnapshotView,
  type EngagementView,
} from './web-authorization.js';
import {
  WebApplicationError,
  webIdempotencyConflict,
  webNotFound,
  webReferenceInvalid,
  webStaleOptions,
  webValidationFailed,
} from './web-errors.js';
import type { ResolvedConfigView, SettingsView } from './settings.js';
import type {} from './contracts.js';

const DEFAULT_SESSION_ENVELOPE = {
  maxTotalTurns: 45,
  maxTotalToolCalls: 240,
  maxTopups: 2,
};
export const WEB_BUDGET_BOUNDS = {
  min: { workers: 1, turns: 3, calls: 1 },
  max: { workers: 8, turns: 1000, calls: 10000 },
};
const PREVIEW_MAX_CHARS = 64 * 1024;
const PREVIEW_TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.yaml', '.yml', '.xml', '.csv', '.log',
  '.ini', '.conf', '.ts', '.js', '.mjs', '.cjs', '.tsx', '.jsx', '.py', '.sh',
  '.html', '.htm', '.css', '.sql', '.toml',
]);

function parseWebVersion(value: unknown): number {
  if (typeof value !== 'string' || !/^"[1-9][0-9]*"$/.test(value)) {
    throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 必须是带双引号的十进制正整数', {
      fields: [{ field: 'If-Match', reason: '格式应为 "3"' }],
    });
  }
  return Number(value.slice(1, -1));
}

export interface NewSessionBody {
  title?: string;
  approvalMode?: string;
  loopMode?: string;
  maxLoopIterations?: number;
  budgetEnvelope?: {
    maxTotalTurns?: number;
    maxTotalToolCalls?: number;
    maxTopups?: number;
  };
}

export interface NewTaskBody {
  clientRequestId: string;
  sessionId: string | null;
  sourceMessageId?: string;
  attachmentIds: string[];
  name: string;
  objective: string;
  kind: TaskKind;
  engagementId: string;
  engagementVersion: number;
  defaultsVersion: number;
  overrides?: { budget?: { workers?: number; turns?: number; calls?: number } };
}

export interface AttachmentView {
  attachmentId: string;
  sessionId: string;
  file: { name: string; mediaType: string; bytes: number; sha256: string };
  taskIds: string[];
  createdAt: string;
  version: number;
}

export interface AttachmentQuery {
  taskId?: string;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface TaskListQuery {
  query?: string;
  status?: TaskStatus | 'all';
  engagementId?: string;
  sessionId?: string;
  pendingApproval?: boolean;
  sort?: 'updated_desc' | 'created_desc' | 'name_asc';
  limit?: number;
  offset?: number;
}

export interface TaskDetailView {
  clientRequestId: string;
  task: TaskView;
  objective: string;
  engagement: EngagementSnapshotView;
  config: ResolvedConfigView;
  attachmentIds: string[];
  sourceMessageId: string | null;
  createdAt: string;
  endedAt: string | null;
  endReason: string | null;
  sessionPolicy: {
    approvalMode: 'human' | 'self-approve';
    loopMode: 'single' | 'autonomous';
    maxLoopIterations: number;
    budgetEnvelope: { maxTotalTurns: number; maxTotalToolCalls: number; maxTopups: number };
  };
}

interface TaskRowFull extends TaskRowForView {
  objective: string;
  client_request_id: string | null;
  source_message_id: string | null;
  engagement_version: number | null;
  engagement_snapshot_json: string | null;
  config_json: string | null;
  ended_at: string | null;
  end_reason: string | null;
}

interface ArtifactRow {
  id: string;
  session_id: string;
  task_id: string | null;
  filename: string;
  size: number;
  sha256: string;
  storage_path: string;
  created_at: string;
  media_type: string | null;
  version: number | null;
}

export interface WebMutationResult<T> {
  statusCode: number;
  body: T;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(',')}}`;
}

export function webRequestHash(value: unknown): string {
  return createHash('sha256').update(stableJson(value)).digest('hex');
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function attachmentView(db: DatabaseSync, row: ArtifactRow): AttachmentView {
  const taskRows = db
    .prepare('SELECT task_id FROM artifact_tasks WHERE artifact_id = ? ORDER BY rowid ASC')
    .all(row.id) as Array<{ task_id: string }>;
  return {
    attachmentId: row.id,
    sessionId: row.session_id,
    file: {
      name: row.filename,
      mediaType: row.media_type ?? 'application/octet-stream',
      bytes: row.size,
      sha256: row.sha256,
    },
    taskIds: taskRows.map((task) => task.task_id),
    createdAt: row.created_at,
    version: Math.max(1, row.version ?? 1),
  };
}

function taskCounts(db: DatabaseSync): {
  all: number; draft: number; active: number; paused: number; closing: number;
  completed: number; failed: number; cancelled: number; pendingApproval: number;
} {
  const counts = {
    all: 0, draft: 0, active: 0, paused: 0, closing: 0,
    completed: 0, failed: 0, cancelled: 0, pendingApproval: 0,
  };
  const rows = db.prepare('SELECT status, COUNT(*) AS count FROM tasks GROUP BY status').all() as Array<{
    status: string; count: number;
  }>;
  for (const row of rows) {
    if (row.status in counts) {
      (counts as Record<string, number>)[row.status] = row.count;
      counts.all += row.count;
    }
  }
  const pending = db
    .prepare("SELECT COUNT(DISTINCT task_id) AS count FROM approvals WHERE status = 'pending'")
    .get() as { count: number };
  counts.pendingApproval = pending.count;
  return counts;
}

export class WebBatchBService extends Service {
  constructor(private readonly host: Context) {
    super(host, 'screwWebBatchB');
  }

  private idempotent<T>(
    scopeKey: string,
    requestHash: string,
    make: () => WebMutationResult<T>,
  ): WebMutationResult<T> {
    const existing = this.host.screwIdempotency.lookup(scopeKey, requestHash);
    if (existing.kind === 'conflict') throw webIdempotencyConflict();
    if (existing.kind === 'replay') {
      return {
        statusCode: existing.record.statusCode,
        body: existing.record.response as unknown as T,
      };
    }
    return this.host.screwStore.transaction(() => {
      const second = this.host.screwIdempotency.lookup(scopeKey, requestHash);
      if (second.kind === 'conflict') throw webIdempotencyConflict();
      if (second.kind === 'replay') {
        return {
          statusCode: second.record.statusCode,
          body: second.record.response as unknown as T,
        };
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

  createSession(input: NewSessionBody, idempotencyKey: string): WebMutationResult<SessionView> {
    if (input.approvalMode === 'self-approve' || input.loopMode === 'autonomous') {
      throw new WebApplicationError(422, 'POLICY_UNSUPPORTED', 'Web 首版仅支持 human 与 single', {
        fields: [
          ...(input.approvalMode === 'self-approve'
            ? [{ field: 'approvalMode', reason: '请改用 human' }]
            : []),
          ...(input.loopMode === 'autonomous'
            ? [{ field: 'loopMode', reason: '请改用 single' }]
            : []),
        ],
      });
    }
    return this.idempotent(`POST /api/sessions|${idempotencyKey}`, webRequestHash(input), () => {
      const budgetEnvelope = {
        maxTotalTurns: input.budgetEnvelope?.maxTotalTurns ?? DEFAULT_SESSION_ENVELOPE.maxTotalTurns,
        maxTotalToolCalls: input.budgetEnvelope?.maxTotalToolCalls ?? DEFAULT_SESSION_ENVELOPE.maxTotalToolCalls,
        maxTopups: input.budgetEnvelope?.maxTopups ?? DEFAULT_SESSION_ENVELOPE.maxTopups,
      };
      const record = this.host.screwChatSessions.createSession({
        title: input.title ?? '新会话',
        approvalMode: 'human',
        loopMode: 'single',
        maxLoopIterations: input.maxLoopIterations ?? 8,
        budgetEnvelope,
      });
      const view = presentSession(this.host.screwStore.database, record);
      this.host.screwEvents.append({
        type: 'session.updated',
        sessionId: record.id,
        payload: view as unknown as JsonValue,
      });
      return { statusCode: 201, body: view };
    });
  }

  updateSession(
    sessionId: string,
    input: { title?: string; pinned?: boolean; state?: 'open' | 'archived' },
    ifMatch: unknown,
    idempotencyKey: string,
  ): SessionView {
    const expected = parseWebVersion(ifMatch);
    if (input.title === undefined && input.pinned === undefined && input.state === undefined) {
      throw webValidationFailed([{ field: 'body', reason: '至少需要一项修改' }]);
    }
    if (input.title !== undefined && input.title.trim() === '') {
      throw webValidationFailed([{ field: 'title', reason: '会话标题不能为空' }]);
    }
    const result = this.idempotent(
      `PATCH /api/sessions/${sessionId}|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, input }),
      () => {
        const db = this.host.screwStore.database;
        const current = this.host.screwChatSessions.getSession(sessionId);
        if (current === undefined) throw webNotFound(`Session not found: ${sessionId}`);
        if (current.version !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '会话版本已变化，请重新读取', {
            extras: { currentVersion: current.version },
          });
        }
        const now = new Date().toISOString();
        const title = input.title === undefined ? current.title : input.title.trim();
        const pinned = input.pinned === undefined ? current.pinned : input.pinned;
        const state = input.state === undefined ? current.status : input.state;
        const archivedAt =
          state === 'archived'
            ? current.status === 'archived'
              ? current.archivedAt
              : now
            : null;
        db.prepare(
          `UPDATE chat_sessions
           SET title = ?, pinned = ?, status = ?, archived_at = ?, updated_at = ?, version = version + 1
           WHERE id = ? AND version = ?`,
        ).run(title, pinned ? 1 : 0, state, archivedAt, now, sessionId, expected);
        const updated = this.host.screwChatSessions.getSession(sessionId);
        if (updated === undefined) throw webNotFound(`Session not found: ${sessionId}`);
        const view = presentSession(db, updated);
        this.host.screwEvents.append({
          type: 'session.updated',
          sessionId,
          payload: view as unknown as JsonValue,
        });
        return { statusCode: 200, body: view };
      },
    );
    return result.body;
  }

  bindAttachment(
    sessionId: string,
    attachmentId: string,
    input: { taskIds: string[] },
    ifMatch: unknown,
    idempotencyKey: string,
  ): AttachmentView {
    const expected = parseWebVersion(ifMatch);
    if (new Set(input.taskIds).size !== input.taskIds.length) {
      throw webValidationFailed([{ field: 'taskIds', reason: 'taskIds 不可重复' }]);
    }
    const result = this.idempotent(
      `PUT /api/sessions/${sessionId}/attachments/${attachmentId}/tasks|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, taskIds: input.taskIds }),
      () => {
        const db = this.host.screwStore.database;
        if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
          throw webNotFound(`Session not found: ${sessionId}`);
        }
        const row = this.getArtifactRow(attachmentId);
        if (row === undefined || row.session_id !== sessionId) {
          throw webNotFound(`Attachment not found: ${attachmentId}`);
        }
        const currentVersion = Math.max(1, row.version ?? 1);
        if (currentVersion !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '附件版本已变化，请重新读取', {
            extras: { currentVersion },
          });
        }
        for (const taskId of input.taskIds) {
          if (!this.host.screwChatSessions.sessionHasTask(sessionId, taskId)) {
            throw webReferenceInvalid('taskIds', `任务不属于该会话：${taskId}`);
          }
        }
        const now = new Date().toISOString();
        db.prepare('DELETE FROM artifact_tasks WHERE artifact_id = ?').run(attachmentId);
        const insert = db.prepare(
          'INSERT INTO artifact_tasks (artifact_id, task_id, created_at) VALUES (?, ?, ?)',
        );
        for (const taskId of input.taskIds) insert.run(attachmentId, taskId, now);
        db.prepare(
          'UPDATE artifacts SET task_id = ?, version = COALESCE(version, 1) + 1 WHERE id = ? AND session_id = ?',
        ).run(input.taskIds[0] ?? null, attachmentId, sessionId);
        const updated = this.getArtifactRow(attachmentId);
        if (updated === undefined) throw new Error(`Attachment row missing: ${attachmentId}`);
        const view = attachmentView(db, updated);
        this.host.screwEvents.append({
          type: 'attachment.updated',
          sessionId,
          payload: view as unknown as JsonValue,
        });
        return { statusCode: 200, body: view };
      },
    );
    return result.body;
  }

  getSessionDetail(sessionId: string): {
    session: SessionView;
    tasks: TaskView[];
    activeTurn: null;
    attachmentCount: number;
  } {
    const record = this.host.screwChatSessions.getSession(sessionId);
    if (record === undefined) throw webNotFound(`Session not found: ${sessionId}`);
    const db = this.host.screwStore.database;
    const tasks = this.host.screwChatSessions.listSessionTasks(sessionId).map((task) => {
      const row = this.getTaskRow(task.id);
      if (row === undefined) throw new Error(`Session task row missing: ${task.id}`);
      return presentTask(db, row);
    });
    const attachmentCount = db
      .prepare('SELECT COUNT(*) AS count FROM artifacts WHERE session_id = ?')
      .get(sessionId) as { count: number };
    return {
      session: presentSession(db, record),
      tasks,
      activeTurn: null,
      attachmentCount: attachmentCount.count,
    };
  }

  createEngagement(
    input: BusinessEngagementInput,
    idempotencyKey: string,
  ): WebMutationResult<EngagementView> {
    return this.idempotent(`POST /api/engagements|${idempotencyKey}`, webRequestHash(input), () => {
      validateBusinessDates(input);
      const normalized: BusinessEngagementInput = {
        ...input,
        name: input.name.trim(),
        owner: input.owner.trim(),
        scope: input.scope.trim(),
        exclusions: input.exclusions.map((item) => item.trim()),
        ...(input.target === undefined ? {} : { target: input.target.trim() }),
        ...(input.note === undefined ? {} : { note: input.note.trim() }),
      };
      const missing = [
        ...(normalized.name === '' ? [{ field: 'name', reason: '名称不能为空' }] : []),
        ...(normalized.owner === '' ? [{ field: 'owner', reason: '负责人不能为空' }] : []),
        ...(normalized.scope === '' ? [{ field: 'scope', reason: '范围不能为空' }] : []),
        ...(normalized.exclusions.some((item) => item === '')
          ? [{ field: 'exclusions', reason: '排除项不能为空' }]
          : []),
      ];
      if (missing.length > 0) throw webValidationFailed(missing);
      const created = this.host.screwEngagement.createEngagement(compileBusinessEngagement(normalized));
      const db = this.host.screwStore.database;
      db.prepare(
        `UPDATE engagements
         SET owner = ?, scope = ?, exclusions_json = ?, valid_from = ?, valid_to = ?,
             policy = ?, target = ?, note = ?, enabled = 1, version = 1
         WHERE id = ?`,
      ).run(
        normalized.owner,
        normalized.scope,
        JSON.stringify(normalized.exclusions),
        normalized.validFrom,
        normalized.validTo,
        normalized.policy,
        normalized.target ?? null,
        normalized.note ?? null,
        created.id,
      );
      const row = this.getBusinessEngagementRow(created.id);
      if (row === undefined) throw new Error(`Engagement row missing after create: ${created.id}`);
      this.recordEngagementChange(db, created.id, 'created', 'operator', row.updated_at);
      return { statusCode: 201, body: presentBusinessEngagement(db, row) };
    });
  }

  private recordEngagementChange(
    db: any,
    engagementId: string,
    action: 'created' | 'edited' | 'disabled' | 'enabled',
    actor: string,
    occurredAt: string,
  ): void {
    const row = this.getBusinessEngagementRow(engagementId);
    if (row === undefined) return;
    const snapshot = presentBusinessEngagement(db, row, new Date(occurredAt));
    db.prepare(
      `INSERT OR REPLACE INTO engagement_changes
        (engagement_id, version, action, actor, snapshot_json, occurred_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(engagementId, snapshot.version, action, actor, JSON.stringify(snapshot), occurredAt);
  }

  listEngagements(query: {
    query?: string; status?: 'scheduled' | 'active' | 'expiring' | 'expired' | 'disabled';
    from?: string; to?: string; limit?: number; offset?: number;
  }): { items: EngagementView[]; total: number } {
    const db = this.host.screwStore.database;
    const rows = db.prepare('SELECT * FROM engagements').all() as unknown as BusinessEngagementRow[];
    const needle = query.query?.trim().toLowerCase() ?? '';
    let views = rows.map((row) => presentBusinessEngagement(db, row));
    if (needle !== '') {
      views = views.filter((view, index) => {
        const row = rows[index] as BusinessEngagementRow;
        return [view.engagementId, view.name, view.scope, view.owner, row.target ?? '', row.note ?? '']
          .some((value) => value.toLowerCase().includes(needle));
      });
    }
    if (query.status !== undefined) views = views.filter((view) => view.status === query.status);
    if (query.from !== undefined) views = views.filter((view) => view.validTo >= query.from!);
    if (query.to !== undefined) views = views.filter((view) => view.validFrom <= query.to!);
    views.sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) || a.engagementId.localeCompare(b.engagementId),
    );
    const total = views.length;
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    return { items: views.slice(offset, offset + limit), total };
  }

  getEngagementDetail(engagementId: string): EngagementView {
    const row = this.getBusinessEngagementRow(engagementId);
    if (row === undefined) throw webNotFound(`Engagement not found: ${engagementId}`);
    return presentBusinessEngagement(this.host.screwStore.database, row);
  }

  private normalizeEngagementInput(input: BusinessEngagementInput): BusinessEngagementInput {
    validateBusinessDates(input);
    const normalized: BusinessEngagementInput = {
      ...input,
      name: input.name.trim(),
      owner: input.owner.trim(),
      scope: input.scope.trim(),
      exclusions: input.exclusions.map((item) => item.trim()),
      ...(input.target === undefined ? {} : { target: input.target.trim() }),
      ...(input.note === undefined ? {} : { note: input.note.trim() }),
    };
    const missing = [
      ...(normalized.name === '' ? [{ field: 'name', reason: '名称不能为空' }] : []),
      ...(normalized.owner === '' ? [{ field: 'owner', reason: '负责人不能为空' }] : []),
      ...(normalized.scope === '' ? [{ field: 'scope', reason: '范围不能为空' }] : []),
      ...(normalized.exclusions.some((item) => item === '')
        ? [{ field: 'exclusions', reason: '排除项不能为空' }]
        : []),
    ];
    if (normalized.target !== undefined && normalized.target === '') {
      missing.push({ field: 'target', reason: '目标不能为空' });
    }
    if (normalized.note !== undefined && normalized.note === '') {
      missing.push({ field: 'note', reason: '说明不能为空' });
    }
    if (missing.length > 0) throw webValidationFailed(missing);
    return normalized;
  }

  updateEngagement(
    engagementId: string,
    input: BusinessEngagementInput,
    ifMatch: unknown,
    idempotencyKey: string,
  ): EngagementView {
    const expected = parseWebVersion(ifMatch);
    const result = this.idempotent(
      `PUT /api/engagements/${engagementId}|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, input }),
      () => {
        const db = this.host.screwStore.database;
        const row = this.getBusinessEngagementRow(engagementId);
        if (row === undefined) throw webNotFound(`Engagement not found: ${engagementId}`);
        if (row.version !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '业务授权版本已变化，请重新读取', {
            extras: { currentVersion: row.version },
          });
        }
        const normalized = this.normalizeEngagementInput(input);
        const compiled = compileBusinessEngagement(normalized);
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE engagements
           SET name = ?, authorization_ref = ?, allowed_risks_json = ?, auto_approve_risks_json = ?,
               allowed_capabilities_json = ?, not_before = ?, not_after = ?, allow_json = ?, deny_json = ?,
               ports_json = ?, owner = ?, scope = ?, exclusions_json = ?, valid_from = ?, valid_to = ?,
               policy = ?, target = ?, note = ?, scope_version = scope_version + 1,
               version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`,
        ).run(
          normalized.name,
          compiled.authorizationRef,
          JSON.stringify(compiled.allowedRisks),
          JSON.stringify(compiled.autoApproveRisks),
          JSON.stringify(compiled.allowedCapabilities),
          compiled.notBefore ?? null,
          compiled.notAfter ?? null,
          JSON.stringify(compiled.allow),
          JSON.stringify(compiled.deny),
          compiled.ports === undefined ? null : JSON.stringify(compiled.ports),
          normalized.owner,
          normalized.scope,
          JSON.stringify(normalized.exclusions),
          normalized.validFrom,
          normalized.validTo,
          normalized.policy,
          normalized.target ?? null,
          normalized.note ?? null,
          now,
          engagementId,
          expected,
        );
        const updated = this.getBusinessEngagementRow(engagementId);
        if (updated === undefined) throw webNotFound(`Engagement not found: ${engagementId}`);
        const view = presentBusinessEngagement(db, updated, new Date(now));
        this.recordEngagementChange(db, engagementId, 'edited', 'operator', now);
        this.host.screwEvents.append({ type: 'engagement.updated', payload: view as unknown as JsonValue });
        return { statusCode: 200, body: view };
      },
    );
    return result.body;
  }

  setEngagementEnabled(
    engagementId: string,
    enabled: boolean,
    ifMatch: unknown,
    idempotencyKey: string,
  ): EngagementView {
    const expected = parseWebVersion(ifMatch);
    const result = this.idempotent(
      `PUT /api/engagements/${engagementId}/enabled|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, enabled }),
      () => {
        const db = this.host.screwStore.database;
        const row = this.getBusinessEngagementRow(engagementId);
        if (row === undefined) throw webNotFound(`Engagement not found: ${engagementId}`);
        if (row.version !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '业务授权版本已变化，请重新读取', {
            extras: { currentVersion: row.version },
          });
        }
        const current = row.enabled === 1;
        if (current === enabled) {
          return { statusCode: 200, body: presentBusinessEngagement(db, row) };
        }
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE engagements SET enabled = ?, status = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`,
        ).run(enabled ? 1 : 0, enabled ? 'active' : 'closed', now, engagementId, expected);
        const updated = this.getBusinessEngagementRow(engagementId);
        if (updated === undefined) throw webNotFound(`Engagement not found: ${engagementId}`);
        const view = presentBusinessEngagement(db, updated, new Date(now));
        this.recordEngagementChange(db, engagementId, enabled ? 'enabled' : 'disabled', 'operator', now);
        this.host.screwEvents.append({ type: 'engagement.updated', payload: view as unknown as JsonValue });
        return { statusCode: 200, body: view };
      },
    );
    return result.body;
  }

  listEngagementHistory(
    engagementId: string,
    limit: number,
    offset: number,
  ): { items: unknown[]; total: number } {
    const db = this.host.screwStore.database;
    if (this.getBusinessEngagementRow(engagementId) === undefined) {
      throw webNotFound(`Engagement not found: ${engagementId}`);
    }
    const total = (db.prepare('SELECT COUNT(*) AS count FROM engagement_changes WHERE engagement_id = ?')
      .get(engagementId) as { count: number }).count;
    const rows = db
      .prepare(
        `SELECT snapshot_json, action, actor, occurred_at FROM engagement_changes
         WHERE engagement_id = ? ORDER BY version DESC LIMIT ? OFFSET ?`,
      )
      .all(engagementId, Math.max(1, Math.min(100, limit)), Math.max(0, offset)) as Array<{
      snapshot_json: string;
      action: string;
      actor: string;
      occurred_at: string;
    }>;
    return {
      items: rows.map((row) => ({
        snapshot: JSON.parse(row.snapshot_json) as unknown,
        action: row.action,
        actor: row.actor,
        occurredAt: row.occurred_at,
      })),
      total,
    };
  }

  private getBusinessEngagementRow(id: string): BusinessEngagementRow | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM engagements WHERE id = ?')
      .get(id) as BusinessEngagementRow | undefined;
  }

  uploadAttachment(
    sessionId: string,
    file: { filename: string; mediaType: string; bytes: Uint8Array },
    idempotencyKey: string,
  ): WebMutationResult<AttachmentView> {
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw webNotFound(`Session not found: ${sessionId}`);
    }
    if (file.bytes.length === 0) {
      throw webValidationFailed([{ field: 'file', reason: '文件不能为空' }]);
    }
    if (file.filename.length === 0 || file.filename.length > 255) {
      throw webValidationFailed([{ field: 'file', reason: '文件名必须为 1..255 个字符' }]);
    }
    const sha256 = createHash('sha256').update(file.bytes).digest('hex');
    const hash = webRequestHash([file.filename, sha256]);
    return this.idempotent(
      `POST /api/sessions/${sessionId}/attachments|${idempotencyKey}`,
      hash,
      () => {
        const artifact = this.host.screwArtifacts.upload(
          sessionId,
          file.filename,
          file.mediaType || 'application/octet-stream',
          file.bytes,
        );
        const row = this.getArtifactRow(artifact.id);
        if (row === undefined) throw new Error(`Attachment row missing: ${artifact.id}`);
        const view = attachmentView(this.host.screwStore.database, row);
        this.host.screwEvents.append({
          type: 'attachment.updated',
          sessionId,
          payload: view as unknown as JsonValue,
        });
        return { statusCode: 201, body: view };
      },
    );
  }

  private getArtifactRow(id: string): ArtifactRow | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM artifacts WHERE id = ?')
      .get(id) as ArtifactRow | undefined;
  }

  listAttachments(
    sessionId: string,
    query: AttachmentQuery = {},
  ): { items: AttachmentView[]; total: number } {
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw webNotFound(`Session not found: ${sessionId}`);
    }
    const db = this.host.screwStore.database;
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const where: string[] = ['a.session_id = ?'];
    const params: Array<string | number> = [sessionId];
    if (query.taskId !== undefined) {
      where.push(
        'EXISTS (SELECT 1 FROM artifact_tasks at WHERE at.artifact_id = a.id AND at.task_id = ?)',
      );
      params.push(query.taskId);
    }
    if (query.query !== undefined && query.query.trim() !== '') {
      const pattern = `%${escapeLike(query.query.trim())}%`;
      where.push(
        "(lower(a.id) LIKE lower(?) ESCAPE '\\' OR lower(a.filename) LIKE lower(?) ESCAPE '\\')",
      );
      params.push(pattern, pattern);
    }
    const sqlWhere = `WHERE ${where.join(' AND ')}`;
    const total = db
      .prepare(`SELECT COUNT(*) AS count FROM artifacts a ${sqlWhere}`)
      .get(...params) as { count: number };
    const rows = db
      .prepare(
        `SELECT a.* FROM artifacts a ${sqlWhere}
         ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as ArtifactRow[];
    return { items: rows.map((row) => attachmentView(db, row)), total: total.count };
  }

  previewAttachment(sessionId: string, attachmentId: string): {
    state: 'ready' | 'unsupported' | 'missing' | 'expired';
    text: string | null;
    truncated: boolean;
    reason: string | null;
  } {
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw webNotFound(`Session not found: ${sessionId}`);
    }
    const row = this.getArtifactRow(attachmentId);
    if (row === undefined || row.session_id !== sessionId) {
      throw webNotFound(`Attachment not found: ${attachmentId}`);
    }
    if (!existsSync(row.storage_path)) {
      return { state: 'missing', text: null, truncated: false, reason: '附件原文件已缺失' };
    }
    let bytes: Buffer;
    try {
      bytes = readFileSync(row.storage_path);
    } catch {
      return { state: 'missing', text: null, truncated: false, reason: '附件原文件无法读取' };
    }
    const mediaType = row.media_type ?? 'application/octet-stream';
    const extension = extname(row.filename).toLowerCase();
    const isText =
      mediaType.startsWith('text/') ||
      /(?:json|xml|javascript|yaml|toml|csv|markdown|sql)/.test(mediaType) ||
      PREVIEW_TEXT_EXTENSIONS.has(extension);
    if (!isText) {
      return {
        state: 'unsupported',
        text: null,
        truncated: false,
        reason: '当前仅支持文本类附件预览',
      };
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (text.includes('\u0000')) throw new Error('binary text');
      const truncated = text.length > PREVIEW_MAX_CHARS;
      const shown = text.slice(0, PREVIEW_MAX_CHARS);
      if (shown === '') {
        return { state: 'unsupported', text: null, truncated: false, reason: '文件没有可预览内容' };
      }
      return { state: 'ready', text: shown, truncated, reason: null };
    } catch {
      return {
        state: 'unsupported',
        text: null,
        truncated: false,
        reason: '附件不是有效的 UTF-8 文本',
      };
    }
  }

  listTasks(query: TaskListQuery = {}): {
    items: TaskView[];
    total: number;
    counts: ReturnType<typeof taskCounts>;
  } {
    const db = this.host.screwStore.database;
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (query.query !== undefined && query.query.trim() !== '') {
      const pattern = `%${escapeLike(query.query.trim())}%`;
      where.push(
        "(lower(t.id) LIKE lower(?) ESCAPE '\\' OR lower(t.title) LIKE lower(?) ESCAPE '\\' OR lower(t.description) LIKE lower(?) ESCAPE '\\' OR lower(COALESCE(t.objective,'')) LIKE lower(?) ESCAPE '\\')",
      );
      params.push(pattern, pattern, pattern, pattern);
    }
    if (query.status !== undefined && query.status !== 'all') {
      where.push('t.status = ?');
      params.push(query.status);
    }
    if (query.engagementId !== undefined) {
      where.push('t.engagement_id = ?');
      params.push(query.engagementId);
    }
    if (query.sessionId !== undefined) {
      where.push('cst.session_id = ?');
      params.push(query.sessionId);
    }
    if (query.pendingApproval !== undefined) {
      where.push(
        `${query.pendingApproval ? 'EXISTS' : 'NOT EXISTS'} (SELECT 1 FROM approvals a WHERE a.task_id = t.id AND a.status = 'pending')`,
      );
    }
    const sqlWhere = where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`;
    const from = `FROM tasks t
      JOIN chat_session_tasks cst ON cst.task_id = t.id
      JOIN engagements e ON e.id = t.engagement_id`;
    const total = db
      .prepare(`SELECT COUNT(*) AS count ${from} ${sqlWhere}`)
      .get(...params) as { count: number };
    const sort = query.sort ?? 'updated_desc';
    const order =
      sort === 'created_desc'
        ? 't.created_at DESC, t.id ASC'
        : sort === 'name_asc'
          ? 't.title COLLATE NOCASE ASC, t.id ASC'
          : 't.updated_at DESC, t.id ASC';
    const rows = db
      .prepare(`SELECT t.* ${from} ${sqlWhere} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as TaskRowFull[];
    return {
      items: rows.map((row) => presentTask(db, row)),
      total: total.count,
      counts: taskCounts(db),
    };
  }

  createOptions(now: Date = new Date()): {
    engagements: Array<{ snapshot: EngagementSnapshotView; usable: boolean; reason: string | null }>;
    models: Array<{ providerId: string; modelId: string; label: string; available: boolean; reason: string | null }>;
    defaults: ResolvedConfigView;
    bounds: typeof WEB_BUDGET_BOUNDS;
    kinds: readonly TaskKind[];
  } {
    const db = this.host.screwStore.database;
    const settings = this.host.screwSettings.snapshot();
    const rows = db
      .prepare('SELECT * FROM engagements ORDER BY updated_at DESC, rowid DESC')
      .all() as unknown as BusinessEngagementRow[];
    return {
      engagements: rows.map((row) => {
        const view = presentBusinessEngagement(db, row, now);
        return { snapshot: snapshotEngagement(row), usable: view.usable, reason: view.reason };
      }),
      models: this.host.screwSettings.modelOptions(settings),
      defaults: this.host.screwSettings.resolvedDefaults(settings),
      bounds: WEB_BUDGET_BOUNDS,
      kinds: TASK_KINDS,
    };
  }

  private getTaskRow(taskId: string): TaskRowFull | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM tasks WHERE id = ?')
      .get(taskId) as TaskRowFull | undefined;
  }

  private buildTaskDetail(db: DatabaseSync, row: TaskRowFull): TaskDetailView {
    const session = db
      .prepare('SELECT * FROM chat_session_tasks WHERE task_id = ?')
      .get(row.id) as { session_id: string } | undefined;
    if (session === undefined) throw webNotFound(`Task session binding not found: ${row.id}`);
    let engagement: EngagementSnapshotView | null = null;
    if (row.engagement_snapshot_json !== null) {
      engagement = JSON.parse(row.engagement_snapshot_json) as EngagementSnapshotView;
    }
    if (engagement === null) {
      const er = this.getBusinessEngagementRow(row.engagement_id);
      if (er !== undefined) engagement = snapshotEngagement(er);
    }
    if (engagement === null) throw webNotFound(`Task engagement not found: ${row.id}`);
    let config: ResolvedConfigView;
    if (row.config_json !== null) {
      config = JSON.parse(row.config_json) as ResolvedConfigView;
    } else {
      const defaults = this.host.screwSettings.resolvedDefaults();
      const accountRows = db
        .prepare(
          "SELECT unit, limit_value FROM budget_accounts WHERE scope_kind = 'task' AND scope_id = ?",
        )
        .all(row.id) as Array<{ unit: string; limit_value: number }>;
      const turns = accountRows.find((item) => item.unit === 'turns')?.limit_value ?? defaults.budget.turns;
      const calls = accountRows.find((item) => item.unit === 'toolCalls')?.limit_value ?? defaults.budget.calls;
      config = { ...defaults, budget: { workers: defaults.budget.workers, turns, calls } };
    }
    const attachmentRows = db
      .prepare(
        `SELECT at.artifact_id FROM artifact_tasks at
         WHERE at.task_id = ? ORDER BY at.rowid ASC`,
      )
      .all(row.id) as Array<{ artifact_id: string }>;
    const sessionRecord = this.host.screwChatSessions.getSession(session.session_id);
    if (sessionRecord === undefined) throw webNotFound(`Session not found: ${session.session_id}`);
    return {
      clientRequestId: row.client_request_id ?? `legacy-${row.id}`.slice(0, 128),
      task: presentTask(db, row),
      objective: row.objective || row.description || row.title,
      engagement,
      config,
      attachmentIds: attachmentRows.map((item) => item.artifact_id),
      sourceMessageId: row.source_message_id,
      createdAt: row.created_at,
      endedAt: row.ended_at,
      endReason: row.end_reason,
      sessionPolicy: {
        approvalMode: sessionRecord.approvalMode,
        loopMode: sessionRecord.loopMode,
        maxLoopIterations: sessionRecord.maxLoopIterations,
        budgetEnvelope: sessionRecord.budgetEnvelope,
      },
    };
  }

  getTaskDetail(taskId: string): TaskDetailView {
    const row = this.getTaskRow(taskId);
    if (row === undefined) throw webNotFound(`Task not found: ${taskId}`);
    return this.buildTaskDetail(this.host.screwStore.database, row);
  }

  getTaskCreation(clientRequestId: string): {
    clientRequestId: string;
    status: 'processing' | 'created' | 'not_created';
    result: TaskDetailView | null;
    retryAfterMs: number | null;
  } {
    const row = this.host.screwStore.database
      .prepare('SELECT * FROM task_creation_requests WHERE client_request_id = ?')
      .get(clientRequestId) as {
      client_request_id: string;
      status: 'processing' | 'created' | 'not_created';
      result_json: string | null;
    } | undefined;
    if (row === undefined) throw webNotFound(`Task creation request not found: ${clientRequestId}`);
    return {
      clientRequestId: row.client_request_id,
      status: row.status,
      result:
        row.status === 'created' && row.result_json !== null
          ? (JSON.parse(row.result_json) as TaskDetailView)
          : null,
      retryAfterMs: row.status === 'processing' ? 1000 : null,
    };
  }

  createTask(input: NewTaskBody): WebMutationResult<TaskDetailView> {
    const hash = webRequestHash(input);
    const db = this.host.screwStore.database;
    const existing = db
      .prepare('SELECT * FROM task_creation_requests WHERE client_request_id = ?')
      .get(input.clientRequestId) as {
      request_hash: string;
      status: 'processing' | 'created' | 'not_created';
      result_json: string | null;
    } | undefined;
    if (existing !== undefined) {
      if (existing.request_hash !== hash) throw webIdempotencyConflict();
      if (existing.status === 'created' && existing.result_json !== null) {
        return { statusCode: 201, body: JSON.parse(existing.result_json) as TaskDetailView };
      }
      if (existing.status === 'processing') {
        throw new WebApplicationError(409, 'STATE_CHANGED', '任务创建仍在处理中，请稍后核对创建请求');
      }
    }
    return this.host.screwStore.transaction((tx) => {
      const settings = this.host.screwSettings.snapshot();
      if (input.defaultsVersion !== settings.defaultsVersion) {
        throw webStaleOptions('默认配置版本已变化，请重新读取创建选项', 'defaultsVersion');
      }
      const engagementRow = this.getBusinessEngagementRow(input.engagementId);
      if (engagementRow === undefined) {
        throw webReferenceInvalid('engagementId', '业务授权不存在');
      }
      if (input.engagementVersion !== engagementRow.version) {
        throw webStaleOptions('业务授权版本已变化，请重新读取创建选项', 'engagementVersion');
      }
      const engagementView = presentBusinessEngagement(tx, engagementRow);
      if (!engagementView.usable) {
        throw webStaleOptions(engagementView.reason ?? '业务授权当前不可用', 'engagementId');
      }
      const name = input.name.trim();
      const objective = input.objective.trim();
      if (name === '') throw webValidationFailed([{ field: 'name', reason: '任务名称不能为空' }]);
      if (objective === '') throw webValidationFailed([{ field: 'objective', reason: '目标不能为空' }]);

      let sessionRecord = input.sessionId === null
        ? undefined
        : this.host.screwChatSessions.getSession(input.sessionId);
      let sessionWasNew = false;
      if (input.sessionId === null) {
        if (input.attachmentIds.length > 0 || input.sourceMessageId !== undefined) {
          throw webReferenceInvalid('sessionId', '新建会话时不能引用附件或来源消息');
        }
        sessionRecord = this.host.screwChatSessions.createSession({
          title: '新会话',
          approvalMode: 'human',
          loopMode: 'single',
          maxLoopIterations: 8,
          budgetEnvelope: DEFAULT_SESSION_ENVELOPE,
        });
        sessionWasNew = true;
      } else if (sessionRecord === undefined) {
        throw webReferenceInvalid('sessionId', '会话不存在');
      }
      if (sessionRecord === undefined) throw new Error('Session resolution failed');
      if (sessionRecord.status !== 'open') {
        throw webReferenceInvalid('sessionId', '已归档会话不能创建任务');
      }
      const sessionId = sessionRecord.id;

      if (input.sourceMessageId !== undefined) {
        const message = tx
          .prepare(
            `SELECT 1 AS found FROM chat_messages
             WHERE message_uid = ? AND session_id = ? AND role = 'user' LIMIT 1`,
          )
          .get(input.sourceMessageId, sessionId) as { found: number } | undefined;
        if (message === undefined) {
          throw webReferenceInvalid('sourceMessageId', '来源消息不属于当前会话');
        }
      }
      for (const attachmentId of input.attachmentIds) {
        const attachment = tx
          .prepare('SELECT session_id FROM artifacts WHERE id = ?')
          .get(attachmentId) as { session_id: string } | undefined;
        if (attachment === undefined || attachment.session_id !== sessionId) {
          throw webReferenceInvalid('attachmentIds', `附件不属于当前会话：${attachmentId}`);
        }
      }

      const defaults = this.host.screwSettings.resolvedDefaults(settings);
      const budget = {
        workers: input.overrides?.budget?.workers ?? defaults.budget.workers,
        turns: input.overrides?.budget?.turns ?? defaults.budget.turns,
        calls: input.overrides?.budget?.calls ?? defaults.budget.calls,
      };
      if (budget.turns > sessionRecord.budgetEnvelope.maxTotalTurns) {
        throw webValidationFailed([
          { field: 'overrides.budget.turns', reason: '超过当前会话每任务轮次上限' },
        ]);
      }
      if (budget.calls > sessionRecord.budgetEnvelope.maxTotalToolCalls) {
        throw webValidationFailed([
          { field: 'overrides.budget.calls', reason: '超过当前会话每任务工具调用上限' },
        ]);
      }
      const config: ResolvedConfigView = {
        ...defaults,
        budget,
        source: input.overrides === undefined ? 'inherited' : 'custom',
      };
      const now = new Date().toISOString();
      const created = this.host.screwEngagement.createTask({
        engagementId: input.engagementId,
        title: name,
        description: objective,
        kind: input.kind,
        goals: [{ text: objective }],
      });
      const taskId = created.task.id;
      if (!this.host.screwChatSessions.listSessionEngagementIds(sessionId).includes(input.engagementId)) {
        this.host.screwChatSessions.bindEngagement(sessionId, input.engagementId);
      }
      this.host.screwChatSessions.bindTask(sessionId, input.engagementId, taskId, name);
      this.host.screwChatSessions.initTaskBudget(sessionId, taskId, budget.turns, budget.calls);
      tx.prepare(
        `INSERT INTO budget_accounts
          (scope_kind, scope_id, unit, limit_value, used_value, reserved_value, updated_at)
         VALUES ('task', ?, 'turns', ?, 0, 0, ?)
         ON CONFLICT(scope_kind, scope_id, unit)
         DO UPDATE SET limit_value = excluded.limit_value, updated_at = excluded.updated_at`,
      ).run(taskId, budget.turns, now);
      tx.prepare(
        `INSERT INTO budget_accounts
          (scope_kind, scope_id, unit, limit_value, used_value, reserved_value, updated_at)
         VALUES ('task', ?, 'toolCalls', ?, 0, 0, ?)
         ON CONFLICT(scope_kind, scope_id, unit)
         DO UPDATE SET limit_value = excluded.limit_value, updated_at = excluded.updated_at`,
      ).run(taskId, budget.calls, now);
      const snapshot = snapshotEngagement(engagementRow);
      tx.prepare(
        `UPDATE tasks
         SET objective = ?, client_request_id = ?, source_message_id = ?,
             engagement_version = ?, engagement_snapshot_json = ?, config_json = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        objective,
        input.clientRequestId,
        input.sourceMessageId ?? null,
        engagementRow.version,
        JSON.stringify(snapshot),
        JSON.stringify(config),
        now,
        taskId,
      );
      for (const attachmentId of input.attachmentIds) {
        this.host.screwArtifacts.attachToTask(sessionId, attachmentId, taskId);
      }
      const sessionRow = this.host.screwChatSessions.getSession(sessionId);
      if (sessionRow === undefined) throw new Error('Session missing after task creation');
      const sessionView = presentSession(tx, sessionRow);
      this.host.screwEvents.append({
        type: 'session.updated',
        sessionId,
        payload: sessionView as unknown as JsonValue,
      });
      for (const attachmentId of input.attachmentIds) {
        const attachmentRow = this.getArtifactRow(attachmentId);
        if (attachmentRow === undefined) throw new Error(`Attachment missing: ${attachmentId}`);
        this.host.screwEvents.append({
          type: 'attachment.updated',
          sessionId,
          payload: attachmentView(tx, attachmentRow) as unknown as JsonValue,
        });
      }
      const taskRow = this.getTaskRow(taskId);
      if (taskRow === undefined) throw new Error(`Task row missing: ${taskId}`);
      const taskView = presentTask(tx, taskRow);
      this.host.screwEvents.append({
        type: 'session.task_bound',
        sessionId,
        taskId,
        payload: taskView as unknown as JsonValue,
      });
      const detail = this.buildTaskDetail(tx, taskRow);
      tx.prepare(
        `INSERT INTO task_creation_requests
          (client_request_id, request_hash, status, result_json, created_at, updated_at, expires_at)
         VALUES (?, ?, 'created', ?, ?, ?, ?)
         ON CONFLICT(client_request_id) DO UPDATE SET
           request_hash = excluded.request_hash,
           status = excluded.status,
           result_json = excluded.result_json,
           updated_at = excluded.updated_at,
           expires_at = excluded.expires_at`,
      ).run(
        input.clientRequestId,
        hash,
        JSON.stringify(detail),
        now,
        now,
        new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      );
      return { statusCode: 201, body: detail };
    });
  }
}

export const WebBatchBPlugin: Plugin.Object<undefined> = {
  name: 'screw-web-batch-b',
  inject: [
    'screwStore',
    'screwChatSessions',
    'screwEngagement',
    'screwArtifacts',
    'screwSettings',
    'screwEvents',
    'screwIdempotency',
  ],
  apply(ctx: Context): void {
    new WebBatchBService(ctx);
  },
};
