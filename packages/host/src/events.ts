import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { JsonValue } from '@screwllum/core';
import type {} from './contracts.js';

export const DEFAULT_EVENT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const SSE_HEARTBEAT_MS = 15_000;

export interface EventsPluginConfig {
  retentionMs?: number;
}

export const EventsPluginConfigSchema = Schema.object({
  retentionMs: Schema.number().default(DEFAULT_EVENT_RETENTION_MS),
});

export interface AppendEventInput {
  type: string;
  sessionId?: string | null;
  taskId?: string | null;
  turnId?: string | null;
  nodeId?: string | null;
  payload: JsonValue;
  occurredAt?: string;
}

export interface EventEnvelope {
  eventId: string;
  type: string;
  occurredAt: string;
  sessionId: string | null;
  taskId: string | null;
  turnId: string | null;
  nodeId: string | null;
  payload: JsonValue;
}

export type CursorResolution =
  | { valid: true; seq: number }
  | { valid: false; reason: 'expired' | 'unknown' | 'gap' };

export type EventWaitResult = 'event' | 'timeout' | 'aborted';

interface EventRow {
  seq: number;
  event_id: string;
  type: string;
  occurred_at: string;
  session_id: string | null;
  task_id: string | null;
  turn_id: string | null;
  node_id: string | null;
  payload_json: string;
}

