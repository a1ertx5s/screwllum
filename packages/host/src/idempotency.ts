import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { JsonValue } from '@screwllum/core';
import type {} from './contracts.js';

export const DEFAULT_IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface IdempotencyPluginConfig {
  retentionMs?: number;
}

export const IdempotencyPluginConfigSchema = Schema.object({
  retentionMs: Schema.number().default(DEFAULT_IDEMPOTENCY_RETENTION_MS),
});

export interface IdempotencyRecord {
  scopeKey: string;
  requestHash: string;
  statusCode: number;
  response: JsonValue;
  createdAt: string;
  expiresAt: string;
}

export type IdempotencyLookup =
  | { kind: 'miss' }
  | { kind: 'conflict' }
  | { kind: 'replay'; record: IdempotencyRecord };

interface IdempotencyRow {
  scope_key: string;
  request_hash: string;
  status_code: number;
  response_json: string;
  created_at: string;
  expires_at: string;
}

export class IdempotencyService extends Service {
  readonly retentionMs: number;

  constructor(private readonly host: Context, config: IdempotencyPluginConfig = {}) {
    super(host, 'screwIdempotency');
    this.retentionMs = config.retentionMs ?? DEFAULT_IDEMPOTENCY_RETENTION_MS;
  }

  lookup(scopeKey: string, requestHash: string, now: Date = new Date()): IdempotencyLookup {
    const row = this.host.screwStore.database
      .prepare('SELECT * FROM idempotency_records WHERE scope_key = ?')
      .get(scopeKey) as IdempotencyRow | undefined;
    if (row === undefined) return { kind: 'miss' };
    if (Date.parse(row.expires_at) <= now.getTime()) {
      this.host.screwStore.database
        .prepare('DELETE FROM idempotency_records WHERE scope_key = ?')
        .run(scopeKey);
      return { kind: 'miss' };
    }
    if (row.request_hash !== requestHash) return { kind: 'conflict' };
    return {
      kind: 'replay',
      record: {
        scopeKey: row.scope_key,
        requestHash: row.request_hash,
        statusCode: row.status_code,
        response: JSON.parse(row.response_json) as JsonValue,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      },
    };
  }

  save(input: {
    scopeKey: string;
    requestHash: string;
    statusCode: number;
    response: JsonValue;
    createdAt?: Date;
    expiresAt?: Date;
  }): IdempotencyRecord {
    const createdAt = (input.createdAt ?? new Date()).toISOString();
    const expiresAt = (
      input.expiresAt ?? new Date(Date.parse(createdAt) + this.retentionMs)
    ).toISOString();
    const db = this.host.screwStore.database;
    const existing = this.lookup(input.scopeKey, input.requestHash, new Date(createdAt));
    if (existing.kind === 'conflict') {
      throw new Error(`Idempotency key ${input.scopeKey} was already used with another request`);
    }
    if (existing.kind === 'replay') return existing.record;
    db.prepare(
      `INSERT INTO idempotency_records
        (scope_key, request_hash, status_code, response_json, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      input.scopeKey,
      input.requestHash,
      input.statusCode,
      JSON.stringify(input.response),
      createdAt,
      expiresAt,
    );
    return {
      scopeKey: input.scopeKey,
      requestHash: input.requestHash,
      statusCode: input.statusCode,
      response: input.response,
      createdAt,
      expiresAt,
    };
  }

  prune(now: Date = new Date()): number {
    const result = this.host.screwStore.database
      .prepare('DELETE FROM idempotency_records WHERE expires_at <= ?')
      .run(now.toISOString());
    return Number(result.changes);
  }
}

export const IdempotencyPlugin: Plugin.Object<IdempotencyPluginConfig> = {
  name: 'screw-idempotency',
  Config: IdempotencyPluginConfigSchema as unknown as Plugin.Object<IdempotencyPluginConfig>['Config'],
  inject: ['screwStore'],
  apply(ctx: Context, config: IdempotencyPluginConfig = {}): void {
    const service = new IdempotencyService(ctx, config);
    ctx.effect(() => {
      const timer = setInterval(() => {
        try {
          service.prune();
        } catch {
          // Retried on the next hour; never crash the host for cleanup failures.
        }
      }, 60 * 60 * 1000);
      timer.unref?.();
      return () => clearInterval(timer);
    });
  },
};
