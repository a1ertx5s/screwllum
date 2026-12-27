import type { DatabaseSync } from 'node:sqlite';
import type { JsonObject, JsonValue } from '@screwllum/core';

export interface WebApprovalRow {
  id: string;
  task_id: string;
  intent_id: string | null;
  capability: string;
  action_digest: string;
  risk: string;
  summary: string;
  details_json: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled';
  requested_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_reason: string | null;
  version: number | null;
  node_id: string | null;
  engagement_id: string | null;
  engagement_version: number | null;
  title: string | null;
  initiator: string | null;
  scope: string | null;
  preview: string | null;
  decision_source: string | null;
}

export interface WebApprovalView {
  approvalId: string;
  sessionId: string;
  taskId: string;
  nodeId: string;
  engagementId: string;
  version: number;
  engagementVersion: number;
  title: string;
  initiator: string;
  scope: string;
  preview: string;
  status: 'pending' | 'approved' | 'denied' | 'expired' | 'cancelled';
  createdAt: string;
  expiresAt: string;
  serverTime: string;
  result: {
    source: 'operator' | 'timeout' | 'withdrawn';
    actor: string | null;
    decidedAt: string;
    note: string | null;
    effect: string;
  } | null;
}

function jsonObject(text: string): JsonObject {
  try {
    const value = JSON.parse(text) as unknown;
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as JsonObject)
      : {};
  } catch {
    return {};
  }
}

function clip(value: string, max: number): string {
  const trimmed = value.trim();
  return (trimmed === '' ? '未提供' : trimmed).slice(0, max);
}

function taskContext(
  db: DatabaseSync,
  row: WebApprovalRow,
): { sessionId: string; engagementId: string; engagementVersion: number } {
  const session = db
    .prepare('SELECT session_id FROM chat_session_tasks WHERE task_id = ?')
    .get(row.task_id) as { session_id: string } | undefined;
  const task = db
    .prepare('SELECT engagement_id, engagement_version FROM tasks WHERE id = ?')
    .get(row.task_id) as { engagement_id: string; engagement_version: number | null } | undefined;
  return {
    sessionId: session?.session_id ?? 'unknown-session',
    engagementId: row.engagement_id ?? task?.engagement_id ?? 'unknown-engagement',
    engagementVersion: row.engagement_version ?? task?.engagement_version ?? 1,
  };
}

function defaultNodeId(db: DatabaseSync, row: WebApprovalRow): string {
  // The approval belongs to the Worker that is currently claiming its intent.
  // This is more reliable than looking for an arbitrary "running" worker when
  // all three Workers are waiting in parallel.
  if (row.intent_id !== null) {
    const claimed = db
      .prepare('SELECT claimed_by FROM intents WHERE id = ?')
      .get(row.intent_id) as { claimed_by: string | null } | undefined;
    const claimedNode =
      claimed?.claimed_by === null || claimed?.claimed_by === undefined
        ? undefined
        : `node-${claimed.claimed_by}`;
    if (
      claimedNode !== undefined &&
      db.prepare('SELECT 1 AS one FROM task_nodes WHERE task_id = ? AND node_id = ?').get(
        row.task_id,
        claimedNode,
      ) !== undefined
    ) {
      return claimedNode;
    }
  }
  if (row.node_id !== null && row.node_id.trim() !== '') return row.node_id;
  const running = db
    .prepare(
      `SELECT node_id FROM task_nodes
       WHERE task_id = ? AND role = 'worker' AND status = 'running'
       ORDER BY node_id LIMIT 1`,
    )
    .get(row.task_id) as { node_id: string } | undefined;
  return running?.node_id ?? 'node-worker-1';
}

/**
 * Fill the Web approval metadata once, at request time, using the current
 * task/node context. Legacy rows get safe defaults when read through M4.
 */
