import { createHash } from 'node:crypto';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonValue } from '@screwllum/core';
import type {} from './contracts.js';
import { newId } from './ids.js';
import { presentApproval, type WebApprovalRow } from './web-approval-view.js';
import { snapshotEngagement } from './web-authorization.js';
import { webRequestHash } from './web-batch-b.js';
import {
  WebApplicationError,
  webIdempotencyConflict,
  webNotFound,
  webReferenceInvalid,
  webValidationFailed,
} from './web-errors.js';
import { presentTask } from './web-presenters.js';
import { presentActivity, presentFact, presentIntent, webActivityKind } from './web-result-presenters.js';

const REPORT_FORMATS = ['json', 'md'] as const;

type Query = Record<string, string | number | boolean | undefined>;

interface TaskSqlRow {
  id: string;
  title: string;
  [key: string]: unknown;
}

interface IntentRow {
  id: string;
}

interface EvidenceRow {
  id: string;
  task_id: string;
  sha256: string;
  media_type: string;
  size: number;
  metadata_json: string;
  created_at: string;
  node_id: string | null;
  starred: number;
  version: number;
}

interface FindingRow {
  id: string;
  task_id: string;
  title: string;
  summary: string;
  severity: string;
  vuln_class: string | null;
  goal_id: string | null;
  status: string;
  evidence_refs_json: string;
  fact_refs_json: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

interface FindingVerificationRow {
  verdict: 'verified' | 'rejected';
  note: string;
  evidence_refs_json: string;
  verified_by: string;
  created_at: string;
  finding_version: number | null;
}

interface ReportRow {
  id: string;
  task_id: string;
  created_at: string;
}

interface ReportVersionRow {
  report_id: string;
  version: number;
  generated_at: string;
  as_of: string;
  source_digest: string;
  snapshot_json: string;
  markdown: string;
}

interface ReportJobRow {
  id: string;
  task_id: string;
  report_id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  version: number | null;
  previous_version: number | null;
  retryable: number;
  reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebReportJobView {
  jobId: string;
  taskId: string;
  reportId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  version: number | null;
  previousVersion: number | null;
  retryable: boolean;
  reason: string | null;
  updatedAt: string;
}

export interface WebFindingView {
  findingId: string;
  taskId: string;
  title: string;
  severity: string;
  status: string;
  summary: string;
  advice: string;
  evidenceIds: string[];
  createdAt: string;
  version: number;
  history: Array<{
    status: string;
    note: string;
    evidenceIds: string[];
    version: number;
    actor: string;
    reviewedAt: string;
  }>;
  staleReportIds: string[];
}

interface ReportSnapshotView {
  reportId: string;
  taskId: string;
  version: number;
  asOf: string;
  generatedAt: string;
  task: unknown;
  engagement: unknown;
  sections: Array<{ title: string; body: string; links: unknown[] }>;
  approvals: unknown[];
  findings: WebFindingView[];
  evidence: unknown[];
  formats: string[];
}

export interface EvidenceView {
  evidenceId: string;
  taskId: string;
  nodeId: string;
  title: string;
  type: 'snapshot' | 'document' | 'log' | 'structured';
  source: string;
  file: { name: string; mediaType: string; bytes: number; sha256: string };
  summary: string;
  collectedAt: string;
  findingIds: string[];
  starred: boolean;
  state: 'ready' | 'unsupported' | 'missing' | 'expired';
  downloadable: boolean;
  version: number;
}

function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (text === null || text === undefined) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function escapeLike(text: string): string {
  return `%${text.trim().replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
}

function isoDayStart(date: string): string {
  return new Date(`${date}T00:00:00.000+08:00`).toISOString();
}

function isoDayEnd(date: string): string {
  return new Date(`${date}T23:59:59.999+08:00`).toISOString();
}

function clipSummary(text: string): string {
  if (text.length <= 500) return text;
  return `${text.slice(0, 497)}...`;
}

function mediaTypeKind(mediaType: string): EvidenceView['type'] {
  const lower = mediaType.toLowerCase();
  if (lower.startsWith('application/json')) return 'structured';
  if (lower.startsWith('text/markdown')) return 'document';
  if (lower.startsWith('text/')) return 'log';
  return 'snapshot';
}

function isPreviewText(mediaType: string): boolean {
  const lower = mediaType.toLowerCase();
  return lower.startsWith('text/') || lower.startsWith('application/json') || lower.includes('xml');
}

function evidenceTypeExpr(alias = 'e'): string {
  return `CASE WHEN lower(${alias}.media_type) LIKE 'application/json%' THEN 'structured' WHEN lower(${alias}.media_type) LIKE 'text/markdown%' THEN 'document' WHEN lower(${alias}.media_type) LIKE 'text/%' THEN 'log' ELSE 'snapshot' END`;
}

function activityKindExpr(): string {
  return `CASE WHEN kind LIKE 'intent.%' THEN 'intent' WHEN kind LIKE 'approval.%' THEN 'approval' WHEN kind LIKE 'evidence.%' THEN 'evidence' WHEN kind LIKE 'finding.%' THEN 'finding' WHEN kind LIKE 'report.%' THEN 'report' WHEN kind LIKE 'task.%' OR kind = 'goal.achieved' THEN 'task' WHEN kind LIKE 'worker.%' OR kind LIKE 'run.%' OR kind LIKE 'agent.%' OR kind LIKE 'tool.%' OR kind LIKE 'wrapup.%' OR kind LIKE 'engine.%' THEN 'node' ELSE 'note' END`;
}

function parseIfMatch(value: unknown): number {
  if (typeof value !== 'string' || !/^"[1-9][0-9]*"$/.test(value)) {
    throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 必须是带双引号的十进制正整数', {
      fields: [{ field: 'If-Match', reason: '格式应为 "3"' }],
    });
  }
  return Number(value.slice(1, -1));
}

export class WebResultsService extends Service {
  constructor(private readonly host: Context) {
    super(host, 'screwWebResults');
    this.recoverReportJobs();
  }

  private db(): DatabaseSync {
    return this.host.screwStore.database;
  }

  private requireTask(taskId: string): TaskSqlRow {
    const row = this.db().prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
      | TaskSqlRow
      | undefined;
    if (row === undefined) throw webNotFound(`Task not found: ${taskId}`);
    return row;
  }

  private allCount(statement: string, params: Array<string | number>): number {
    return (this.db().prepare(statement).get(...params) as { count: number }).count;
  }

  // ---------------------------------------------------------------- M6.1

  listIntents(
    taskId: string,
    query: Query,
  ): { items: ReturnType<typeof presentIntent>[]; total: number } {
    this.requireTask(taskId);
    const db = this.db();
    const where = ['i.task_id = ?'];
    const params: Array<string | number> = [taskId];
    const q = typeof query.query === 'string' ? query.query : undefined;
    if (q !== undefined && q.trim() !== '') {
      const term = escapeLike(q);
      where.push("(lower(i.id) LIKE lower(?) ESCAPE '\\' OR lower(i.summary) LIKE lower(?) ESCAPE '\\')");
      params.push(term, term);
    }
    if (typeof query.round === 'number') {
      where.push('i."round" = ?');
      params.push(query.round);
    }
    if (typeof query.nodeId === 'string') {
      where.push('i.node_id = ?');
      params.push(query.nodeId);
    }
    if (typeof query.status === 'string') {
      where.push('i.status = ?');
      params.push(query.status);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = this.allCount(`SELECT count(*) AS count FROM intents i ${whereSql}`, params);
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset as number ?? 0));
    const rows = db
      .prepare(
        `SELECT i.id AS id FROM intents i ${whereSql} ORDER BY i.updated_at DESC, i.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as IntentRow[];
    return {
      items: rows.map((row) => presentIntent(db, row.id)).filter((item) => item !== undefined),
      total,
    };
  }

