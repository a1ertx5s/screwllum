import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type {} from '@screwllum/host';
import {
  ApiProblem,
  assertAllowedQuery,
  badRequest,
  decodeOffsetCursor,
  newRequestId,
  nextOffsetCursor,
  parseLimit,
  parseOptionalBoolean,
  parseOptionalEnum,
  parseOptionalString,
  sendProblem,
} from './http.js';

export interface WebApiConfig {
  host?: string;
  port?: number;
  staticDir?: string;
  heartbeatMs?: number;
  logger?: boolean;
}

export const WebApiConfigSchema = Schema.object({
  host: Schema.string().default('127.0.0.1'),
  port: Schema.number().default(3840),
  staticDir: Schema.string(),
  heartbeatMs: Schema.number().default(15_000),
  logger: Schema.boolean().default(false),
});

interface ResolvedWebApiConfig {
  host: string;
  port: number;
  staticDir?: string;
  heartbeatMs: number;
  logger: boolean;
}

interface Snapshot<T> {
  data: T;
  cursor: string;
  asOf: string;
}

interface SseEvent {
  eventId: string;
  type: string;
  occurredAt: string;
  sessionId: string | null;
  taskId: string | null;
  turnId: string | null;
  nodeId: string | null;
  payload: unknown;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

declare module '@deepseek-ai/cordis' {
  interface Context {
    screwWebApi: WebApiService;
  }
}

/**
 * HTTP/SSE adapter. It only validates transport input, calls injected Host
 * services and maps results to the frozen DTOs; business state stays in SQLite.
 */
export class WebApiService extends Service {
  readonly app: FastifyInstance;
  private readonly config: ResolvedWebApiConfig;
  private readonly streams = new Set<AbortController>();
  private started = false;
  private urlValue = '';

  constructor(
    private readonly host: Context,
    config: WebApiConfig = {},
  ) {
    super(host, 'screwWebApi');
    this.config = {
      host: config.host ?? '127.0.0.1',
      port: config.port ?? 3840,
      ...(config.staticDir === undefined ? {} : { staticDir: resolve(config.staticDir) }),
      heartbeatMs: config.heartbeatMs ?? 15_000,
      logger: config.logger ?? false,
    };
    this.app = Fastify({
      logger: this.config.logger,
      genReqId: () => newRequestId(),
      bodyLimit: 21 * 1024 * 1024,
    });
    this.configureHooks();
    this.registerRoutes();
    this.registerStatic();
  }

  get url(): string {
    return this.urlValue;
  }

  async start(): Promise<string> {
    if (this.started) return this.urlValue;
    const address = await this.app.listen({ host: this.config.host, port: this.config.port });
    const bound = this.app.server.address();
    if (bound !== null && typeof bound === 'object') {
      this.urlValue = `http://${this.config.host}:${bound.port}`;
    } else {
      this.urlValue = address;
    }
    this.started = true;
    return this.urlValue;
  }

  async close(): Promise<void> {
    for (const controller of this.streams) controller.abort();
    this.streams.clear();
    if (!this.app.server.listening) {
      // Fastify can still hold internal hooks in tests; close is idempotent.
      await this.app.close().catch(() => undefined);
      return;
    }
    this.app.server.closeIdleConnections();
    await this.app.close().catch(() => undefined);
    this.app.server.closeAllConnections();
  }

  private configureHooks(): void {
    this.app.addHook('onRequest', async (request, reply) => {
      reply.header('X-Request-Id', String(request.id));
      if (request.url.startsWith('/api/') || request.url === '/api') {
        reply.header('Cache-Control', 'no-store');
      }
    });
    this.app.setErrorHandler((error, request, reply) => {
      if (error instanceof ApiProblem) {
        sendProblem(reply, String(request.id), error);
        return;
      }
      const candidate = error as {
        statusCode?: number;
        code?: string;
        validation?: unknown;
        message?: string;
      };
      if (candidate.validation !== undefined || candidate.statusCode === 400) {
        sendProblem(reply, String(request.id), badRequest(candidate.message ?? 'Invalid request'));
        return;
      }
      if (candidate.statusCode === 413) {
        sendProblem(
          reply,
          String(request.id),
          new ApiProblem(413, 'FILE_TOO_LARGE', 'Request body exceeds the allowed size'),
        );
        return;
      }
      if (candidate.statusCode === 415) {
        sendProblem(
          reply,
          String(request.id),
          new ApiProblem(415, 'UNSUPPORTED_MEDIA', 'Unsupported media type'),
        );
        return;
      }
      request.log.error(error);
      sendProblem(
        reply,
        String(request.id),
        new ApiProblem(503, 'UNAVAILABLE', 'Service temporarily unavailable', true),
      );
    });
    this.app.setNotFoundHandler((request, reply) => {
      sendProblem(
        reply,
        String(request.id),
        new ApiProblem(404, 'NOT_FOUND', `No route for ${request.method} ${request.url}`),
      );
    });
  }

