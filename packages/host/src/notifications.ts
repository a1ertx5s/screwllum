import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type {} from './contracts.js';

export interface NotificationView {
  notificationId: string;
  kind: 'approval' | 'finding' | 'expiry';
  title: string;
  target: { type: 'approval'; id: string; label: string; taskId?: string };
  read: boolean;
  createdAt: string;
  version: number;
}

export interface NotificationListQuery {
  unread?: boolean;
  kind?: 'approval' | 'finding' | 'expiry';
  limit?: number;
  offset?: number;
}

export interface NotificationListPage {
  items: NotificationView[];
  total: number;
  unreadCount: number;
}

interface PendingApprovalRow {
  id: string;
  task_id: string;
  summary: string;
  requested_at: string;
  task_title: string | null;
}

/**
 * MVP notification projection. There is no notification write/read state yet;
 * pending approvals are the only source and are always unread.
 */
export class NotificationsService extends Service {
  constructor(private readonly host: Context) {
    super(host, 'screwNotifications');
  }

  list(query: NotificationListQuery = {}): NotificationListPage {
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    return this.host.screwStore.transaction((db) => {
      const sourceRows = db
        .prepare(
          `SELECT a.id, a.task_id, a.summary, a.requested_at, t.title AS task_title
           FROM approvals a LEFT JOIN tasks t ON t.id = a.task_id
           WHERE a.status = 'pending'
           ORDER BY a.requested_at DESC, a.rowid DESC`,
        )
        .all() as unknown as PendingApprovalRow[];
      const all = sourceRows.map((row): NotificationView => {
        const label = row.task_title ?? row.summary;
        return {
          notificationId: `ntf_${row.id}`,
          kind: 'approval',
          title: `待审批 · ${label}`,
          target: { type: 'approval', id: row.id, label, taskId: row.task_id },
          read: false,
          createdAt: row.requested_at,
          version: 1,
        };
      });
      const unreadCount = all.length;
      const filtered = all.filter((item) => {
        if (query.kind !== undefined && item.kind !== query.kind) return false;
        if (query.unread === true && item.read) return false;
        if (query.unread === false && !item.read) return false;
        return true;
      });
      return {
        items: filtered.slice(offset, offset + limit),
        total: filtered.length,
        unreadCount,
      };
    });
  }
}

export const NotificationsPlugin: Plugin.Object<undefined> = {
  name: 'screw-notifications',
  inject: ['screwStore'],
  apply(ctx: Context): void {
    new NotificationsService(ctx);
  },
};