  getIntent(taskId: string, intentId: string): NonNullable<ReturnType<typeof presentIntent>> {
    const row = this.db()
      .prepare('SELECT id FROM intents WHERE id = ? AND task_id = ?')
      .get(intentId, taskId) as { id: string } | undefined;
    if (row === undefined) throw webNotFound(`Intent not found: ${intentId}`);
    return presentIntent(this.db(), row.id) as NonNullable<ReturnType<typeof presentIntent>>;
  }

  listFacts(
    taskId: string,
    query: Query,
  ): { items: ReturnType<typeof presentFact>[]; total: number } {
    this.requireTask(taskId);
    const db = this.db();
    const where = ['f.task_id = ?'];
    const params: Array<string | number> = [taskId];
    const q = typeof query.query === 'string' ? query.query : undefined;
    if (q !== undefined && q.trim() !== '') {
      const term = escapeLike(q);
      where.push("(lower(f.id) LIKE lower(?) ESCAPE '\\' OR lower(f.summary) LIKE lower(?) ESCAPE '\\')");
      params.push(term, term);
    }
    if (typeof query.round === 'number') {
      where.push('f."round" = ?');
      params.push(query.round);
    }
    if (typeof query.nodeId === 'string') {
      where.push('f.node_id = ?');
      params.push(query.nodeId);
    }
    if (typeof query.confidence === 'string') {
      where.push('f.confidence = ?');
      params.push(query.confidence);
    }
    if (typeof query.source === 'string') {
      where.push('f.source = ?');
      params.push(query.source);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = this.allCount(`SELECT count(*) AS count FROM facts f ${whereSql}`, params);
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset as number ?? 0));
    const rows = db
      .prepare(
        `SELECT f.id AS id FROM facts f ${whereSql} ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as unknown as Array<{ id: string }>;
    return {
      items: rows.map((row) => presentFact(db, row.id)).filter((item) => item !== undefined),
      total,
    };
  }

  getFact(taskId: string, factId: string): NonNullable<ReturnType<typeof presentFact>> {
    const row = this.db()
      .prepare('SELECT id FROM facts WHERE id = ? AND task_id = ?')
      .get(factId, taskId) as { id: string } | undefined;
    if (row === undefined) throw webNotFound(`Fact not found: ${factId}`);
    return presentFact(this.db(), row.id) as NonNullable<ReturnType<typeof presentFact>>;
  }

  addTaskNote(
    taskId: string,
    text: string,
    idempotencyKey: string,
  ): ReturnType<typeof presentActivity> {
    if (text.trim() === '') {
      throw webValidationFailed([{ field: 'text', reason: '备注不能为空' }]);
    }
    const result = this.idempotent(
      `POST /api/tasks/${taskId}/notes|${idempotencyKey}`,
      webRequestHash({ text }),
      () => {
        this.requireTask(taskId);
        const record = this.host.screwStore.appendActivity({
          kind: 'note',
          actor: 'operator',
          taskId,
          message: text,
        });
        const row = this.db()
          .prepare(
            'SELECT id, occurred_at, kind, actor, task_id, message, event_id FROM activity WHERE id = ?',
          )
          .get(record.id) as {
          id: number;
          occurred_at: string;
          kind: string;
          actor: string;
          task_id: string | null;
          message: string;
          event_id: string | null;
        };
        return { statusCode: 201, body: presentActivity(row) };
      },
    );
    return result.body;
  }

  listActivity(
    taskId: string,
    query: Query,
  ): { items: ReturnType<typeof presentActivity>[]; total: number } {
    this.requireTask(taskId);
    const db = this.db();
    const where = ['task_id = ?'];
    const params: Array<string | number> = [taskId];
    const q = typeof query.query === 'string' ? query.query : undefined;
    if (q !== undefined && q.trim() !== '') {
      const term = escapeLike(q);
      where.push("(lower(message) LIKE lower(?) ESCAPE '\\' OR lower(actor) LIKE lower(?) ESCAPE '\\' OR lower(COALESCE(event_id, '')) LIKE lower(?) ESCAPE '\\')");
      params.push(term, term, term);
    }
    if (typeof query.kind === 'string') {
      where.push(`(${activityKindExpr()}) = ?`);
      params.push(query.kind);
    }
    if (typeof query.from === 'string') {
      where.push('occurred_at >= ?');
      params.push(isoDayStart(query.from));
    }
    if (typeof query.to === 'string') {
      where.push('occurred_at <= ?');
      params.push(isoDayEnd(query.to));
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = this.allCount(`SELECT count(*) AS count FROM activity ${whereSql}`, params);
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset as number ?? 0));
    const rows = db
      .prepare(
        `SELECT id, occurred_at, kind, actor, task_id, message, event_id FROM activity ${whereSql} ORDER BY occurred_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset) as Array<{
      id: number;
      occurred_at: string;
      kind: string;
      actor: string;
      task_id: string | null;
      message: string;
      event_id: string | null;
    }>;
    return { items: rows.map(presentActivity), total };
  }

  // ---------------------------------------------------------------- M6.2

  private evidenceFindingIds(evidenceId: string): string[] {
    const rows = this.db()
      .prepare(
        `SELECT f.id AS id FROM findings f, json_each(f.evidence_refs_json) je
         WHERE je.value = ? ORDER BY f.id ASC`,
      )
      .all(evidenceId) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }

  private evidenceState(row: EvidenceRow): EvidenceView['state'] {
    try {
      const buffer = this.host.screwEvidence.readEvidence(row.id);
      if (!isPreviewText(row.media_type)) return 'unsupported';
      return buffer.toString('utf8').length > 0 ? 'ready' : 'unsupported';
    } catch {
      return 'missing';
    }
  }

  private evidenceFileName(row: EvidenceRow, metadata: Record<string, unknown>): string {
    if (typeof metadata.fileName === 'string' && metadata.fileName.trim() !== '') {
      return metadata.fileName.slice(0, 255);
    }
    const lower = row.media_type.toLowerCase();
    const ext = lower.startsWith('application/json')
      ? 'json'
      : lower.startsWith('text/markdown')
        ? 'md'
        : lower.startsWith('text/')
          ? 'txt'
          : 'bin';
    return `evidence-${row.id}.${ext}`;
  }

  private evidenceView(row: EvidenceRow): EvidenceView {
    const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
    const capability =
      (typeof metadata.capability === 'string' && metadata.capability) ||
      (typeof metadata.toolName === 'string' && `builtin:${metadata.toolName}`) ||
      'evidence';
    const title =
      typeof metadata.title === 'string' && metadata.title.trim() !== ''
        ? metadata.title
        : `${capability} 证据`;
    const summary =
      typeof metadata.summary === 'string' && metadata.summary.trim() !== ''
        ? metadata.summary
        : `由 ${capability} 采集的证据`;
    const state = this.evidenceState(row);
    return {
      evidenceId: row.id,
      taskId: row.task_id,
      nodeId: row.node_id ?? 'node-planner',
      title,
      type: mediaTypeKind(row.media_type),
      source: capability,
      file: {
        name: this.evidenceFileName(row, metadata),
        mediaType: row.media_type,
        bytes: row.size,
        sha256: row.sha256,
      },
      summary: clipSummary(summary),
      collectedAt: row.created_at,
      findingIds: this.evidenceFindingIds(row.id),
      starred: row.starred === 1,
      state,
      downloadable: state !== 'missing',
      version: row.version,
    };
  }

