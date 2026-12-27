import type { DatabaseSync } from 'node:sqlite';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type {} from './contracts.js';
import { calendarDateInShanghai, presentBusinessEngagement } from './web-authorization.js';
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

  trend(days: 7 | 14 = 7, now: Date = new Date()): {
    points: Array<{ date: string; evidence: number; facts: number }>;
    evidence: number;
    facts: number;
  } {
    const db = this.host.screwStore.database;
    const anchor = new Date(`${calendarDateInShanghai(now)}T00:00:00.000Z`);
    const dates = Array.from({ length: days }, (_, index) =>
      new Date(anchor.getTime() - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10),
    );
    const start = new Date(`${dates[0]}T00:00:00.000+08:00`).toISOString();
    const countByDate = (table: 'evidence' | 'facts'): Map<string, number> => {
      const rows = db.prepare(`SELECT created_at FROM ${table} WHERE created_at >= ?`).all(start) as Array<{ created_at: string }>;
      const result = new Map<string, number>();
      for (const row of rows) {
        const date = calendarDateInShanghai(new Date(row.created_at));
        if (dates.includes(date)) result.set(date, (result.get(date) ?? 0) + 1);
      }
      return result;
    };
    const evidence = countByDate('evidence');
    const facts = countByDate('facts');
    const points = dates.map((date) => ({
      date,
      evidence: evidence.get(date) ?? 0,
      facts: facts.get(date) ?? 0,
    }));
    return {
      points,
      evidence: points.reduce((sum, point) => sum + point.evidence, 0),
      facts: points.reduce((sum, point) => sum + point.facts, 0),
    };
  }

  /** DSH-03's unfiltered source; also used by the dashboard todo count. */
  todoItems(now: Date = new Date()): Array<{
    kind: 'approval' | 'finding' | 'expiry';
    title: string;
    target: { type: 'approval' | 'finding' | 'engagement'; id: string; label: string; taskId?: string };
    dueAt: string | null;
  }> {
    const db = this.host.screwStore.database;
    const items: ReturnType<WorkspaceService['todoItems']> = [];
    const approvals = db.prepare(
      "SELECT id, task_id, COALESCE(title, summary) AS label, expires_at FROM approvals WHERE status = 'pending'",
    ).all() as Array<{ id: string; task_id: string; label: string; expires_at: string }>;
    for (const row of approvals) {
      items.push({
        kind: 'approval',
        title: `待审批 · ${row.label}`.slice(0, 500),
        target: { type: 'approval', id: row.id, label: row.label, taskId: row.task_id },
        dueAt: row.expires_at,
      });
    }
    const findings = db.prepare(
      "SELECT id, task_id, title FROM findings WHERE status = 'candidate'",
    ).all() as Array<{ id: string; task_id: string; title: string }>;
    for (const row of findings) {
      items.push({
        kind: 'finding',
        title: `待复核 · ${row.title}`.slice(0, 500),
        target: { type: 'finding', id: row.id, label: row.title, taskId: row.task_id },
        dueAt: null,
      });
    }
    const engagementRows = db.prepare('SELECT * FROM engagements').all() as Array<Record<string, unknown>>;
    for (const row of engagementRows) {
      const view = presentBusinessEngagement(db, row as never, now);
      if (view.status !== 'expiring') continue;
      items.push({
        kind: 'expiry',
        title: `即将到期 · ${view.name}`.slice(0, 500),
        target: { type: 'engagement', id: view.engagementId, label: view.name },
        dueAt: new Date(`${view.validTo}T23:59:59.999+08:00`).toISOString(),
      });
    }
    const order = { approval: 0, finding: 1, expiry: 2 } as const;
    items.sort((a, b) =>
      order[a.kind] - order[b.kind] || (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999') ||
      a.target.id.localeCompare(b.target.id),
    );
    return items;
  }

  listTodos(kind?: 'approval' | 'finding' | 'expiry', now: Date = new Date()): ReturnType<WorkspaceService['todoItems']> {
    const all = this.todoItems(now);
    return kind === undefined ? all : all.filter((item) => item.kind === kind);
  }

  searchWorkspace(query: string, type?: string): Array<{
    type: string;
    id: string;
    title: string;
    snippet: string;
    taskId?: string;
    sessionId?: string;
  }> {
    const db = this.host.screwStore.database;
    const needle = query.trim().toLowerCase();
    const terms = query.trim();
    const clip = (value: unknown, max: number, fallback: string): string => {
      const text = typeof value === 'string' && value.trim() !== '' ? value : fallback;
      return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
    };
    const item = (hit: {
      type: string; id: string; title: unknown; snippet: unknown; taskId?: string; sessionId?: string;
    }) => ({
      type: hit.type,
      id: hit.id,
      title: clip(hit.title, 60, hit.id),
      snippet: clip(hit.snippet, 500, hit.id),
      ...(hit.taskId === undefined ? {} : { taskId: hit.taskId }),
      ...(hit.sessionId === undefined ? {} : { sessionId: hit.sessionId }),
    });
    const match = (...values: unknown[]): boolean =>
      values.some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));
    const hits: Array<{ type: string; id: string; title: string; snippet: string; taskId?: string; sessionId?: string }> = [];
    const add = (hit: Parameters<typeof item>[0], haystack: unknown[]): void => {
      if (type !== undefined && hit.type !== type) return;
      if (match(...haystack)) hits.push(item(hit));
    };

    for (const row of db.prepare("SELECT id, COALESCE(title, '新会话') AS title, status FROM chat_sessions").all() as any[]) {
      add({ type: 'session', id: row.id, title: row.title, snippet: row.status === 'archived' ? '已归档会话' : '会话', sessionId: row.id }, [row.id, row.title]);
    }
    for (const row of db.prepare(`SELECT t.id, t.title, t.description, t.objective, t.status,
      (SELECT cst.session_id FROM chat_session_tasks cst WHERE cst.task_id = t.id LIMIT 1) AS session_id
      FROM tasks t`).all() as any[]) {
      add({ type: 'task', id: row.id, title: row.title, snippet: row.description || row.objective, taskId: row.id, ...(row.session_id ? { sessionId: row.session_id } : {}) }, [row.id, row.title, row.description, row.objective]);
    }
    for (const row of db.prepare('SELECT * FROM engagements').all() as any[]) {
      add({ type: 'engagement', id: row.id, title: row.name, snippet: row.scope || row.owner }, [row.id, row.name, row.scope, row.owner, row.target, row.note]);
    }
    for (const row of db.prepare('SELECT id, task_id, title, summary, scope, initiator FROM approvals').all() as any[]) {
      add({ type: 'approval', id: row.id, title: row.title ?? row.summary, snippet: row.summary ?? row.scope ?? row.initiator, taskId: row.task_id }, [row.id, row.title, row.summary, row.scope, row.initiator]);
    }
    for (const row of db.prepare('SELECT id, task_id, metadata_json FROM evidence').all() as any[]) {
      const meta = (() => { try { return JSON.parse(row.metadata_json) as Record<string, unknown>; } catch { return {} as Record<string, unknown>; } })();
      const title = typeof meta.title === 'string' ? meta.title : `${typeof meta.capability === 'string' ? meta.capability : '证据'} 证据`;
      const summary = typeof meta.summary === 'string' ? meta.summary : `由 ${typeof meta.capability === 'string' ? meta.capability : 'evidence'} 采集的证据`;
      add({ type: 'evidence', id: row.id, title, snippet: summary, taskId: row.task_id }, [row.id, row.metadata_json, title, summary]);
    }
    for (const row of db.prepare('SELECT id, task_id, title, summary, vuln_class FROM findings').all() as any[]) {
      add({ type: 'finding', id: row.id, title: row.title, snippet: row.summary, taskId: row.task_id }, [row.id, row.title, row.summary, row.vuln_class]);
    }
    for (const row of db.prepare('SELECT node_id, task_id, label, role, assignment FROM task_nodes').all() as any[]) {
      add({ type: 'node', id: row.node_id, title: row.label, snippet: row.assignment || row.role, taskId: row.task_id }, [row.node_id, row.label, row.role, row.assignment]);
    }
    for (const row of db.prepare('SELECT id, task_id, summary, detail FROM facts').all() as any[]) {
      add({ type: 'fact', id: row.id, title: row.summary, snippet: row.summary, taskId: row.task_id }, [row.id, row.summary, row.detail]);
    }
    for (const row of db.prepare(`SELECT r.id, r.task_id, t.title AS task_title,
      (SELECT MAX(version) FROM report_versions rv WHERE rv.report_id = r.id) AS latest_version
      FROM reports r JOIN tasks t ON t.id = r.task_id`).all() as any[]) {
      add({ type: 'report', id: row.id, title: `${row.task_title} · 报告`, snippet: `报告版本 ${row.latest_version ?? '—'}`, taskId: row.task_id }, [row.id, row.task_title, row.task_id]);
    }
    try {
      for (const row of db.prepare(`SELECT d.id, d.updated_at, r.title, r.body
        FROM knowledge_documents d JOIN knowledge_revisions r
          ON r.document_id = d.id AND r.revision = d.current_revision`).all() as any[]) {
        add({ type: 'document', id: row.id, title: row.title, snippet: row.body }, [row.id, row.title, row.body]);
      }
    } catch {
      // knowledge tables are introduced by a later migration
    }
    const settingsPages = [
      ['models', '模型分配', '系统设置 · 模型分配'],
      ['providers', '模型服务商', '系统设置 · 模型服务商'],
      ['defaults', '任务默认值', '系统设置 · 任务默认值'],
      ['notifications', '通知偏好', '系统设置 · 通知偏好'],
      ['interface', '界面与对话', '系统设置 · 界面与对话'],
      ['data', '数据管理', '系统设置 · 数据管理'],
    ] as const;
    for (const [id, title, snippet] of settingsPages) {
      add({ type: 'settings', id, title, snippet }, [id, title, snippet]);
    }
    const score = (hit: { id: string; title: string }): number => {
      const a = hit.id.toLowerCase();
      const b = hit.title.toLowerCase();
      if (a === needle || b === needle) return 2;
      if (a.includes(needle) || b.includes(needle)) return 1;
      return 0;
    };
    hits.sort((a, b) => score(b) - score(a) || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
    return hits;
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
      documents: (() => { try { return (db.prepare('SELECT COUNT(*) AS count FROM knowledge_documents WHERE archived = 0').get() as { count: number }).count; } catch { return 0; } })(),
      pendingApprovals: pending.count,
      todos: pending.count + candidates.count + (db.prepare('SELECT * FROM engagements').all() as Array<Record<string, unknown>>).filter((row) => presentBusinessEngagement(db, row as never, new Date(asOf)).status === 'expiring').length,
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
