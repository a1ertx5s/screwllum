import type { DatabaseSync } from 'node:sqlite';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type {} from './contracts.js';
import {
  presentSession,
  presentTask,
  SEVERITIES,
  type SessionView,
  type TaskRowForView,
  type TaskView,
} from './web-presenters.js';

export interface SessionListQuery {
  query?: string;
  state?: 'open' | 'archived' | 'all';
  pinned?: boolean;
  limit?: number;
  offset?: number;
}

export interface SessionListPage {
  items: SessionView[];
  total: number;
}

export interface DashboardView {
  tasks: {
    all: number;
    draft: number;
    active: number;
    paused: number;
    closing: number;
    completed: number;
    failed: number;
    cancelled: number;
    pendingApproval: number;
  };
  evidence: number;
  findings: { info: number; low: number; medium: number; high: number; critical: number };
  documents: number;
  pendingApprovals: number;
  todos: number;
  recentTasks: TaskView[];
  recentSessions: SessionView[];
  asOf: string;
}

export interface DashboardSnapshot {
  dashboard: DashboardView;
  cursor: string;
}

function escapeLike(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

export class WorkspaceService extends Service {
  constructor(private readonly host: Context) {
    super(host, 'screwWorkspace');
  }

  /** Session list with stable order and server-side search/state filtering. */
  listSessions(query: SessionListQuery = {}): SessionListPage {
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const state = query.state ?? 'open';
    const search = query.query?.trim();
    const searchPattern = search === undefined || search === '' ? null : `%${escapeLike(search)}%`;
    const pinned = query.pinned === undefined ? null : query.pinned ? 1 : 0;
    return this.host.screwStore.transaction((db) => {
      const where = `
        WHERE (? = 'all' OR cs.status = ?)
          AND (? IS NULL OR lower(cs.id) LIKE lower(?) ESCAPE '\\' OR lower(COALESCE(cs.title,'')) LIKE lower(?) ESCAPE '\\')
          AND (? IS NULL OR cs.pinned = ?)
      `;
      const params = [state, state, searchPattern, searchPattern, searchPattern, pinned, pinned];
      const total = db
        .prepare(`SELECT COUNT(*) AS count FROM chat_sessions cs ${where}`)
        .get(...params) as { count: number };
      const rows = db
        .prepare(
          `SELECT cs.id FROM chat_sessions cs ${where}
           ORDER BY cs.pinned DESC, cs.last_activity_at DESC, cs.rowid DESC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset) as Array<{ id: string }>;
      const items: SessionView[] = [];
      for (const row of rows) {
        const record = this.host.screwChatSessions.getSession(row.id);
        if (record !== undefined) items.push(presentSession(db, record));
      }
      return { items, total: total.count };
    });
  }

  /**
   * Dashboard counts and recent rows share one read transaction/cursor with the
   * workspace event head, so a client can continue SSE from this snapshot
   * without missing or double-reading commits.
   */
  dashboard(now: Date = new Date()): DashboardSnapshot {
    return this.host.screwStore.transaction((db) => {
      const dashboard = this.buildDashboard(db, now.toISOString());
      return { dashboard, cursor: this.host.screwEvents.headCursorIn(db) };
    });
  }

  private buildDashboard(db: DatabaseSync, asOf: string): DashboardView {
    const statusRows = db
      .prepare('SELECT status, COUNT(*) AS count FROM tasks GROUP BY status')
      .all() as Array<{ status: keyof DashboardView['tasks']; count: number }>;
    const tasks: DashboardView['tasks'] = {
      all: 0,
      draft: 0,
      active: 0,
      paused: 0,
      closing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      pendingApproval: 0,
    };
    for (const row of statusRows) {
      if (row.status in tasks) {
        tasks[row.status] = row.count;
        tasks.all += row.count;
      }
    }
    const pendingApproval = db
      .prepare("SELECT COUNT(DISTINCT task_id) AS count FROM approvals WHERE status = 'pending'")
      .get() as { count: number };
    tasks.pendingApproval = pendingApproval.count;
    const evidence = db.prepare('SELECT COUNT(*) AS count FROM evidence').get() as { count: number };
    const findings: DashboardView['findings'] = {
      info: 0,
      low: 0,
      medium: 0,
      high: 0,
      critical: 0,
    };
    const findingRows = db
      .prepare('SELECT severity, COUNT(*) AS count FROM findings GROUP BY severity')
      .all() as Array<{ severity: (typeof SEVERITIES)[number]; count: number }>;
    for (const row of findingRows) {
      if (SEVERITIES.includes(row.severity)) findings[row.severity] = row.count;
    }
    const pending = db
      .prepare("SELECT COUNT(*) AS count FROM approvals WHERE status = 'pending'")
      .get() as { count: number };
    const candidates = db
      .prepare("SELECT COUNT(*) AS count FROM findings WHERE status = 'candidate'")
      .get() as { count: number };
    const recentTaskRows = db
      .prepare(
        `SELECT t.* FROM tasks t
         JOIN chat_session_tasks cst ON cst.task_id = t.id
         ORDER BY t.updated_at DESC, t.rowid DESC LIMIT 3`,
      )
      .all() as unknown as TaskRowForView[];
    const recentSessionRows = db
      .prepare(
        `SELECT id FROM chat_sessions
         ORDER BY last_activity_at DESC, rowid DESC LIMIT 3`,
      )
      .all() as Array<{ id: string }>;
    const recentSessions: SessionView[] = [];
    for (const row of recentSessionRows) {
      const record = this.host.screwChatSessions.getSession(row.id);
      if (record !== undefined) recentSessions.push(presentSession(db, record));
    }
    return {
      tasks,
      evidence: evidence.count,
      findings,
      documents: 0,
      pendingApprovals: pending.count,
      todos: pending.count + candidates.count,
      recentTasks: recentTaskRows.map((row) => presentTask(db, row)),
      recentSessions,
      asOf,
    };
  }
}

export const WorkspacePlugin: Plugin.Object<undefined> = {
  name: 'screw-workspace',
  inject: ['screwStore', 'screwChatSessions', 'screwEvents'],
  apply(ctx: Context): void {
    new WorkspaceService(ctx);
  },
};