  private evidenceWhere(query: Query): { sql: string; params: Array<string | number> } {
    const where: string[] = [];
    const params: Array<string | number> = [];
    const q = typeof query.query === 'string' ? query.query : undefined;
    if (q !== undefined && q.trim() !== '') {
      const term = escapeLike(q);
      where.push(
        "(lower(e.id) LIKE lower(?) ESCAPE '\\' OR lower(e.metadata_json) LIKE lower(?) ESCAPE '\\')",
      );
      params.push(term, term);
    }
    if (typeof query.taskId === 'string') {
      where.push('e.task_id = ?');
      params.push(query.taskId);
    }
    if (typeof query.nodeId === 'string') {
      where.push("COALESCE(e.node_id, 'node-planner') = ?");
      params.push(query.nodeId);
    }
    if (typeof query.findingId === 'string') {
      where.push(
        'e.id IN (SELECT je.value FROM findings f, json_each(f.evidence_refs_json) je WHERE f.id = ?)',
      );
      params.push(query.findingId);
    }
    if (typeof query.starred === 'boolean') {
      where.push('e.starred = ?');
      params.push(query.starred ? 1 : 0);
    }
    if (typeof query.type === 'string') {
      where.push(`${evidenceTypeExpr()} = ?`);
      params.push(query.type);
    }
    if (typeof query.linked === 'boolean') {
      const exists = 'EXISTS (SELECT 1 FROM findings f, json_each(f.evidence_refs_json) je WHERE je.value = e.id)';
      where.push(query.linked ? exists : `NOT ${exists}`);
    }
    if (typeof query.from === 'string') {
      where.push('e.created_at >= ?');
      params.push(isoDayStart(query.from));
    }
    if (typeof query.to === 'string') {
      where.push('e.created_at <= ?');
      params.push(isoDayEnd(query.to));
    }
    return { sql: where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`, params };
  }

  private evidenceRows(query: Query, paginate: boolean): EvidenceRow[] {
    const db = this.db();
    const filter = this.evidenceWhere(query);
    const limit = paginate ? Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20))) : undefined;
    const offset = paginate ? Math.max(0, Math.trunc(query.offset as number ?? 0)) : undefined;
    const columns = 'e.id, e.task_id, e.sha256, e.media_type, e.size, e.metadata_json, e.created_at, e.node_id, e.starred, e.version';
    if (paginate) {
      return db
        .prepare(
          `SELECT ${columns} FROM evidence e ${filter.sql} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`,
        )
        .all(...filter.params, limit as number, offset as number) as unknown as EvidenceRow[];
    }
    return db
      .prepare(`SELECT ${columns} FROM evidence e ${filter.sql} ORDER BY e.created_at DESC, e.id DESC`)
      .all(...filter.params) as unknown as EvidenceRow[];
  }

  listEvidence(query: Query): { items: EvidenceView[]; total: number } {
    const filter = this.evidenceWhere(query);
    const total = this.allCount(`SELECT count(*) AS count FROM evidence e ${filter.sql}`, filter.params);
    const rows = this.evidenceRows(query, true);
    return { items: rows.map((row) => this.evidenceView(row)), total };
  }

  exportEvidence(query: Query): EvidenceView[] {
    return this.evidenceRows(query, false).map((row) => this.evidenceView(row));
  }

  private evidenceRow(id: string): EvidenceRow | undefined {
    return this.db()
      .prepare(
        'SELECT id, task_id, sha256, media_type, size, metadata_json, created_at, node_id, starred, version FROM evidence WHERE id = ?',
      )
      .get(id) as EvidenceRow | undefined;
  }

  getEvidence(id: string): EvidenceView {
    const row = this.evidenceRow(id);
    if (row === undefined) throw webNotFound(`Evidence not found: ${id}`);
    return this.evidenceView(row);
  }

  starEvidence(
    evidenceId: string,
    input: { starred: boolean },
    ifMatch: unknown,
    idempotencyKey: string,
  ): EvidenceView {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `PUT /api/evidence/${evidenceId}/bookmark|${idempotencyKey}`,
      webRequestHash({ evidenceId, ifMatch: expected, starred: input.starred }),
      () => {
        const row = this.evidenceRow(evidenceId);
        if (row === undefined) throw webNotFound(`Evidence not found: ${evidenceId}`);
        if (row.version !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '证据版本已变化，请重新读取', {
            extras: { currentVersion: row.version },
          });
        }
        const wanted = input.starred ? 1 : 0;
        if (row.starred !== wanted) {
          const updated = this.db()
            .prepare('UPDATE evidence SET starred = ?, version = version + 1 WHERE id = ? AND version = ?')
            .run(wanted, evidenceId, expected);
          if (updated.changes !== 1) {
            throw new WebApplicationError(412, 'VERSION_CONFLICT', '证据版本已变化，请重新读取', {
              extras: { currentVersion: row.version },
            });
          }
          this.host.screwStore.appendActivity({
            kind: 'evidence.bookmarked',
            actor: 'operator',
            taskId: row.task_id,
            message: input.starred ? `收藏证据 ${evidenceId}。` : `取消收藏证据 ${evidenceId}。`,
            data: { evidenceId, starred: input.starred },
          });
        }
        return { statusCode: 200, body: this.evidenceView(this.evidenceRow(evidenceId) as EvidenceRow) };
      },
    );
    return result.body;
  }

  previewEvidence(id: string): {
    state: 'ready' | 'unsupported' | 'missing' | 'expired';
    text: string | null;
    truncated: boolean;
    reason: string | null;
  } {
    const row = this.evidenceRow(id);
    if (row === undefined) throw webNotFound(`Evidence not found: ${id}`);
    try {
      const buffer = this.host.screwEvidence.readEvidence(id);
      if (!isPreviewText(row.media_type)) {
        return { state: 'unsupported', text: null, truncated: false, reason: '该媒体类型暂不支持预览' };
      }
      const whole = buffer.toString('utf8');
      if (whole.length === 0) {
        return { state: 'unsupported', text: null, truncated: false, reason: '证据内容为空' };
      }
      const truncated = whole.length > 65_536;
      return { state: 'ready', text: whole.slice(0, 65_536), truncated, reason: null };
    } catch {
      return { state: 'missing', text: null, truncated: false, reason: '证据文件不可读' };
    }
  }

  readEvidenceFile(id: string): { name: string; mediaType: string; bytes: Buffer } {
    const row = this.evidenceRow(id);
    if (row === undefined) throw webNotFound(`Evidence not found: ${id}`);
    let bytes: Buffer;
    try {
      bytes = this.host.screwEvidence.readEvidence(id);
    } catch {
      throw new WebApplicationError(410, 'SOURCE_GONE', 'Evidence source is no longer available', {
        extras: { code: 'SOURCE_GONE' },
      });
    }
    const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
    return { name: this.evidenceFileName(row, metadata), mediaType: row.media_type, bytes };
  }

  private findingView(
    row: FindingRow,
    staleReportIds: string[] = [],
    includeHistory = true,
  ): WebFindingView {
    const db = this.db();
    const history = includeHistory
      ? (db
          .prepare(
            `SELECT verdict, note, evidence_refs_json, verified_by, created_at, finding_version
             FROM finding_verifications WHERE finding_id = ? ORDER BY rowid DESC`,
          )
          .all(row.id) as unknown as FindingVerificationRow[]).map((entry) => ({
          status: entry.verdict,
          note: entry.note.length <= 500 ? entry.note : `${entry.note.slice(0, 497)}...`,
          evidenceIds: parseJson<string[]>(entry.evidence_refs_json, []),
          version: entry.finding_version ?? row.revision,
          actor: entry.verified_by,
          reviewedAt: entry.created_at,
        }))
      : [];
    return {
      findingId: row.id,
      taskId: row.task_id,
      title: row.title,
      severity: row.severity,
      status: row.status,
      summary: clipSummary(row.summary),
      advice: '请依据关联证据人工复核后提交 verified 或 rejected。',
      evidenceIds: parseJson<string[]>(row.evidence_refs_json, []),
      createdAt: row.created_at,
      version: row.revision,
      history,
      staleReportIds,
    };
  }

  private reportSourceDigest(taskId: string): string {
    const db = this.db();
    const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) ?? null;
    const intents = db
      .prepare('SELECT * FROM intents WHERE task_id = ? ORDER BY id')
      .all(taskId);
    const activity = db
      .prepare(
        'SELECT id, occurred_at, kind, actor, task_id, message, event_id FROM activity WHERE task_id = ? ORDER BY id',
      )
      .all(taskId);
    const findings = db.prepare('SELECT * FROM findings WHERE task_id = ? ORDER BY id').all(taskId);
    const verifications = db
      .prepare(
        `SELECT v.* FROM finding_verifications v JOIN findings f ON f.id = v.finding_id
         WHERE f.task_id = ? ORDER BY v.id`,
      )
      .all(taskId);
    const evidence = db
      .prepare(
        'SELECT id, task_id, sha256, media_type, size, metadata_json, created_at, node_id, starred, version FROM evidence WHERE task_id = ? ORDER BY id',
      )
      .all(taskId);
    const approvals = db.prepare('SELECT * FROM approvals WHERE task_id = ? ORDER BY id').all(taskId);
    return createHash('sha256')
      .update(JSON.stringify({ task, intents, activity, findings, verifications, evidence, approvals }))
      .digest('hex');
  }

  private staleReportIdsForTask(taskId: string): string[] {
    const db = this.db();
    const report = db.prepare('SELECT id FROM reports WHERE task_id = ?').get(taskId) as
      | { id: string }
      | undefined;
    if (report === undefined) return [];
    const latest = db
      .prepare('SELECT source_digest FROM report_versions WHERE report_id = ? ORDER BY version DESC LIMIT 1')
      .get(report.id) as { source_digest: string } | undefined;
    if (latest === undefined) return [];
    return latest.source_digest === this.reportSourceDigest(taskId) ? [] : [report.id];
  }

  listFindings(query: Query): {
    items: WebFindingView[];
    total: number;
    counts: Record<'info' | 'low' | 'medium' | 'high' | 'critical', number>;
  } {
    const db = this.db();
    const baseWhere = this.findingWhere(query, false);
    const fullWhere = this.findingWhere(query, true);
    const total = this.allCount(
      `SELECT count(*) AS count FROM findings f ${fullWhere.sql}`,
      fullWhere.params,
    );
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset as number ?? 0));
    const countRows = db
      .prepare(
        `SELECT f.severity AS severity, count(*) AS count FROM findings f ${baseWhere.sql} GROUP BY f.severity`,
      )
      .all(...baseWhere.params) as Array<{ severity: string; count: number }>;
    const counts = { info: 0, low: 0, medium: 0, high: 0, critical: 0 };
    for (const entry of countRows) {
      if (entry.severity in counts) counts[entry.severity as keyof typeof counts] = entry.count;
    }
    const rows = db
      .prepare(
        `SELECT f.* FROM findings f ${fullWhere.sql} ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...fullWhere.params, limit, offset) as unknown as FindingRow[];
    const stale = new Map<string, string[]>();
    return {
      items: rows.map((row) => {
        if (!stale.has(row.task_id)) stale.set(row.task_id, this.staleReportIdsForTask(row.task_id));
        return this.findingView(row, stale.get(row.task_id));
      }),
      total,
      counts,
    };
  }