export function enrichApprovalForWeb(db: DatabaseSync, approvalId: string): void {
  const row = db.prepare('SELECT * FROM approvals WHERE id = ?').get(approvalId) as
    | WebApprovalRow
    | undefined;
  if (row === undefined) return;
  const context = taskContext(db, row);
  const details = jsonObject(row.details_json);
  const summary = clip(row.summary, 500);
  const title = clip(
    typeof details.title === 'string' ? details.title : row.summary,
    200,
  );
  const initiator =
    typeof details.initiator === 'string' && details.initiator !== ''
      ? details.initiator.slice(0, 120)
      : 'Worker';
  const scope =
    typeof details.scope === 'string' && details.scope !== ''
      ? details.scope.slice(0, 500)
      : clip(row.capability, 200);
  const preview =
    typeof details.preview === 'string' && details.preview !== ''
      ? details.preview.slice(0, 500)
      : summary;
  db.prepare(
    `UPDATE approvals
     SET node_id = COALESCE(NULLIF(node_id, ''), ?),
         engagement_id = COALESCE(engagement_id, ?),
         engagement_version = COALESCE(engagement_version, ?),
         title = COALESCE(title, ?),
         initiator = COALESCE(initiator, ?),
         scope = COALESCE(scope, ?),
         preview = COALESCE(preview, ?),
         version = COALESCE(version, 1)
     WHERE id = ?`,
  ).run(
    defaultNodeId(db, row),
    context.engagementId,
    context.engagementVersion,
    title,
    initiator,
    scope,
    preview,
    row.id,
  );
  db.prepare(
    `UPDATE task_nodes
     SET approval_id = ?, status = 'waiting', wait_reason = '等待审批',
         version = version + 1, updated_at = ?
     WHERE task_id = ? AND node_id = ? AND approval_id IS NULL
       AND status NOT IN ('completed', 'failed', 'cancelled')`,
  ).run(row.id, new Date().toISOString(), row.task_id, defaultNodeId(db, row));
}

export function presentApproval(
  db: DatabaseSync,
  approvalIdOrRow: string | WebApprovalRow,
  now: Date = new Date(),
): WebApprovalView | undefined {
  const row =
    typeof approvalIdOrRow === 'string'
      ? (db.prepare('SELECT * FROM approvals WHERE id = ?').get(approvalIdOrRow) as
          | WebApprovalRow
          | undefined)
      : approvalIdOrRow;
  if (row === undefined) return undefined;
  const context = taskContext(db, row);
  const status = row.status;
  const terminal = status !== 'pending';
  const source: 'operator' | 'timeout' | 'withdrawn' =
    status === 'expired'
      ? 'timeout'
      : status === 'cancelled'
        ? 'withdrawn'
        : row.decision_source === 'timeout'
          ? 'timeout'
          : row.decision_source === 'withdrawn'
            ? 'withdrawn'
            : 'operator';
  const effect =
    status === 'approved'
      ? '已批准，等待任务继续。'
      : status === 'denied'
        ? '已拒绝本次操作。'
        : status === 'expired'
          ? '审批已过期，未执行。'
          : status === 'cancelled'
            ? '审批已撤回。'
            : '';
  return {
    approvalId: row.id,
    sessionId: context.sessionId,
    taskId: row.task_id,
    nodeId: defaultNodeId(db, row),
    engagementId: context.engagementId,
    version: Math.max(1, row.version ?? 1),
    engagementVersion: context.engagementVersion,
    title: clip(row.title ?? row.summary, 200),
    initiator: clip(row.initiator ?? 'Worker', 120),
    scope: clip(row.scope ?? row.capability, 500),
    preview: clip(row.preview ?? row.summary, 500),
    status,
    createdAt: row.requested_at,
    expiresAt: row.expires_at,
    serverTime: now.toISOString(),
    result: terminal
      ? {
          source,
          actor:
            row.decided_by === null || row.decided_by === 'system'
              ? null
              : row.decided_by,
          decidedAt: row.decided_at ?? row.expires_at,
          note: row.decision_reason === null ? null : clip(row.decision_reason, 260),
          effect,
        }
      : null,
  };
}

export function approvalDetailsSummary(details: JsonObject): string {
  const value: JsonValue = details;
  return JSON.stringify(value).slice(0, 500);
}
