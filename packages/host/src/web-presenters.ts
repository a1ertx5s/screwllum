import type { DatabaseSync } from 'node:sqlite';
import type {
  ChatBudgetEnvelope,
  ChatSessionRecord,
  ChatSessionStatus,
  ChatApprovalMode,
  ChatLoopMode,
  FindingSeverity,
  TaskKind,
  TaskStatus,
} from '@screwllum/core';

export interface SessionView {
  sessionId: string;
  title: string;
  state: ChatSessionStatus;
  pinned: boolean;
  activeTaskId: string | null;
  taskIds: string[];
  lastActivityAt: string;
  version: number;
  approvalMode: ChatApprovalMode;
  loopMode: ChatLoopMode;
  maxLoopIterations: number;
  budgetEnvelope: ChatBudgetEnvelope;
}

export interface TaskView {
  taskId: string;
  sessionId: string;
  engagementId: string;
  engagementName: string;
  pendingApprovalIds: string[];
  lastActivity: string;
  progressBasis: string;
  name: string;
  kind: TaskKind;
  status: TaskStatus;
  progress: number;
  phase: string;
  waitReason: string | null;
  pendingApprovals: number;
  actions: Array<'start' | 'pause' | 'resume' | 'end' | 'configure'>;
  version: number;
  updatedAt: string;
}

export interface TaskRowForView {
  id: string;
  engagement_id: string;
  title: string;
  description: string;
  status: TaskStatus;
  kind: TaskKind;
  revision: number;
  created_at: string;
  updated_at: string;
}

export function sessionTaskIds(db: DatabaseSync, sessionId: string): string[] {
  const rows = db
    .prepare(
      `SELECT task_id FROM chat_session_tasks
       WHERE session_id = ? ORDER BY created_at ASC, rowid ASC`,
    )
    .all(sessionId) as Array<{ task_id: string }>;
  return rows.map((row) => row.task_id);
}

export function presentSession(db: DatabaseSync, record: ChatSessionRecord): SessionView {
  return {
    sessionId: record.id,
    title: record.title?.trim() || '新会话',
    state: record.status,
    pinned: record.pinned,
    activeTaskId: record.activeTaskId,
    taskIds: sessionTaskIds(db, record.id),
    lastActivityAt: record.lastActivityAt,
    version: Math.max(1, record.version),
    approvalMode: record.approvalMode,
    loopMode: record.loopMode,
    maxLoopIterations: record.maxLoopIterations,
    budgetEnvelope: record.budgetEnvelope,
  };
}

function taskProgress(db: DatabaseSync, row: TaskRowForView): number {
  if (row.status === 'draft') return 0;
  if (row.status === 'completed') return 100;
  const counts = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status IN ('done','failed','cancelled','blocked','exhausted') THEN 1 ELSE 0 END) AS terminal
       FROM intents WHERE task_id = ?`,
    )
    .get(row.id) as { total: number; terminal: number | null };
  if (counts.total === 0) return 0;
  const terminal = counts.terminal ?? 0;
  return Math.max(0, Math.min(100, Math.round((terminal / counts.total) * 100)));
}

export function presentTask(db: DatabaseSync, row: TaskRowForView): TaskView {
  const engagement = db
    .prepare('SELECT name FROM engagements WHERE id = ?')
    .get(row.engagement_id) as { name: string } | undefined;
  const session = db
    .prepare('SELECT session_id FROM chat_session_tasks WHERE task_id = ?')
    .get(row.id) as { session_id: string } | undefined;
  const pending = db
    .prepare(
      "SELECT id FROM approvals WHERE task_id = ? AND status = 'pending' ORDER BY rowid ASC",
    )
    .all(row.id) as Array<{ id: string }>;
  const pendingApprovalIds = pending.map((item) => item.id);
  const latestActivity = db
    .prepare('SELECT message FROM activity WHERE task_id = ? ORDER BY id DESC LIMIT 1')
    .get(row.id) as { message: string } | undefined;
  const actions: TaskView['actions'] =
    row.status === 'draft'
      ? ['start', 'configure']
      : row.status === 'active'
        ? ['pause', 'end']
        : row.status === 'paused'
          ? ['resume', 'end', 'configure']
          : [];
  const phase =
    row.status === 'draft'
      ? '待开始'
      : row.status === 'active'
        ? '执行中'
        : row.status === 'paused'
          ? '已暂停'
          : row.status === 'closing'
            ? '收尾中'
            : row.status === 'completed'
              ? '已完成'
              : row.status === 'failed'
                ? '已失败'
                : '已取消';
  const waitReason =
    pendingApprovalIds.length > 0
      ? '等待审批'
      : row.status === 'paused'
        ? '等待恢复'
        : null;
  return {
    taskId: row.id,
    sessionId: session?.session_id ?? '',
    engagementId: row.engagement_id,
    engagementName: engagement?.name ?? row.engagement_id,
    pendingApprovalIds,
    lastActivity: latestActivity?.message ?? '任务已创建',
    progressBasis: '已完成执行意图占全部已规划意图的比例',
    name: row.title,
    kind: row.kind,
    status: row.status,
    progress: taskProgress(db, row),
    phase,
    waitReason,
    pendingApprovals: pendingApprovalIds.length,
    actions,
    // API version starts at 1 for a new task, while the legacy revision
    // column starts at 0 and increments on every transition.
    version: Math.max(1, row.revision + 1),
    updatedAt: row.updated_at,
  };
}

export const SEVERITIES: readonly FindingSeverity[] = [
  'info',
  'low',
  'medium',
  'high',
  'critical',
];