  exportFindings(query: Query): WebFindingView[] {
    const db = this.db();
    const filter = this.findingWhere(query, true);
    const rows = db
      .prepare(
        `SELECT f.* FROM findings f ${filter.sql} ORDER BY f.created_at DESC, f.id DESC`,
      )
      .all(...filter.params) as unknown as FindingRow[];
    const stale = new Map<string, string[]>();
    return rows.map((row) => {
      if (!stale.has(row.task_id)) stale.set(row.task_id, this.staleReportIdsForTask(row.task_id));
      return this.findingView(row, stale.get(row.task_id));
    });
  }

  private findingWhere(
    query: Query,
    includeSeverity: boolean,
  ): { sql: string; params: Array<string | number> } {
    const where: string[] = [];
    const params: Array<string | number> = [];
    const text = typeof query.query === 'string' ? query.query : undefined;
    if (text !== undefined && text.trim() !== '') {
      const term = escapeLike(text);
      where.push(
        "(lower(f.id) LIKE lower(?) ESCAPE '\\' OR lower(f.title) LIKE lower(?) ESCAPE '\\' OR lower(f.summary) LIKE lower(?) ESCAPE '\\')",
      );
      params.push(term, term, term);
    }
    if (typeof query.taskId === 'string') {
      where.push('f.task_id = ?');
      params.push(query.taskId);
    }
    if (typeof query.evidenceId === 'string') {
      where.push('EXISTS (SELECT 1 FROM json_each(f.evidence_refs_json) je WHERE je.value = ?)');
      params.push(query.evidenceId);
    }
    if (includeSeverity && typeof query.severity === 'string') {
      where.push('f.severity = ?');
      params.push(query.severity);
    }
    if (typeof query.status === 'string') {
      where.push('f.status = ?');
      params.push(query.status);
    }
    if (typeof query.from === 'string') {
      where.push('f.created_at >= ?');
      params.push(isoDayStart(query.from));
    }
    if (typeof query.to === 'string') {
      where.push('f.created_at <= ?');
      params.push(isoDayEnd(query.to));
    }
    return {
      sql: where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`,
      params,
    };
  }

  private findingRow(id: string): FindingRow | undefined {
    return this.db().prepare('SELECT * FROM findings WHERE id = ?').get(id) as FindingRow | undefined;
  }

  getFinding(id: string): WebFindingView {
    const row = this.findingRow(id);
    if (row === undefined) throw webNotFound(`Finding not found: ${id}`);
    return this.findingView(row, this.staleReportIdsForTask(row.task_id));
  }

  reviewFinding(
    findingId: string,
    input: { status: 'verified' | 'rejected'; note: string; evidenceIds: string[] },
    ifMatch: unknown,
    idempotencyKey: string,
  ): WebFindingView {
    if (input.note.trim() === '') {
      throw webValidationFailed([{ field: 'note', reason: '复核依据不能仅为空白' }]);
    }
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `POST /api/findings/${findingId}/reviews|${idempotencyKey}`,
      webRequestHash({ findingId, ifMatch: expected, ...input }),
      () => {
        const row = this.findingRow(findingId);
        if (row === undefined) throw webNotFound(`Finding not found: ${findingId}`);
        if (row.status !== 'candidate') {
          throw new WebApplicationError(409, 'STATE_CHANGED', '发现已处理或状态已变化', {
            extras: { currentVersion: row.revision },
          });
        }
        if (row.revision !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '发现版本已变化，请重新读取', {
            extras: { currentVersion: row.revision },
          });
        }
        const seen = new Set<string>();
        for (const evidenceId of input.evidenceIds) {
          if (seen.has(evidenceId)) continue;
          seen.add(evidenceId);
          const evidence = this.db()
            .prepare('SELECT task_id FROM evidence WHERE id = ?')
            .get(evidenceId) as { task_id: string } | undefined;
          if (evidence === undefined || evidence.task_id !== row.task_id) {
            throw webReferenceInvalid('evidenceIds', `Evidence ${evidenceId} 不属于该任务`);
          }
        }
        try {
          this.host.screwFindings.verifyFinding(findingId, {
            verdict: input.status,
            note: input.note,
            evidenceRefs: input.evidenceIds,
            verifiedBy: 'operator',
          });
        } catch (error) {
          if (error instanceof WebApplicationError) throw error;
          throw webValidationFailed([
            { field: 'review', reason: error instanceof Error ? error.message : String(error) },
          ]);
        }
        const updated = this.findingRow(findingId) as FindingRow;
        return {
          statusCode: 200,
          body: this.findingView(updated, this.staleReportIdsForTask(updated.task_id)),
        };
      },
    );
    return result.body;
  }

  // ---------------------------------------------------------------- M6.3

  private reportJobView(row: ReportJobRow): WebReportJobView {
    return {
      jobId: row.id,
      taskId: row.task_id,
      reportId: row.report_id,
      status: row.status,
      version: row.version,
      previousVersion: row.previous_version,
      retryable: row.retryable === 1,
      reason: row.reason,
      updatedAt: row.updated_at,
    };
  }

  private reportJobRow(id: string): ReportJobRow | undefined {
    return this.db().prepare('SELECT * FROM report_jobs WHERE id = ?').get(id) as
      | ReportJobRow
      | undefined;
  }

  private reportParts(taskId: string): {
    task: unknown;
    engagement: unknown;
    approvals: unknown[];
    findings: WebFindingView[];
    evidence: EvidenceView[];
  } {
    const db = this.db();
    const taskRow = this.requireTask(taskId);
    const task = presentTask(db, taskRow as never);
    const rawTask = taskRow as unknown as { engagement_snapshot_json?: string | null; engagement_id: string };
    let engagement: unknown;
    if (typeof rawTask.engagement_snapshot_json === 'string' && rawTask.engagement_snapshot_json !== '') {
      engagement = parseJson<unknown>(rawTask.engagement_snapshot_json, null);
    } else if (rawTask.engagement_snapshot_json === null || rawTask.engagement_snapshot_json === undefined) {
      const eng = db.prepare('SELECT * FROM engagements WHERE id = ?').get(rawTask.engagement_id) as
        | Record<string, unknown>
        | undefined;
      engagement = eng === undefined ? null : snapshotEngagement(eng as never);
    }
    if (engagement === null || engagement === undefined) {
      throw new Error('Task has no engagement snapshot');
    }
    const approvals = (db
      .prepare('SELECT * FROM approvals WHERE task_id = ? ORDER BY requested_at ASC, id ASC')
      .all(taskId) as unknown as WebApprovalRow[]).map((row) => presentApproval(db, row));
    const findings = (db
      .prepare('SELECT * FROM findings WHERE task_id = ? ORDER BY created_at ASC, id ASC')
      .all(taskId) as unknown as FindingRow[]).map((row) => this.findingView(row, []));
    const evidenceRows = db
      .prepare(
        'SELECT id, task_id, sha256, media_type, size, metadata_json, created_at, node_id, starred, version FROM evidence WHERE task_id = ? ORDER BY created_at ASC, id ASC',
      )
      .all(taskId) as unknown as EvidenceRow[];
    const evidence = evidenceRows.map((row) => this.evidenceView(row));
    return { task, engagement, approvals, findings, evidence };
  }

  private reportSections(taskId: string, parts: ReturnType<WebResultsService['reportParts']>): Array<{ title: string; body: string; links: unknown[] }> {
    const task = parts.task as { name?: string; status?: string };
    return [
      {
        title: '任务概况',
        body: `任务「${task.name ?? taskId}」当前状态：${task.status ?? 'unknown'}。安全发现 ${parts.findings.length} 条，证据 ${parts.evidence.length} 条。`,
        links: [],
      },
      {
        title: '安全发现',
        body:
          parts.findings.length === 0
            ? '当前没有安全发现。'
            : parts.findings.filter((finding) => finding.status !== 'rejected').map((finding) => `[${finding.status}] ${finding.title}`).join('\n'),
        links: [],
      },
      {
        title: '证据',
        body: `共 ${parts.evidence.length} 条证据，详见 evidence 数组与固定版本快照。`,
        links: [],
      },
    ];
  }

  private reportSnapshotFor(
    reportId: string,
    taskId: string,
    version: number,
    asOf: string,
    generatedAt: string,
  ): ReportSnapshotView {
    const parts = this.reportParts(taskId);
    return {
      reportId,
      taskId,
      version,
      asOf,
      generatedAt,
      ...parts,
      sections: this.reportSections(taskId, parts),
      formats: [...REPORT_FORMATS],
    };
  }

  private reportMarkdown(snapshot: ReportSnapshotView): string {
    const task = snapshot.task as { name?: string; status?: string };
    const lines: string[] = [
      `# Screwllum Report: ${task.name ?? snapshot.taskId}`,
      '',
      `- Task: ${snapshot.taskId}`,
      `- Report: ${snapshot.reportId} v${snapshot.version}`,
      `- As of: ${snapshot.asOf}`,
      `- Generated: ${snapshot.generatedAt}`,
      '',
    ];
    for (const section of snapshot.sections) {
      lines.push(`## ${section.title}`, '', section.body, '');
    }
    lines.push('## Findings', '');
    if (snapshot.findings.length === 0) lines.push('No findings recorded.', '');
    for (const finding of snapshot.findings) {
      lines.push(`### ${finding.findingId} — ${finding.title}`, '');
      lines.push(`- Severity: ${finding.severity}`);
      lines.push(`- Status: ${finding.status}`);
      lines.push(`- Version: ${finding.version}`, '', finding.summary, '');
    }
    return lines.join('\n');
  }

