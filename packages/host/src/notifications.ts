import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonValue } from '@screwllum/core';
import type {} from './contracts.js';
import { webIdempotencyConflict } from './web-errors.js';
import { webRequestHash } from './web-batch-b.js';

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

export class NotificationsService extends Service {
  constructor(private readonly host: Context) {
    super(host, 'screwNotifications');
  }

  private buildViews(db: DatabaseSync): NotificationView[] {
    const sourceRows = db
      .prepare(
        `SELECT a.id, a.task_id, a.summary, a.requested_at, t.title AS task_title
         FROM approvals a LEFT JOIN tasks t ON t.id = a.task_id
         WHERE a.status = 'pending'
         ORDER BY a.requested_at DESC, a.rowid DESC`,
      )
      .all() as unknown as PendingApprovalRow[];
    const readRows = db
      .prepare('SELECT notification_id, version FROM notification_reads')
      .all() as Array<{ notification_id: string; version: number }>;
    const reads = new Map(readRows.map((row) => [row.notification_id, row.version]));
    return sourceRows.map((row): NotificationView => {
      const notificationId = `ntf_${row.id}`;
      const label = row.task_title ?? row.summary;
      const read = reads.has(notificationId);
      return {
        notificationId,
        kind: 'approval',
        title: `待审批 · ${label}`,
        target: { type: 'approval', id: row.id, label, taskId: row.task_id },
        read,
        createdAt: row.requested_at,
        version: read ? Math.max(2, reads.get(notificationId) ?? 2) : 1,
      };
    });
  }

  list(query: NotificationListQuery = {}): NotificationListPage {
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    return this.host.screwStore.transaction((db) => {
      const all = this.buildViews(db);
      const unreadCount = all.filter((item) => !item.read).length;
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

  markRead(
    notificationIds: string[],
    idempotencyKey: string,
  ): { notificationIds: string[]; unreadCount: number } {
    const scopeKey = `POST /api/notifications/read|${idempotencyKey}`;
    const requestHash = webRequestHash({ notificationIds });
    const idempotency = this.host.get('screwIdempotency') as {
      lookup(scopeKey: string, requestHash: string):
        | { kind: 'conflict' }
        | { kind: 'replay'; record: { response: unknown } }
        | { kind: 'miss' };
      save(record: { scopeKey: string; requestHash: string; statusCode: number; response: unknown }): void;
    };
    const replay = idempotency.lookup(scopeKey, requestHash);
    if (replay.kind === 'conflict') throw webIdempotencyConflict();
    if (replay.kind === 'replay') {
      return replay.record.response as unknown as { notificationIds: string[]; unreadCount: number };
    }
    const db = this.host.screwStore.database;
    const result = this.host.screwStore.transaction(() => {
      const second = idempotency.lookup(scopeKey, requestHash);
      if (second.kind === 'conflict') throw webIdempotencyConflict();
      if (second.kind === 'replay') {
        return second.record.response as unknown as { notificationIds: string[]; unreadCount: number };
      }
      const views = this.buildViews(db);
      const byId = new Map(views.map((item) => [item.notificationId, item]));
      const changed: string[] = [];
      const now = new Date().toISOString();
      for (const notificationId of notificationIds) {
        const view = byId.get(notificationId);
        if (view === undefined || view.read) continue;
        const insert = db
          .prepare(
            'INSERT OR IGNORE INTO notification_reads (notification_id, read_at, version) VALUES (?, ?, 2)',
          )
          .run(notificationId, now);
        if (insert.changes === 1) changed.push(notificationId);
      }
      const unreadCount = views.filter((item) => !item.read && !changed.includes(item.notificationId)).length;
      const body = { notificationIds: changed, unreadCount };
      idempotency.save({
        scopeKey,
        requestHash,
        statusCode: 200,
        response: body as unknown as JsonValue,
      });
      if (changed.length > 0) {
        (this.host.get('screwEvents') as { append(event: { type: string; payload: unknown }): unknown } | undefined)?.append({
          type: 'notification.read',
          payload: body as unknown as JsonValue,
        });
      }
      return body;
    });
    return result;
  }
}

export const NotificationsPlugin: Plugin.Object<undefined> = {
  name: 'screw-notifications',
  inject: ['screwStore'],
  apply(ctx: Context): void {
    new NotificationsService(ctx);
  },
};