  private snapshot<T>(load: () => T, now: Date = new Date()): Snapshot<T> {
    return this.host.screwStore.transaction((db: DatabaseSync) => ({
      data: load(),
      cursor: this.host.screwEvents.headCursorIn(db),
      asOf: now.toISOString(),
    }));
  }

  private sendJson(
    reply: FastifyReply,
    snapshot: { cursor: string; asOf: string },
    data: unknown,
  ): void {
    reply
      .code(200)
      .header('X-Event-Cursor', snapshot.cursor)
      .header('X-Synced-At', snapshot.asOf)
      .type('application/json; charset=utf-8')
      .send(data);
  }

  private registerRoutes(): void {
    this.app.get('/api/dashboard', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.host.screwWorkspace.dashboard();
      this.sendJson(reply, { cursor: snapshot.cursor, asOf: snapshot.dashboard.asOf }, snapshot.dashboard);
    });

    this.app.get('/api/settings', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.snapshot(() => this.host.screwSettings.snapshot());
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/notifications', async (request, reply) => {
      const query = assertAllowedQuery(request.query, ['unread', 'kind', 'limit', 'cursor']);
      const unread = parseOptionalBoolean(query.unread, 'unread');
      const kind = parseOptionalEnum(query.kind, 'kind', ['approval', 'finding', 'expiry'] as const);
      const limit = parseLimit(query.limit);
      const scope = `notifications|unread=${String(unread)}|kind=${kind ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(query.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwNotifications.list({
          ...(unread === undefined ? {} : { unread }),
          ...(kind === undefined ? {} : { kind }),
          limit,
          offset,
        }),
      );
      const page = {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
        unreadCount: snapshot.data.unreadCount,
      };
      this.sendJson(reply, snapshot, page);
    });

    this.app.get('/api/sessions', async (request, reply) => {
      const query = assertAllowedQuery(request.query, ['query', 'state', 'pinned', 'limit', 'cursor']);
      const text = parseOptionalString(query.query, 'query', 120);
      const state = parseOptionalEnum(query.state, 'state', ['open', 'archived', 'all'] as const) ?? 'open';
      const pinned = parseOptionalBoolean(query.pinned, 'pinned');
      const limit = parseLimit(query.limit);
      const scope = `sessions|query=${text ?? ''}|state=${state}|pinned=${String(pinned)}|limit=${limit}`;
      const offset = decodeOffsetCursor(query.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWorkspace.listSessions({
          ...(text === undefined ? {} : { query: text }),
          state,
          ...(pinned === undefined ? {} : { pinned }),
          limit,
          offset,
        }),
      );
      const page = {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      };
      this.sendJson(reply, snapshot, page);
    });

    this.app.get('/api/events', async (request, reply) => {
      await this.handleEvents(request, reply);
    });
  }

  private registerStatic(): void {
    const root = this.config.staticDir;
    if (root === undefined || !existsSync(root)) return;
    const serve = (relative: string, reply: FastifyReply): unknown => {
      const target = resolve(root, relative);
      if (target !== root && !target.startsWith(root + sep)) {
        sendProblem(reply, String(reply.request.id), new ApiProblem(404, 'NOT_FOUND', 'Not found'));
        return;
      }
      try {
        if (!statSync(target).isFile()) throw new Error('not a file');
      } catch {
        sendProblem(
          reply,
          String(reply.request.id),
          new ApiProblem(404, 'NOT_FOUND', 'Not found'),
        );
        return;
      }
      const extension = extname(target).toLowerCase();
      reply.type(MIME[extension] ?? 'application/octet-stream');
      return reply.send(readFileSync(target));
    };
    this.app.get('/', async (_request, reply) => serve('index.html', reply));
    this.app.get('/:file', async (request, reply) => {
      const file = (request.params as { file?: string }).file;
      if (file === undefined || file.includes('/') || file.includes('\\') || file === '..') {
        sendProblem(reply, String(request.id), new ApiProblem(404, 'NOT_FOUND', 'Not found'));
        return;
      }
      return serve(file, reply);
    });
    this.app.get('/assets/*', async (request, reply) => {
      const wildcard = (request.params as { '*'?: string })['*'] ?? '';
      const relative = `assets/${wildcard}`;
      const target = resolve(root, relative);
      if (!target.startsWith(resolve(root, 'assets') + sep)) {
        sendProblem(reply, String(request.id), new ApiProblem(404, 'NOT_FOUND', 'Not found'));
        return;
      }
      return serve(relative, reply);
    });
  }

  private async handleEvents(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const query = assertAllowedQuery(request.query, ['after']);
    const afterQuery = parseOptionalString(query.after, 'after', 128);
    const headerRaw = request.headers['last-event-id'];
    if (Array.isArray(headerRaw)) throw badRequest('Last-Event-ID must be a single value', 'Last-Event-ID');
    const lastEventId = parseOptionalString(headerRaw, 'Last-Event-ID', 128);
    const requestedCursor = lastEventId ?? afterQuery;

    let afterSeq = this.host.screwEvents.headSeq();
    let resetReason: 'expired' | 'unknown' | 'gap' | null = null;
    if (requestedCursor !== undefined) {
      const resolved = this.host.screwEvents.resolveCursor(requestedCursor);
      if (resolved.valid) afterSeq = resolved.seq;
      else resetReason = resolved.reason;
    }

    reply.hijack();
    const raw = reply.raw;
    const controller = new AbortController();
    this.streams.add(controller);
    raw.on('close', () => controller.abort());
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Request-Id': String(request.id),
    });
    raw.flushHeaders?.();
    const writeEvent = (event: SseEvent): boolean => {
      if (raw.destroyed || raw.writableEnded) return false;
      try {
        raw.write(
          `id: ${event.eventId}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
        );
        return true;
      } catch {
        return false;
      }
    };
    try {
      if (resetReason !== null) {
        const eventId = `reset_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
        writeEvent({
          eventId,
          type: 'stream.reset',
          occurredAt: new Date().toISOString(),
          sessionId: null,
          taskId: null,
          turnId: null,
          nodeId: null,
          payload: { reason: resetReason },
        });
        raw.end();
        return;
      }
      while (!controller.signal.aborted) {
        const events = this.host.screwEvents.readAfter(afterSeq, 1000);
        for (const event of events) {
          if (!writeEvent(event)) {
            controller.abort();
            break;
          }
          const seq = this.host.screwEvents.seqOfEventId(event.eventId);
          if (seq === undefined) {
            controller.abort();
            break;
          }
          afterSeq = seq;
        }
        if (controller.signal.aborted) break;
        if (events.length >= 1000) continue;
        const result = await this.host.screwEvents.waitForChange(
          afterSeq,
          this.config.heartbeatMs,
          controller.signal,
        );
        if (result === 'aborted') break;
        if (result === 'timeout' && !raw.destroyed && !raw.writableEnded) {
          raw.write(': keepalive\n\n');
        }
      }
    } finally {
      this.streams.delete(controller);
      if (!raw.writableEnded) raw.end();
    }
  }
}

export const WebApiPlugin: Plugin.Object<WebApiConfig> = {
  name: 'screw-web-api',
  Config: WebApiConfigSchema as unknown as Plugin.Object<WebApiConfig>['Config'],
  inject: [
    'screwStore',
    'screwEvents',
    'screwWorkspace',
    'screwSettings',
    'screwNotifications',
  ],
  async apply(ctx: Context, config: WebApiConfig = {}): Promise<void> {
    const service = new WebApiService(ctx, config);
    ctx.effect(() => () => service.close());
    await service.start();
  },
};