  private listReportHead(taskRow: { id: string; title: string }): {
    taskId: string;
    taskName: string;
    reportId: string | null;
    latestVersion: number | null;
    stale: boolean;
    asOf: string | null;
    jobId: string | null;
    canGenerate: boolean;
    reason: string | null;
  } {
    const db = this.db();
    const report = db.prepare('SELECT id FROM reports WHERE task_id = ?').get(taskRow.id) as
      | { id: string }
      | undefined;
    const latest = report === undefined
      ? undefined
      : (db
          .prepare('SELECT version, as_of, source_digest FROM report_versions WHERE report_id = ? ORDER BY version DESC LIMIT 1')
          .get(report.id) as { version: number; as_of: string; source_digest: string } | undefined);
    const job = db
      .prepare('SELECT id FROM report_jobs WHERE task_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1')
      .get(taskRow.id) as { id: string } | undefined;
    const stale =
      latest !== undefined && report !== undefined && latest.source_digest !== this.reportSourceDigest(taskRow.id);
    return {
      taskId: taskRow.id,
      taskName: taskRow.title,
      reportId: report?.id ?? null,
      latestVersion: latest?.version ?? null,
      stale,
      asOf: latest?.as_of ?? null,
      jobId: job?.id ?? null,
      canGenerate: true,
      reason: null,
    };
  }