function asMetaNumber(value: string | undefined): number {
  if (value === undefined) return 0;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/**
 * Durable workspace change log. Events are appended in the same SQLite
 * transaction as the business mutation; the in-process wakeup only prompts SSE
 * readers to query the committed log again.
 */
export class EventsService extends Service {
  readonly retentionMs: number;
  readonly epoch: string;
  private readonly waiters = new Set<() => void>();

  constructor(private readonly host: Context, config: EventsPluginConfig = {}) {
    super(host, 'screwEvents');
    this.retentionMs = config.retentionMs ?? DEFAULT_EVENT_RETENTION_MS;
    const db = host.screwStore.database;
    this.epoch = host.screwStore.transaction((tx) => {
      const existing = tx
        .prepare("SELECT value FROM workspace_meta WHERE key = 'event_epoch'")
        .get() as { value: string } | undefined;
      if (existing !== undefined) return existing.value;
      const epoch = randomUUID().replaceAll('-', '').slice(0, 12);
      tx.prepare("INSERT INTO workspace_meta (key, value) VALUES ('event_epoch', ?)").run(epoch);
      tx.prepare(
        "INSERT OR IGNORE INTO workspace_meta (key, value) VALUES ('pruned_through_seq', '0')",
      ).run();
      return epoch;
    });
    void db;
  }

  eventIdForSeq(seq: number): string {
    return `evt-${this.epoch}-${seq}`;
  }

  seqOfEventId(eventId: string): number | undefined {
    const prefix = `evt-${this.epoch}-`;
    if (!eventId.startsWith(prefix)) return undefined;
    const suffix = eventId.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) return undefined;
    const seq = Number(suffix);
    return Number.isSafeInteger(seq) ? seq : undefined;
  }

  headSeq(db: DatabaseSync = this.host.screwStore.database): number {
    const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM events').get() as {
      seq: number;
    };
    // Deleting the newest event must not rewind the durable cursor head:
    // pruned_through_seq is still a valid boundary that clients may continue
    // from once a new event arrives.
    return Math.max(row.seq, this.prunedThroughSeq(db));
  }

  headCursorIn(db: DatabaseSync = this.host.screwStore.database): string {
    return this.eventIdForSeq(this.headSeq(db));
  }

  headCursor(): string {
    return this.headCursorIn();
  }

  append(input: AppendEventInput): EventEnvelope {
    const occurredAt = input.occurredAt ?? new Date().toISOString();
    return this.host.screwStore.transaction((db) => {
      const placeholder = `pending-${randomUUID()}`;
      const inserted = db
        .prepare(
          `INSERT INTO events
            (event_id, type, occurred_at, session_id, task_id, turn_id, node_id, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          placeholder,
          input.type,
          occurredAt,
          input.sessionId ?? null,
          input.taskId ?? null,
          input.turnId ?? null,
          input.nodeId ?? null,
          JSON.stringify(input.payload),
        );
      const seq = Number(inserted.lastInsertRowid);
      const eventId = this.eventIdForSeq(seq);
      db.prepare('UPDATE events SET event_id = ? WHERE seq = ?').run(eventId, seq);
      const envelope: EventEnvelope = {
        eventId,
        type: input.type,
        occurredAt,
        sessionId: input.sessionId ?? null,
        taskId: input.taskId ?? null,
        turnId: input.turnId ?? null,
        nodeId: input.nodeId ?? null,
        payload: input.payload,
      };
      this.host.screwStore.afterCommit(() => this.wake());
      return envelope;
    });
  }

  /**
   * Append an event whose payload embeds the eventId (for example a node
   * record). The id is assigned from the same durable sequence as the row.
   */
  appendWithFactory(
    input: Omit<AppendEventInput, 'payload'> & { payload: (eventId: string) => JsonValue },
  ): EventEnvelope {
    const occurredAt = input.occurredAt ?? new Date().toISOString();
    return this.host.screwStore.transaction((db) => {
      const placeholder = `pending-${randomUUID()}`;
      const inserted = db
        .prepare(
          `INSERT INTO events
            (event_id, type, occurred_at, session_id, task_id, turn_id, node_id, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'null')`,
        )
        .run(
          placeholder,
          input.type,
          occurredAt,
          input.sessionId ?? null,
          input.taskId ?? null,
          input.turnId ?? null,
          input.nodeId ?? null,
        );
      const seq = Number(inserted.lastInsertRowid);
      const eventId = this.eventIdForSeq(seq);
      const payload = input.payload(eventId);
      db.prepare('UPDATE events SET event_id = ?, payload_json = ? WHERE seq = ?').run(
        eventId,
        JSON.stringify(payload),
        seq,
      );
      this.host.screwStore.afterCommit(() => this.wake());
      return {
        eventId,
        type: input.type,
        occurredAt,
        sessionId: input.sessionId ?? null,
        taskId: input.taskId ?? null,
        turnId: input.turnId ?? null,
        nodeId: input.nodeId ?? null,
        payload,
      };
    });
  }

  resolveCursor(cursor: string, db: DatabaseSync = this.host.screwStore.database): CursorResolution {
    const prefix = `evt-${this.epoch}-`;
    if (!cursor.startsWith(prefix)) return { valid: false, reason: 'unknown' };
    const suffix = cursor.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) return { valid: false, reason: 'unknown' };
    const seq = Number(suffix);
    if (!Number.isSafeInteger(seq) || seq < 0) return { valid: false, reason: 'unknown' };
    const head = this.headSeq(db);
    if (seq > head) return { valid: false, reason: 'unknown' };
    const pruned = this.prunedThroughSeq(db);
    if (seq < pruned) return { valid: false, reason: 'expired' };
    if (seq === 0) return { valid: true, seq: 0 };
    if (seq === pruned) return { valid: true, seq };
    const present = db.prepare('SELECT 1 AS found FROM events WHERE seq = ?').get(seq) as
      | { found: number }
      | undefined;
    if (present === undefined) return { valid: false, reason: 'gap' };
    return { valid: true, seq };
  }

  readAfter(afterSeq: number, limit = 1000, db: DatabaseSync = this.host.screwStore.database): EventEnvelope[] {
    const bounded = Math.max(1, Math.min(5000, Math.trunc(limit)));
    const rows = db
      .prepare(
        `SELECT seq, event_id, type, occurred_at, session_id, task_id, turn_id, node_id, payload_json
         FROM events WHERE seq > ? ORDER BY seq ASC LIMIT ?`,
      )
      .all(afterSeq, bounded) as unknown as EventRow[];
    return rows.map((row) => ({
      eventId: row.event_id,
      type: row.type,
      occurredAt: row.occurred_at,
      sessionId: row.session_id,
      taskId: row.task_id,
      turnId: row.turn_id,
      nodeId: row.node_id,
      payload: JSON.parse(row.payload_json) as JsonValue,
    }));
  }

  hasEventsAfter(afterSeq: number, db: DatabaseSync = this.host.screwStore.database): boolean {
    const row = db
      .prepare('SELECT 1 AS found FROM events WHERE seq > ? LIMIT 1')
      .get(afterSeq) as { found: number } | undefined;
    return row !== undefined;
  }

  prune(now: Date = new Date(), retentionMs: number = this.retentionMs): number {
    const cutoff = new Date(now.getTime() - retentionMs).toISOString();
    return this.host.screwStore.transaction((db) => {
      const maxDeleted = db
        .prepare('SELECT MAX(seq) AS seq FROM events WHERE occurred_at < ?')
        .get(cutoff) as { seq: number | null };
      if (maxDeleted.seq === null) return 0;
      const result = db.prepare('DELETE FROM events WHERE occurred_at < ?').run(cutoff);
      const current = this.prunedThroughSeq(db);
      if (maxDeleted.seq > current) {
        db.prepare(
          `INSERT INTO workspace_meta (key, value) VALUES ('pruned_through_seq', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        ).run(String(maxDeleted.seq));
      }
      return Number(result.changes);
    });
  }

  async waitForChange(
    afterSeq: number,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<EventWaitResult> {
    if (signal?.aborted === true) return 'aborted';
    if (this.hasEventsAfter(afterSeq)) return 'event';
    return new Promise<EventWaitResult>((resolve) => {
      let finished = false;
      let timer: NodeJS.Timeout | undefined;
      const finish = (result: EventWaitResult): void => {
        if (finished) return;
        finished = true;
        if (timer !== undefined) clearTimeout(timer);
        this.waiters.delete(onWake);
        signal?.removeEventListener('abort', onAbort);
        resolve(result);
      };
      const onWake = (): void => finish('event');
      const onAbort = (): void => finish('aborted');
      this.waiters.add(onWake);
      timer = setTimeout(() => finish('timeout'), Math.max(1, timeoutMs));
      // Callers await this timeout. Do not unref it: doing so lets some
      // runtimes (notably Node 22's test runner) exit before the promise settles.
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private wake(): void {
    for (const waiter of [...this.waiters]) waiter();
  }

  private prunedThroughSeq(db: DatabaseSync): number {
    const row = db
      .prepare("SELECT value FROM workspace_meta WHERE key = 'pruned_through_seq'")
      .get() as { value: string } | undefined;
    return asMetaNumber(row?.value);
  }

  closeWaiters(): void {
    this.wake();
  }
}

export const EventsPlugin: Plugin.Object<EventsPluginConfig> = {
  name: 'screw-events',
  Config: EventsPluginConfigSchema as unknown as Plugin.Object<EventsPluginConfig>['Config'],
  inject: ['screwStore'],
  apply(ctx: Context, config: EventsPluginConfig = {}): void {
    const events = new EventsService(ctx, config);
    ctx.effect(() => {
      const timer = setInterval(() => {
        try {
          events.prune();
        } catch {
          // A poisoned timer must not crash the host; the next operation retries.
        }
      }, 60 * 60 * 1000);
      timer.unref?.();
      return () => {
        clearInterval(timer);
        events.closeWaiters();
      };
    });
  },
};