  listReports(query: Query): {
    items: Array<ReturnType<WebResultsService['listReportHead']>>;
    total: number;
  } {
    const db = this.db();
    const taskRows = db
      .prepare('SELECT id, title FROM tasks ORDER BY updated_at DESC, id DESC')
      .all() as Array<{ id: string; title: string }>;
    let items = taskRows.map((row) => this.listReportHead(row));
    const q = typeof query.query === 'string' ? query.query.trim().toLowerCase() : '';
    if (q !== '') {
      items = items.filter(
        (item) =>
          item.taskId.toLowerCase().includes(q) ||
          item.taskName.toLowerCase().includes(q) ||
          (item.reportId ?? '').toLowerCase().includes(q),
      );
    }
    if (typeof query.taskId === 'string') items = items.filter((item) => item.taskId === query.taskId);
    if (typeof query.stale === 'boolean') items = items.filter((item) => item.stale === query.stale);
    const total = items.length;
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset as number ?? 0));
    return { items: items.slice(offset, offset + limit), total };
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

  generateReport(taskId: string, idempotencyKey: string): WebReportJobView {
    const result = this.idempotent(
      `POST /api/tasks/${taskId}/reports|${idempotencyKey}`,
      webRequestHash({ taskId }),
      () => {
        this.requireTask(taskId);
        const db = this.db();
        const active = db
          .prepare(
            "SELECT * FROM report_jobs WHERE task_id = ? AND status IN ('queued','running') ORDER BY created_at DESC LIMIT 1",
          )
          .get(taskId) as ReportJobRow | undefined;
        if (active !== undefined) {
          return { statusCode: 202, body: this.reportJobView(active) };
        }
        let report = db.prepare('SELECT * FROM reports WHERE task_id = ?').get(taskId) as
          | ReportRow
          | undefined;
        const now = new Date().toISOString();
        if (report === undefined) {
          report = { id: newId('rpt'), task_id: taskId, created_at: now };
          db.prepare('INSERT INTO reports (id, task_id, created_at) VALUES (?, ?, ?)').run(
            report.id,
            report.task_id,
            report.created_at,
          );
        }
        const previous = db
          .prepare('SELECT COALESCE(MAX(version), 0) AS max FROM report_versions WHERE report_id = ?')
          .get(report.id) as { max: number };
        const job: ReportJobRow = {
          id: newId('rptjob'),
          task_id: taskId,
          report_id: report.id,
          status: 'queued',
          version: null,
          previous_version: previous.max > 0 ? previous.max : null,
          retryable: 0,
          reason: null,
          created_at: now,
          updated_at: now,
        };
        db.prepare(
          `INSERT INTO report_jobs (id, task_id, report_id, status, version, previous_version, retryable, reason, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          job.id,
          job.task_id,
          job.report_id,
          job.status,
          job.version,
          job.previous_version,
          job.retryable,
          job.reason,
          job.created_at,
          job.updated_at,
        );
        setImmediate(() => this.runReportJob(job.id));
        return { statusCode: 202, body: this.reportJobView(job) };
      },
    );
    return result.body;
  }

  private runReportJob(jobId: string): void {
    const db = this.db();
    try {
      const job = this.reportJobRow(jobId);
      if (job === undefined || job.status !== 'queued') return;
      const now = new Date().toISOString();
      db.prepare("UPDATE report_jobs SET status = 'running', updated_at = ? WHERE id = ?").run(now, jobId);
      const next = (db
        .prepare('SELECT COALESCE(MAX(version), 0) AS max FROM report_versions WHERE report_id = ?')
        .get(job.report_id) as { max: number }).max + 1;
      const asOf = new Date().toISOString();
      const snapshot = this.reportSnapshotFor(job.report_id, job.task_id, next, asOf, new Date().toISOString());
      const sourceDigest = this.reportSourceDigest(job.task_id);
      const markdown = this.reportMarkdown(snapshot);
      db.prepare(
        `INSERT INTO report_versions (report_id, version, generated_at, as_of, source_digest, snapshot_json, markdown)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(job.report_id, next, snapshot.generatedAt, snapshot.asOf, sourceDigest, JSON.stringify(snapshot), markdown);
      db.prepare(
        `UPDATE report_jobs
         SET status = 'succeeded', version = ?, previous_version = ?, retryable = 0, reason = NULL, updated_at = ?
         WHERE id = ?`,
      ).run(next, job.previous_version, new Date().toISOString(), jobId);
    } catch (error) {
      try {
        db.prepare(
          `UPDATE report_jobs
           SET status = 'failed', retryable = 1, reason = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
          (error instanceof Error ? error.message : String(error)).slice(0, 500),
          new Date().toISOString(),
          jobId,
        );
      } catch {
        // keep the original failure for the job reader
      }
    }
  }

  private recoverReportJobs(): void {
    try {
      const now = new Date().toISOString();
      this.db()
        .prepare(
          "UPDATE report_jobs SET status = 'failed', retryable = 1, reason = ?, updated_at = ? WHERE status IN ('queued','running')",
        )
        .run('服务重启，报告作业中断，可重新生成', now);
    } catch {
      // The reports table may not exist when a non-Web runtime opens an older database.
    }
  }

  getReportJob(jobId: string): WebReportJobView {
    const job = this.reportJobRow(jobId);
    if (job === undefined) throw webNotFound(`Report job not found: ${jobId}`);
    return this.reportJobView(job);
  }

  private reportVersionRow(reportId: string, version: number): ReportVersionRow | undefined {
    return this.db()
      .prepare(
        'SELECT report_id, version, generated_at, as_of, source_digest, snapshot_json, markdown FROM report_versions WHERE report_id = ? AND version = ?',
      )
      .get(reportId, version) as ReportVersionRow | undefined;
  }

  getReport(reportId: string, version: number): ReportSnapshotView {
    const row = this.reportVersionRow(reportId, version);
    if (row === undefined) throw webNotFound(`Report version not found: ${reportId} v${version}`);
    return parseJson<ReportSnapshotView>(row.snapshot_json, undefined as never);
  }

  readReportFile(reportId: string, version: number, format: 'json' | 'md'): {
    name: string;
    mediaType: string;
    bytes: Buffer;
  } {
    const row = this.reportVersionRow(reportId, version);
    if (row === undefined) throw webNotFound(`Report version not found: ${reportId} v${version}`);
    if (format === 'md') {
      return {
        name: `screwllum-report-${reportId}-v${version}.md`,
        mediaType: 'text/markdown; charset=utf-8',
        bytes: Buffer.from(row.markdown, 'utf8'),
      };
    }
    return {
      name: `screwllum-report-${reportId}-v${version}.json`,
      mediaType: 'application/json; charset=utf-8',
      bytes: Buffer.from(row.snapshot_json, 'utf8'),
    };
  }
  // ---------------------------------------------------------------- Knowledge (KB-01..13)

  private knowledgeTags(text: string): string[] {
    return JSON.parse(text) as string[];
  }

  private knowledgeDocRow(id: string): any | undefined {
    return this.db().prepare('SELECT * FROM knowledge_documents WHERE id = ?').get(id) as any;
  }

  private knowledgeRevisionRow(id: string, revision: number): any | undefined {
    return this.db()
      .prepare('SELECT * FROM knowledge_revisions WHERE document_id = ? AND revision = ?')
      .get(id, revision) as any;
  }

  private knowledgeRevisionView(row: any): any {
    return {
      documentId: row.document_id,
      revision: row.revision,
      title: row.title,
      categoryId: row.category_id,
      tags: JSON.parse(row.tags_json),
      body: row.body,
      sources: JSON.parse(row.sources_json),
      createdAt: row.created_at,
      restoredFrom: row.restored_from ?? null,
    };
  }

  private knowledgeDocumentView(row: any): any {
    const current = this.knowledgeRevisionRow(row.id, row.current_revision);
    if (current === undefined) throw new Error(`Knowledge current revision missing: ${row.id}`);
    const sources = JSON.parse(current.sources_json) as Array<{ taskId?: string }>;
    return {
      documentId: row.id,
      version: row.version,
      current: this.knowledgeRevisionView(current),
      archived: row.archived === 1,
      starred: row.starred === 1,
      referencedBy: [...new Set(sources.map((item) => item.taskId).filter((x): x is string => typeof x === 'string'))],
      updatedAt: row.updated_at,
    };
  }

  private knowledgeRequire(id: string): any {
    const row = this.knowledgeDocRow(id);
    if (row === undefined) throw webNotFound(`Document not found: ${id}`);
    return row;
  }

  private knowledgeValidateInput(input: any): void {
    const category = this.db().prepare('SELECT id FROM knowledge_categories WHERE id = ?').get(input.categoryId);
    if (category === undefined) throw webReferenceInvalid('categoryId', `分类不存在：${input.categoryId}`);
    for (const source of input.sources ?? []) {
      const table = source.type === 'evidence' ? 'evidence' : 'findings';
      const row = this.db().prepare(`SELECT task_id FROM ${table} WHERE id = ?`).get(source.id) as { task_id?: string } | undefined;
      if (row === undefined || row.task_id !== source.taskId) {
        throw webReferenceInvalid('sources', `来源不存在或不属于该任务：${source.id}`);
      }
    }
  }

  private knowledgeEmit(row: any): void {
    this.host.screwEvents.append({
      type: 'knowledge.updated',
      payload: {
        documentId: row.id,
        revision: row.current_revision,
        version: row.version,
        archived: row.archived === 1,
      } as unknown as JsonValue,
    });
  }

  listKnowledgeCategories(): any[] {
    return (this.db().prepare(
      `SELECT c.id, c.name,
        (SELECT count(*) FROM knowledge_documents d JOIN knowledge_revisions r
          ON r.document_id = d.id AND r.revision = d.current_revision
          WHERE d.archived = 0 AND r.category_id = c.id) AS count
       FROM knowledge_categories c ORDER BY c.rowid ASC`,
    ).all() as any[]).map((row) => ({ categoryId: row.id, name: row.name, count: row.count }));
  }

  createKnowledgeCategory(input: { name: string }, key: string): any {
    return this.idempotent(
      `POST /api/knowledge/categories|${key}`,
      webRequestHash({ name: input.name.trim() }),
      () => {
        const name = input.name.trim();
        if (name === '') throw webValidationFailed([{ field: 'name', reason: '分类名称不能为空' }]);
        const db = this.db();
        const existing = db.prepare('SELECT id FROM knowledge_categories WHERE name_norm = ?').get(name.toLowerCase());
        if (existing !== undefined) {
          throw new WebApplicationError(409, 'STATE_CHANGED', '已存在同名分类');
        }
        const id = newId('kcat');
        db.prepare('INSERT INTO knowledge_categories (id, name, name_norm, created_at) VALUES (?, ?, ?, ?)')
          .run(id, name, name.toLowerCase(), new Date().toISOString());
        return { statusCode: 201, body: { categoryId: id, name, count: 0 } };
      },
    ).body;
  }

  listKnowledgeDocuments(query: Query): { items: any[]; total: number } {
    const db = this.db();
    const rows = db.prepare('SELECT * FROM knowledge_documents ORDER BY updated_at DESC, id ASC').all() as any[];
    let views = rows.map((row) => this.knowledgeDocumentView(row));
    const needle = typeof query.query === 'string' ? query.query.trim().toLowerCase() : '';
    if (needle !== '') {
      views = views.filter((view) => JSON.stringify([
        view.documentId, view.current.title, view.current.body, view.current.tags, view.current.sources,
      ]).toLowerCase().includes(needle));
    }
    if (typeof query.categoryId === 'string') views = views.filter((view) => view.current.categoryId === query.categoryId);
    if (typeof query.taskId === 'string') views = views.filter((view) => view.referencedBy.includes(query.taskId));
    if (typeof query.findingId === 'string') views = views.filter((view) => view.current.sources.some((s: any) => s.type === 'finding' && s.id === query.findingId));
    if (typeof query.evidenceId === 'string') views = views.filter((view) => view.current.sources.some((s: any) => s.type === 'evidence' && s.id === query.evidenceId));
    if (typeof query.starred === 'boolean') views = views.filter((view) => view.starred === query.starred);
    if (typeof query.tag === 'string') views = views.filter((view) => view.current.tags.includes(query.tag));
    const archived = typeof query.archived === 'boolean' ? query.archived : false;
    views = views.filter((view) => view.archived === archived);
    const total = views.length;
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit as number ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset as number ?? 0));
    return { items: views.slice(offset, offset + limit), total };
  }

  createKnowledgeDocument(input: any, key: string): any {
    return this.idempotent(
      `POST /api/knowledge/documents|${key}`,
      webRequestHash(input),
      () => {
        this.knowledgeValidateInput(input);
        const db = this.db();
        const id = newId('kdoc');
        const now = new Date().toISOString();
        db.prepare(`INSERT INTO knowledge_documents
          (id, version, current_revision, archived, starred, created_at, updated_at)
          VALUES (?, 1, 1, 0, 0, ?, ?)`).run(id, now, now);
        db.prepare(`INSERT INTO knowledge_revisions
          (document_id, revision, title, category_id, tags_json, body, sources_json, created_at, restored_from)
          VALUES (?, 1, ?, ?, ?, ?, ?, ?, NULL)`).run(
          id, input.title, input.categoryId, JSON.stringify(input.tags), input.body, JSON.stringify(input.sources), now,
        );
        const row = this.knowledgeDocRow(id);
        this.knowledgeEmit(row);
        return { statusCode: 201, body: this.knowledgeDocumentView(row) };
      },
    ).body;
  }

  getKnowledgeDocument(id: string): any {
    return this.knowledgeDocumentView(this.knowledgeRequire(id));
  }

  editKnowledgeDocument(id: string, input: any, ifMatch: unknown, key: string): any {
    const expected = parseIfMatch(ifMatch);
    return this.idempotent(
      `PUT /api/knowledge/documents/${id}|${key}`,
      webRequestHash({ ifMatch: expected, input }),
      () => {
        const row = this.knowledgeRequire(id);
        if (row.version !== expected) throw new WebApplicationError(412, 'VERSION_CONFLICT', '文档版本已变化，请重新读取', { extras: { currentVersion: row.version } });
        if (row.archived === 1) throw new WebApplicationError(409, 'STATE_CHANGED', '归档文档需先恢复后再编辑');
        this.knowledgeValidateInput(input);
        const db = this.db();
        const now = new Date().toISOString();
        const nextRevision = row.current_revision + 1;
        db.prepare(`INSERT INTO knowledge_revisions
          (document_id, revision, title, category_id, tags_json, body, sources_json, created_at, restored_from)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`).run(
          id, nextRevision, input.title, input.categoryId, JSON.stringify(input.tags), input.body, JSON.stringify(input.sources), now,
        );
        db.prepare('UPDATE knowledge_documents SET current_revision = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(nextRevision, now, id);
        const updated = this.knowledgeDocRow(id);
        this.knowledgeEmit(updated);
        return { statusCode: 200, body: this.knowledgeDocumentView(updated) };
      },
    ).body;
  }

  listKnowledgeRevisions(id: string, limit: number, offset: number): { items: any[]; total: number } {
    const db = this.db();
    this.knowledgeRequire(id);
    const total = (db.prepare('SELECT COUNT(*) AS count FROM knowledge_revisions WHERE document_id = ?').get(id) as { count: number }).count;
    const rows = db.prepare(
      'SELECT * FROM knowledge_revisions WHERE document_id = ? ORDER BY revision DESC LIMIT ? OFFSET ?',
    ).all(id, limit, offset) as any[];
    return { items: rows.map((row) => this.knowledgeRevisionView(row)), total };
  }

  getKnowledgeRevision(id: string, revision: number): any {
    this.knowledgeRequire(id);
    const row = this.knowledgeRevisionRow(id, revision);
    if (row === undefined) throw webNotFound(`Revision not found: ${id} v${revision}`);
    if (row.body === null) throw new WebApplicationError(410, 'SOURCE_GONE', '该修订正文已不可用');
    return this.knowledgeRevisionView(row);
  }

  restoreKnowledgeRevision(id: string, revision: number, ifMatch: unknown, key: string): any {
    const expected = parseIfMatch(ifMatch);
    return this.idempotent(
      `POST /api/knowledge/documents/${id}/revisions/${revision}/restore|${key}`,
      webRequestHash({ ifMatch: expected, revision }),
      () => {
        const row = this.knowledgeRequire(id);
        if (row.version !== expected) throw new WebApplicationError(412, 'VERSION_CONFLICT', '文档版本已变化，请重新读取', { extras: { currentVersion: row.version } });
        if (row.archived === 1) throw new WebApplicationError(409, 'STATE_CHANGED', '归档文档需先恢复后再恢复历史');
        const target = this.knowledgeRevisionRow(id, revision);
        if (target === undefined) throw webNotFound(`Revision not found: ${id} v${revision}`);
        if (target.body === null) throw new WebApplicationError(410, 'SOURCE_GONE', '该修订正文已不可用');
        if (revision === row.current_revision) throw new WebApplicationError(409, 'STATE_CHANGED', '当前修订无需恢复');
        const db = this.db();
        const now = new Date().toISOString();
        const nextRevision = row.current_revision + 1;
        db.prepare(`INSERT INTO knowledge_revisions
          (document_id, revision, title, category_id, tags_json, body, sources_json, created_at, restored_from)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          id, nextRevision, target.title, target.category_id, target.tags_json, target.body, target.sources_json, now, revision,
        );
        db.prepare('UPDATE knowledge_documents SET current_revision = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(nextRevision, now, id);
        const updated = this.knowledgeDocRow(id);
        this.knowledgeEmit(updated);
        return { statusCode: 200, body: this.knowledgeDocumentView(updated) };
      },
    ).body;
  }

  setKnowledgeDocumentFlag(
    id: string,
    field: 'archived' | 'starred',
    value: boolean,
    ifMatch: unknown,
    key: string,
    action: string,
  ): any {
    const expected = parseIfMatch(ifMatch);
    return this.idempotent(
      `${action} /api/knowledge/documents/${id}/${field === 'archived' ? 'archive' : 'bookmark'}|${key}`,
      webRequestHash({ ifMatch: expected, value }),
      () => {
        const row = this.knowledgeRequire(id);
        if (row.version !== expected) throw new WebApplicationError(412, 'VERSION_CONFLICT', '文档版本已变化，请重新读取', { extras: { currentVersion: row.version } });
        const db = this.db();
        const now = new Date().toISOString();
        db.prepare(`UPDATE knowledge_documents SET ${field} = ?, version = version + 1, updated_at = ? WHERE id = ?`)
          .run(value ? 1 : 0, now, id);
        const updated = this.knowledgeDocRow(id);
        this.knowledgeEmit(updated);
        return { statusCode: 200, body: this.knowledgeDocumentView(updated) };
      },
    ).body;
  }

  importKnowledgeDraft(
    filename: string,
    mediaType: string,
    bytes: Buffer,
    key: string,
  ): any {
    return this.idempotent(
      `POST /api/knowledge/import|${key}`,
      webRequestHash({ filename, mediaType, sha256: createHash('sha256').update(bytes).digest('hex') }),
      () => {
        const lower = filename.toLowerCase();
        if (!(lower.endsWith('.md') || lower.endsWith('.markdown') || lower.endsWith('.txt'))) {
          throw new WebApplicationError(415, 'UNSUPPORTED_MEDIA', '只支持 UTF-8 的 Markdown 或 TXT 文件');
        }
        if (bytes.length === 0 || bytes.length > 1024 * 1024) {
          if (bytes.length > 1024 * 1024) throw new WebApplicationError(413, 'FILE_TOO_LARGE', '文件不能超过 1 MiB');
          throw webValidationFailed([{ field: 'file', reason: '文件不能为空' }]);
        }
        let text: string;
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          throw new WebApplicationError(415, 'UNSUPPORTED_MEDIA', '文件不是有效的 UTF-8 文本');
        }
        if (text.includes('\u0000')) throw new WebApplicationError(415, 'UNSUPPORTED_MEDIA', '文件不是有效的文本');
        const lines = text.replaceAll('\r\n', '\n').split('\n');
        let title = lines[0]?.match(/^#\s+(.+?)\s*$/)?.[1]?.trim() ?? '';
        let body = text;
        if (title !== '') {
          lines.shift();
          body = lines.join('\n').replace(/^\n+/, '');
        } else {
          title = filename.replace(/\.[^.]+$/, '').trim();
        }
        if (title === '') title = '新文档';
        if (title.length > 120) title = `${title.slice(0, 117)}...`;
        if (body.trim() === '') throw webValidationFailed([{ field: 'file', reason: 'Markdown 正文不能为空' }]);
        if (body.length > 40000) throw webValidationFailed([{ field: 'file', reason: '正文不能超过 40000 字符' }]);
        return { statusCode: 200, body: { title, body, warnings: [] } };
      },
    ).body;
  }


  readKnowledgeRevisionFile(id: string, revision: number): { name: string; mediaType: string; bytes: Buffer } {
    const row = this.getKnowledgeRevision(id, revision);
    const heading = `# ${row.title}\n`;
    const body = row.body.startsWith(heading) ? row.body : `${heading}\n${row.body}`;
    return {
      name: `${id}-v${revision}.md`,
      mediaType: 'text/markdown; charset=utf-8',
      bytes: Buffer.from(body, 'utf8'),
    };
  }

}

export const WebResultsPlugin: Plugin.Object<undefined> = {
  name: 'screw-web-results',
  inject: [
    'screwStore',
    'screwEvents',
    'screwIdempotency',
    'screwEvidence',
    'screwFindings',
  ],
  apply(ctx: Context): void {
    new WebResultsService(ctx);
  },
};
