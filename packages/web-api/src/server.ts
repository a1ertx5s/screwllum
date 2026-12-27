import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import multipart from '@fastify/multipart';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import {
  WebApplicationError,
  type AttachmentQuery,
  type BusinessEngagementInput,
  type NewSessionBody,
  type NewTaskBody,
  type SendMessageInput,
  type TaskConfigChangeInput,
  type TaskListQuery,
  isValidCalendarDate,
} from '@screwllum/host';
import type { JsonRecord } from './contract.js';
import { findOpenApiContractPath, loadContract, type ContractValidator } from './contract.js';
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

function parseOptionalPositiveInt(value: string | undefined, field: string): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]*$/.test(value)) throw badRequest(`${field} 必须是正整数`, field);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw badRequest(`${field} 必须是正整数`, field);
  }
  return parsed;
}

function requirePositiveInt(value: string, field: string): number {
  const parsed = parseOptionalPositiveInt(value, field);
  if (parsed === undefined) throw badRequest(`${field} 必须是正整数`, field);
  return parsed;
}

function requireIfMatchHeader(value: unknown): string {
  if (typeof value !== 'string' || !/^"[1-9][0-9]*"$/.test(value)) {
    throw badRequest('If-Match 必须是带双引号的十进制正整数', 'If-Match');
  }
  return value;
}

function assertDateRange(query: Record<string, string | undefined>): void {
  for (const field of ['from', 'to'] as const) {
    const value = query[field];
    if (value !== undefined && !isValidCalendarDate(value)) {
      throw badRequest(`${field} 必须是 YYYY-MM-DD 日期`, field);
    }
  }
  if (query.from !== undefined && query.to !== undefined && query.to < query.from) {
    throw badRequest('to 不得早于 from', 'to');
  }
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
  private readonly contract: ContractValidator;
  private readonly resultsContract: ContractValidator;
  private readonly opsContract: ContractValidator;
  private readonly completeContract: ContractValidator;
  private readonly approvalContract: ContractValidator;
  private readonly onboardingContract: ContractValidator;
  private readonly autoContinueContract: ContractValidator;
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
    this.contract = loadContract().validator;
    this.resultsContract = loadContract(
      join(dirname(findOpenApiContractPath()), 'openapi.results.yaml'),
    ).validator;
    this.opsContract = loadContract(
      join(dirname(findOpenApiContractPath()), 'openapi.ops.yaml'),
    ).validator;
    this.completeContract = loadContract(
      join(dirname(findOpenApiContractPath()), 'openapi.complete.yaml'),
    ).validator;
    this.approvalContract = loadContract(
      join(dirname(findOpenApiContractPath()), 'openapi.approval.yaml'),
    ).validator;
    this.onboardingContract = loadContract(
      join(dirname(findOpenApiContractPath()), 'openapi.model-setup.yaml'),
    ).validator;
    this.autoContinueContract = loadContract(
      join(dirname(findOpenApiContractPath()), 'openapi.auto-continue.yaml'),
    ).validator;
    this.app = Fastify({
      logger: this.config.logger,
      genReqId: () => newRequestId(),
      bodyLimit: 21 * 1024 * 1024,
    });
    this.app.register(multipart, {
      limits: { fileSize: 20 * 1024 * 1024, files: 1, parts: 100 },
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
      if (error instanceof WebApplicationError) {
        sendProblem(
          reply,
          String(request.id),
          new ApiProblem(
            error.statusCode,
            error.code,
            error.message,
            error.options.retryable ?? false,
            error.options.fields,
            error.options.extras ?? {},
          ),
        );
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
    statusCode = 200,
  ): void {
    reply
      .code(statusCode)
      .header('X-Event-Cursor', snapshot.cursor)
      .header('X-Synced-At', snapshot.asOf)
      .type('application/json; charset=utf-8')
      .send(data);
  }

  private sendDownload(
    reply: FastifyReply,
    file: { name: string; mediaType: string; bytes: Buffer },
  ): void {
    const fallback = file.name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_') || 'download';
    reply
      .header(
        'Content-Disposition',
        `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      )
      .type(file.mediaType)
      .send(file.bytes);
  }

  private isJsonRecord(value: unknown): value is JsonRecord {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  private validateBody<T>(schemaName: string, value: unknown): T {
    if (!this.isJsonRecord(value)) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '请求体必须是 JSON 对象',
        false,
        [{ field: 'body', reason: '必须是 JSON 对象' }],
      );
    }
    const result = this.contract.validateSchema(schemaName, value);
    if (!result.valid) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '请求字段校验失败',
        false,
        result.errors.slice(0, 8).map((issue) => ({
          field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
          reason: issue.message,
        })),
      );
    }
    return value as T;
  }

  private validateResultsBody<T>(schemaName: string, value: unknown): T {
    if (!this.isJsonRecord(value)) {
      throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象', false, [
        { field: 'body', reason: '必须是 JSON 对象' },
      ]);
    }
    const result = this.resultsContract.validateSchema(schemaName, value);
    if (!result.valid) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '请求字段校验失败',
        false,
        result.errors.slice(0, 8).map((issue) => ({
          field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
          reason: issue.message,
        })),
      );
    }
    return value as T;
  }

  private validateOpsBody<T>(schemaName: string, value: unknown): T {
    if (!this.isJsonRecord(value)) {
      throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象', false, [
        { field: 'body', reason: '必须是 JSON 对象' },
      ]);
    }
    const result = this.opsContract.validateSchema(schemaName, value);
    if (!result.valid) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '请求字段校验失败',
        false,
        result.errors.slice(0, 8).map((issue) => ({
          field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
          reason: issue.message,
        })),
      );
    }
    return value as T;
  }

  private validateCompleteBody<T>(schemaName: string, value: unknown): T {
    if (!this.isJsonRecord(value)) {
      throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象', false, [
        { field: 'body', reason: '必须是 JSON 对象' },
      ]);
    }
    const result = this.completeContract.validateSchema(schemaName, value);
    if (!result.valid) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '请求字段校验失败',
        false,
        result.errors.slice(0, 8).map((issue) => ({
          field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
          reason: issue.message,
        })),
      );
    }
    return value as T;
  }

  private validateAutoContinueBody<T>(schemaName: string, value: unknown): T {
    if (!this.isJsonRecord(value)) {
      throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象', false, [
        { field: 'body', reason: '必须是 JSON 对象' },
      ]);
    }
    const result = this.autoContinueContract.validateSchema(schemaName, value);
    if (!result.valid) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '请求字段校验失败',
        false,
        result.errors.slice(0, 8).map((issue) => ({
          field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
          reason: issue.message,
        })),
      );
    }
    return value as T;
  }

  private idempotencyKey(request: FastifyRequest): string {
    const raw = request.headers['idempotency-key'];
    if (Array.isArray(raw)) throw badRequest('Idempotency-Key must be a single value', 'Idempotency-Key');
    if (typeof raw !== 'string' || raw.length < 1 || raw.length > 128) {
      throw new ApiProblem(
        400,
        'BAD_REQUEST',
        'Idempotency-Key 必须为 1..128 个字符',
        false,
        [{ field: 'Idempotency-Key', reason: '必须为 1..128 个字符' }],
      );
    }
    return raw;
  }

  private pathParam(request: FastifyRequest, name: string): string {
    const value = (request.params as Record<string, string | undefined>)[name];
    if (value === undefined || value.length < 1 || value.length > 128) {
      throw badRequest(`${name} must be 1..128 characters`, name);
    }
    return value;
  }

  private currentSnapshotMeta(): { cursor: string; asOf: string } {
    return {
      cursor: this.host.screwEvents.headCursor(),
      asOf: new Date().toISOString(),
    };
  }

  private async handleUploadAttachment(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const sessionId = this.pathParam(request, 'sessionId');
    if (this.host.screwChatSessions.getSession(sessionId) === undefined) {
      throw new WebApplicationError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const idempotencyKey = this.idempotencyKey(request);
    if (!request.isMultipart()) {
      throw new ApiProblem(415, 'UNSUPPORTED_MEDIA', '请求必须为 multipart/form-data');
    }
    let file: { filename: string; mediaType: string; bytes: Uint8Array } | undefined;
    let count = 0;
    try {
      for await (const part of request.parts()) {
        if (part.type === 'field') {
          throw new ApiProblem(
            422,
            'VALIDATION_FAILED',
            '只允许单个 file 表单字段',
            false,
            [{ field: part.fieldname, reason: '不允许的表单字段' }],
          );
        }
        count += 1;
        if (part.fieldname !== 'file' || count > 1) {
          throw new ApiProblem(
            422,
            'VALIDATION_FAILED',
            '只允许上传一个 file 文件',
            false,
            [{ field: 'file', reason: '必须是唯一的 file 字段' }],
          );
        }
        const bytes = await part.toBuffer();
        if (bytes.length > 20 * 1024 * 1024) {
          throw new ApiProblem(413, 'FILE_TOO_LARGE', '单个文件最大 20 MiB');
        }
        const filename = basename((part.filename ?? '').replaceAll('\\', '/'));
        if (filename === '' || filename === '.' || filename === '..' || filename.length > 255) {
          throw new ApiProblem(
            422,
            'VALIDATION_FAILED',
            '文件名必须为 1..255 个字符',
            false,
            [{ field: 'file', reason: '文件名无效' }],
          );
        }
        file = {
          filename,
          mediaType: part.mimetype || 'application/octet-stream',
          bytes,
        };
      }
    } catch (error) {
      if (error instanceof ApiProblem || error instanceof WebApplicationError) throw error;
      const candidate = error as { code?: string; statusCode?: number; message?: string };
      if (candidate.code === 'FST_REQ_FILE_TOO_LARGE') {
        throw new ApiProblem(413, 'FILE_TOO_LARGE', '单个文件最大 20 MiB');
      }
      if (candidate.code === 'FST_FILES_LIMIT' || candidate.code === 'FST_PARTS_LIMIT') {
        throw new ApiProblem(422, 'VALIDATION_FAILED', '只允许上传一个 file 文件');
      }
      if (candidate.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
        throw new ApiProblem(415, 'UNSUPPORTED_MEDIA', '请求必须为 multipart/form-data');
      }
      throw new ApiProblem(400, 'BAD_REQUEST', candidate.message ?? 'multipart 请求格式错误');
    }
    if (file === undefined) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '缺少 file 文件',
        false,
        [{ field: 'file', reason: '必须提供一个文件' }],
      );
    }
    if (file.bytes.length === 0) {
      throw new ApiProblem(
        422,
        'VALIDATION_FAILED',
        '文件不能为空',
        false,
        [{ field: 'file', reason: '文件至少需要 1 字节' }],
      );
    }
    const result = this.host.screwWebBatchB.uploadAttachment(sessionId, file, idempotencyKey);
    this.sendJson(reply, this.currentSnapshotMeta(), result.body, result.statusCode);
  }

  private sendMutation<T>(
    reply: FastifyReply,
    result: { statusCode: number; body: T },
  ): void {
    this.sendJson(reply, this.currentSnapshotMeta(), result.body, result.statusCode);
  }

  private registerRoutes(): void {
    this.app.get('/api/dashboard', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.host.screwWorkspace.dashboard();
      this.sendJson(reply, { cursor: snapshot.cursor, asOf: snapshot.dashboard.asOf }, snapshot.dashboard);
    });

    this.app.get('/api/dashboard/trend', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['days']);
      const days = parseOptionalEnum(raw.days, 'days', ['7', '14'] as const) ?? '7';
      const snapshot = this.snapshot(() =>
        this.host.screwWorkspace.trend(Number(days) as 7 | 14),
      );
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/dashboard/todos', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['kind', 'limit', 'cursor']);
      const kind = parseOptionalEnum(raw.kind, 'kind', ['approval', 'finding', 'expiry'] as const);
      const limit = parseLimit(raw.limit);
      const scope = `todos|kind=${kind ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() => {
        const all = this.host.screwWorkspace.listTodos(kind);
        return { items: all.slice(offset, offset + limit), total: all.length };
      });
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.get('/api/search', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['query', 'type', 'limit', 'cursor']);
      const text = parseOptionalString(raw.query, 'query', 120);
      if (text === undefined) throw badRequest('query 必填', 'query');
      const type = parseOptionalEnum(raw.type, 'type', [
        'session', 'task', 'engagement', 'approval', 'evidence', 'finding', 'document',
        'node', 'fact', 'report', 'settings',
      ] as const);
      const limit = parseLimit(raw.limit);
      const scope = `search|query=${text}|type=${type ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() => {
        const all = this.host.screwWorkspace.searchWorkspace(text, type);
        return { items: all.slice(offset, offset + limit), total: all.length };
      });
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.get('/api/setup/status', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.snapshot(() => this.host.screwSettings.setupStatus());
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/setup/complete', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      if (!this.isJsonRecord(request.body)) {
        throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象');
      }
      const checked = this.onboardingContract.validateSchema('SetupCompletion', request.body);
      if (!checked.valid) {
        throw new ApiProblem(
          422,
          'VALIDATION_FAILED',
          '请求字段校验失败',
          false,
          checked.errors.slice(0, 8).map((issue) => ({
            field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
            reason: issue.message,
          })),
        );
      }
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.completeInitialSetup(
        request.body as { provider: any; allocation: any; defaults: any; preferences?: any },
        ifMatch,
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.post('/api/settings/providers/models', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      if (!this.isJsonRecord(request.body)) {
        throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象');
      }
      const checked = this.onboardingContract.validateSchema('ModelDiscoveryRequest', request.body);
      if (!checked.valid) {
        throw new ApiProblem(
          422,
          'VALIDATION_FAILED',
          '请求字段校验失败',
          false,
          checked.errors.slice(0, 8).map((issue) => ({
            field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
            reason: issue.message,
          })),
        );
      }
      const result = await this.host.screwSettings.discoverModels(
        request.body as {
          protocol: 'openai_compatible' | 'openai_responses' | 'anthropic_messages' | 'ollama';
          endpoint: string;
          apiKey?: string;
          providerId?: string;
        },
      );
      this.sendJson(reply, this.currentSnapshotMeta(), result, 200);
    });

    this.app.put('/api/settings/providers/:providerId/credential', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const providerId = this.pathParam(request, 'providerId');
      if (!this.isJsonRecord(request.body)) {
        throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象');
      }
      const checked = this.onboardingContract.validateSchema('ProviderCredentialInput', request.body);
      if (!checked.valid) {
        throw new ApiProblem(
          422,
          'VALIDATION_FAILED',
          '请求字段校验失败',
          false,
          checked.errors.slice(0, 8).map((issue) => ({
            field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
            reason: issue.message,
          })),
        );
      }
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.setProviderCredential(
        providerId,
        (request.body as unknown as { apiKey: string }).apiKey,
        ifMatch,
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.get('/api/settings', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.snapshot(() => this.host.screwSettings.snapshot());
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/settings/providers/validate', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      this.validateCompleteBody<any>('Provider', request.body);
      const snapshot = this.snapshot(() => this.host.screwSettings.validateProvider(request.body));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/settings/impact', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      this.validateCompleteBody<any>('ImpactInput', request.body);
      const snapshot = this.snapshot(() => this.host.screwSettings.previewSettings(request.body));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/settings/providers', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      this.validateCompleteBody<any>('Provider', request.body);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.createProvider(request.body, ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 201);
    });

    this.app.put('/api/settings/providers/:providerId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const providerId = this.pathParam(request, 'providerId');
      this.validateCompleteBody<any>('SaveProvider', request.body);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.saveProvider(providerId, request.body, ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.post('/api/settings/providers/:providerId/remove', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const providerId = this.pathParam(request, 'providerId');
      this.validateCompleteBody<any>('RemoveProvider', request.body);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.removeProvider(providerId, request.body, ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.put('/api/settings/allocation', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      this.validateCompleteBody<any>('Allocation', request.body);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.saveAllocation(request.body, ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.put('/api/settings/defaults', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      this.validateCompleteBody<any>('Budget', request.body);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.saveDefaults(request.body, ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.put('/api/settings/preferences', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      this.validateCompleteBody<any>('Preferences', request.body);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.savePreferences(request.body, ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.post('/api/settings/reset', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const key = this.idempotencyKey(request);
      const ifMatch = requireIfMatchHeader(request.headers['if-match']);
      const settings = this.host.screwSettings.resetSettings(ifMatch, key);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
    });

    this.app.get('/api/settings/export', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const settings = this.host.screwSettings.snapshot();
      this.sendDownload(reply, {
        name: 'export.json',
        mediaType: 'application/json; charset=utf-8',
        bytes: Buffer.from(JSON.stringify(settings), 'utf8'),
      });
    });

    this.app.get('/api/knowledge/categories', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.snapshot(() => this.host.screwWebResults.listKnowledgeCategories());
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/knowledge/categories', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const input = this.validateCompleteBody<{ name: string }>('CategoryInput', request.body);
      const key = this.idempotencyKey(request);
      const category = this.host.screwWebResults.createKnowledgeCategory(input, key);
      this.sendJson(reply, this.currentSnapshotMeta(), category, 201);
    });

    this.app.get('/api/knowledge/documents', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'categoryId', 'taskId', 'findingId', 'evidenceId', 'starred', 'tag', 'archived', 'limit', 'cursor',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const categoryId = parseOptionalString(raw.categoryId, 'categoryId', 128);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const findingId = parseOptionalString(raw.findingId, 'findingId', 128);
      const evidenceId = parseOptionalString(raw.evidenceId, 'evidenceId', 128);
      const starred = parseOptionalBoolean(raw.starred, 'starred');
      const tag = parseOptionalString(raw.tag, 'tag', 70);
      const archived = parseOptionalBoolean(raw.archived, 'archived');
      const limit = parseLimit(raw.limit);
      const scope = `documents|query=${text ?? ''}|category=${categoryId ?? ''}|task=${taskId ?? ''}|finding=${findingId ?? ''}|evidence=${evidenceId ?? ''}|starred=${String(starred)}|tag=${tag ?? ''}|archived=${String(archived)}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() => this.host.screwWebResults.listKnowledgeDocuments({
        ...(text === undefined ? {} : { query: text }),
        ...(categoryId === undefined ? {} : { categoryId }),
        ...(taskId === undefined ? {} : { taskId }),
        ...(findingId === undefined ? {} : { findingId }),
        ...(evidenceId === undefined ? {} : { evidenceId }),
        ...(starred === undefined ? {} : { starred }),
        ...(tag === undefined ? {} : { tag }),
        ...(archived === undefined ? {} : { archived }),
        limit,
        offset,
      }));
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.post('/api/knowledge/documents', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const input = this.validateCompleteBody<any>('DocumentInput', request.body);
      const key = this.idempotencyKey(request);
      const document = this.host.screwWebResults.createKnowledgeDocument(input, key);
      this.sendJson(reply, this.currentSnapshotMeta(), document, 201);
    });

    this.app.get('/api/knowledge/documents/:documentId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getKnowledgeDocument(documentId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.put('/api/knowledge/documents/:documentId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const input = this.validateCompleteBody<any>('DocumentInput', request.body);
      const key = this.idempotencyKey(request);
      const document = this.host.screwWebResults.editKnowledgeDocument(
        documentId, input, request.headers['if-match'], key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), document, 200);
    });

    this.app.get('/api/knowledge/documents/:documentId/revisions', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['limit', 'cursor']);
      const documentId = this.pathParam(request, 'documentId');
      const limit = parseLimit(raw.limit);
      const scope = `revisions|${documentId}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listKnowledgeRevisions(documentId, limit, offset),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.get('/api/knowledge/documents/:documentId/revisions/:revision', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const revision = requirePositiveInt(this.pathParam(request, 'revision'), 'revision');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getKnowledgeRevision(documentId, revision));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/knowledge/documents/:documentId/revisions/:revision/restore', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const revision = requirePositiveInt(this.pathParam(request, 'revision'), 'revision');
      const key = this.idempotencyKey(request);
      const document = this.host.screwWebResults.restoreKnowledgeRevision(
        documentId, revision, request.headers['if-match'], key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), document, 200);
    });

    this.app.put('/api/knowledge/documents/:documentId/archive', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const input = this.validateCompleteBody<{ archived: boolean }>('ArchiveFlag', request.body);
      const key = this.idempotencyKey(request);
      const document = this.host.screwWebResults.setKnowledgeDocumentFlag(
        documentId, 'archived', input.archived, request.headers['if-match'], key, 'PUT',
      );
      this.sendJson(reply, this.currentSnapshotMeta(), document, 200);
    });

    this.app.put('/api/knowledge/documents/:documentId/bookmark', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const input = this.validateCompleteBody<{ starred: boolean }>('Bookmark', request.body);
      const key = this.idempotencyKey(request);
      const document = this.host.screwWebResults.setKnowledgeDocumentFlag(
        documentId, 'starred', input.starred, request.headers['if-match'], key, 'PUT',
      );
      this.sendJson(reply, this.currentSnapshotMeta(), document, 200);
    });

    this.app.get('/api/knowledge/documents/:documentId/revisions/:revision/file', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const documentId = this.pathParam(request, 'documentId');
      const revision = requirePositiveInt(this.pathParam(request, 'revision'), 'revision');
      const file = this.host.screwWebResults.readKnowledgeRevisionFile(documentId, revision);
      this.sendDownload(reply, file);
    });

    this.app.post('/api/knowledge/import', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const key = this.idempotencyKey(request);
      if (!request.isMultipart()) throw new ApiProblem(415, 'UNSUPPORTED_MEDIA', '请求必须为 multipart/form-data');
      let file: { filename: string; mediaType: string; bytes: Uint8Array } | undefined;
      let count = 0;
      for await (const part of request.parts()) {
        if (part.type === 'field') throw new ApiProblem(422, 'VALIDATION_FAILED', '只允许单个 file 字段');
        count += 1;
        if (part.fieldname !== 'file' || count > 1) throw new ApiProblem(422, 'VALIDATION_FAILED', '只允许上传一个 file 文件');
        const bytes = await part.toBuffer();
        file = { filename: part.filename ?? '', mediaType: part.mimetype, bytes };
      }
      if (file === undefined) throw new ApiProblem(422, 'VALIDATION_FAILED', '缺少 file 文件');
      const draft = this.host.screwWebResults.importKnowledgeDraft(
        basename(file.filename.replaceAll('\\', '/')), file.mediaType, Buffer.from(file.bytes), key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), draft, 200);
    });

    this.app.get('/api/settings/approval-mode', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.snapshot(() => ({
        autoApprove: this.host.screwSettings.autoApproveEnabled(),
      }));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.put('/api/settings/approval-mode', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      if (!this.isJsonRecord(request.body)) {
        throw new ApiProblem(422, 'VALIDATION_FAILED', '请求体必须是 JSON 对象');
      }
      const result = this.approvalContract.validateSchema('ApprovalSetting', request.body);
      if (!result.valid) {
        throw new ApiProblem(
          422,
          'VALIDATION_FAILED',
          '请求字段校验失败',
          false,
          result.errors.slice(0, 8).map((issue) => ({
            field: issue.path === '/' ? 'body' : issue.path.replace(/^\//, '').replaceAll('/', '.'),
            reason: issue.message,
          })),
        );
      }
      const input = request.body as unknown as { autoApprove: boolean };
      const settings = this.host.screwSettings.setAutoApprove(input.autoApprove);
      this.sendJson(reply, this.currentSnapshotMeta(), settings, 200);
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

    this.app.post('/api/notifications/read', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const input = this.validateCompleteBody<{ notificationIds: string[] }>('MarkRead', request.body);
      const key = this.idempotencyKey(request);
      const result = this.host.screwNotifications.markRead(input.notificationIds, key);
      this.sendJson(reply, this.currentSnapshotMeta(), result, 200);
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

    this.app.post('/api/sessions', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const raw = request.body ?? {};
      if (this.isJsonRecord(raw) && (raw.approvalMode === 'self-approve' || raw.loopMode === 'autonomous')) {
        throw new ApiProblem(
          422,
          'POLICY_UNSUPPORTED',
          'Web 首版仅支持 human 与 single',
          false,
          [
            ...(raw.approvalMode === 'self-approve'
              ? [{ field: 'approvalMode', reason: '请改用 human' }]
              : []),
            ...(raw.loopMode === 'autonomous'
              ? [{ field: 'loopMode', reason: '请改用 single' }]
              : []),
          ],
        );
      }
      const input = this.validateBody<NewSessionBody>('NewSession', raw);
      const key = this.idempotencyKey(request);
      this.sendMutation(reply, this.host.screwWebBatchB.createSession(input, key));
    });

    this.app.get('/api/sessions/:sessionId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const snapshot = this.snapshot(() => this.host.screwWebM3.getSessionDetailExtended(sessionId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.patch('/api/sessions/:sessionId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const input = this.validateCompleteBody<{
        title?: string;
        pinned?: boolean;
        state?: 'open' | 'archived';
      }>('EditSession', request.body);
      const key = this.idempotencyKey(request);
      const session = this.host.screwWebBatchB.updateSession(
        sessionId,
        input,
        request.headers['if-match'],
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), session, 200);
    });

    this.app.get('/api/sessions/:sessionId/messages', async (request, reply) => {
      const sessionId = this.pathParam(request, 'sessionId');
      const raw = assertAllowedQuery(request.query, ['scope', 'taskId', 'limit', 'cursor']);
      const scope = parseOptionalEnum(raw.scope, 'scope', ['all', 'session', 'task'] as const) ?? 'all';
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      if (scope === 'task' && taskId === undefined) {
        throw badRequest('scope=task 时必须提供 taskId', 'taskId');
      }
      if (scope !== 'task' && taskId !== undefined) {
        throw badRequest('仅 scope=task 时允许传 taskId', 'taskId');
      }
      const limit = parseLimit(raw.limit);
      const cursorScope = `messages|${sessionId}|scope=${scope}|task=${taskId ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, cursorScope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebM3.listMessages(sessionId, {
          scope,
          ...(taskId === undefined ? {} : { taskId }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(cursorScope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.post('/api/sessions/:sessionId/messages', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const input = this.validateBody<SendMessageInput>('SendMessage', request.body);
      const key = this.idempotencyKey(request);
      const turn = this.host.screwWebM3.sendMessage(sessionId, input, key);
      this.sendJson(reply, this.currentSnapshotMeta(), turn, 202);
    });

    this.app.get('/api/sessions/:sessionId/turns/:turnId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const turnId = this.pathParam(request, 'turnId');
      const snapshot = this.snapshot(() => this.host.screwWebM3.getTurn(sessionId, turnId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/sessions/:sessionId/turns/:turnId/stop', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const turnId = this.pathParam(request, 'turnId');
      const key = this.idempotencyKey(request);
      const turn = this.host.screwWebM3.stopTurn(sessionId, turnId, key);
      this.sendJson(reply, this.currentSnapshotMeta(), turn, 200);
    });

    this.app.post('/api/sessions/:sessionId/turns/:turnId/retry', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const turnId = this.pathParam(request, 'turnId');
      const key = this.idempotencyKey(request);
      const turn = this.host.screwWebM3.retryTurn(sessionId, turnId, key);
      this.sendJson(reply, this.currentSnapshotMeta(), turn, 202);
    });

    this.app.get('/api/sessions/:sessionId/auto-continue', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const snapshot = this.snapshot(() => this.host.screwWebM3.getAutoContinue(sessionId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.put('/api/sessions/:sessionId/auto-continue', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const input = this.validateAutoContinueBody<{ enabled: boolean }>(
        'SessionAutoContinueUpdate',
        request.body,
      );
      const state = this.host.screwWebM3.setAutoContinue(sessionId, input.enabled);
      this.sendJson(reply, this.currentSnapshotMeta(), state, 200);
    });

    this.app.get('/api/sessions/:sessionId/attachments', async (request, reply) => {
      const sessionId = this.pathParam(request, 'sessionId');
      const raw = assertAllowedQuery(request.query, ['taskId', 'query', 'limit', 'cursor']);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const text = parseOptionalString(raw.query, 'query', 120);
      const limit = parseLimit(raw.limit);
      const scope = `attachments|${sessionId}|task=${taskId ?? ''}|query=${text ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebBatchB.listAttachments(sessionId, {
          ...(taskId === undefined ? {} : { taskId }),
          ...(text === undefined ? {} : { query: text }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.post('/api/sessions/:sessionId/attachments', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      await this.handleUploadAttachment(request, reply);
    });

    this.app.get('/api/sessions/:sessionId/attachments/:attachmentId/preview', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const attachmentId = this.pathParam(request, 'attachmentId');
      const snapshot = this.snapshot(() =>
        this.host.screwWebBatchB.previewAttachment(sessionId, attachmentId),
      );
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.put('/api/sessions/:sessionId/attachments/:attachmentId/tasks', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const sessionId = this.pathParam(request, 'sessionId');
      const attachmentId = this.pathParam(request, 'attachmentId');
      const input = this.validateCompleteBody<{ taskIds: string[] }>('TaskBindings', request.body);
      const key = this.idempotencyKey(request);
      const attachment = this.host.screwWebBatchB.bindAttachment(
        sessionId,
        attachmentId,
        input,
        request.headers['if-match'],
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), attachment, 200);
    });

    this.app.get('/api/engagements', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['query', 'status', 'from', 'to', 'limit', 'cursor']);
      const text = parseOptionalString(raw.query, 'query', 120);
      const status = parseOptionalEnum(raw.status, 'status', [
        'scheduled', 'active', 'expiring', 'expired', 'disabled',
      ] as const);
      assertDateRange(raw);
      const limit = parseLimit(raw.limit);
      const scope = `engagements|query=${text ?? ''}|status=${status ?? ''}|from=${raw.from ?? ''}|to=${raw.to ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebBatchB.listEngagements({
          ...(text === undefined ? {} : { query: text }),
          ...(status === undefined ? {} : { status }),
          ...(raw.from === undefined ? {} : { from: raw.from }),
          ...(raw.to === undefined ? {} : { to: raw.to }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.post('/api/engagements', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const input = this.validateBody<BusinessEngagementInput>('EngagementInput', request.body);
      const key = this.idempotencyKey(request);
      this.sendMutation(reply, this.host.screwWebBatchB.createEngagement(input, key));
    });


    this.app.get('/api/engagements/:engagementId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const engagementId = this.pathParam(request, 'engagementId');
      const snapshot = this.snapshot(() => this.host.screwWebBatchB.getEngagementDetail(engagementId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.put('/api/engagements/:engagementId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const engagementId = this.pathParam(request, 'engagementId');
      const input = this.validateCompleteBody<BusinessEngagementInput>('EngagementInput', request.body);
      const key = this.idempotencyKey(request);
      const view = this.host.screwWebBatchB.updateEngagement(
        engagementId, input, request.headers['if-match'], key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), view, 200);
    });

    this.app.put('/api/engagements/:engagementId/enabled', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const engagementId = this.pathParam(request, 'engagementId');
      const input = this.validateCompleteBody<{ enabled: boolean }>('Enabled', request.body);
      const key = this.idempotencyKey(request);
      const view = this.host.screwWebBatchB.setEngagementEnabled(
        engagementId, input.enabled, request.headers['if-match'], key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), view, 200);
    });

    this.app.get('/api/engagements/:engagementId/history', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['limit', 'cursor']);
      const engagementId = this.pathParam(request, 'engagementId');
      const limit = parseLimit(raw.limit);
      const scope = `engagement-history|${engagementId}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebBatchB.listEngagementHistory(engagementId, limit, offset),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.get('/api/tasks/create-options', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const snapshot = this.snapshot(() => this.host.screwWebBatchB.createOptions());
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/tasks', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'status', 'engagementId', 'sessionId', 'pendingApproval', 'sort', 'limit', 'cursor',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const status =
        parseOptionalEnum(raw.status, 'status', [
          'all', 'draft', 'active', 'paused', 'closing', 'completed', 'failed', 'cancelled',
        ] as const) ?? 'all';
      const engagementId = parseOptionalString(raw.engagementId, 'engagementId', 128);
      const sessionId = parseOptionalString(raw.sessionId, 'sessionId', 128);
      const pendingApproval = parseOptionalBoolean(raw.pendingApproval, 'pendingApproval');
      const sort =
        parseOptionalEnum(raw.sort, 'sort', ['updated_desc', 'created_desc', 'name_asc'] as const) ??
        'updated_desc';
      const limit = parseLimit(raw.limit);
      const scope = `tasks|query=${text ?? ''}|status=${status}|engagement=${engagementId ?? ''}|session=${sessionId ?? ''}|pending=${String(pendingApproval)}|sort=${sort}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const query: TaskListQuery = {
        ...(text === undefined ? {} : { query: text }),
        status,
        ...(engagementId === undefined ? {} : { engagementId }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(pendingApproval === undefined ? {} : { pendingApproval }),
        sort,
        limit,
        offset,
      };
      const snapshot = this.snapshot(() => this.host.screwWebBatchB.listTasks(query));
      this.sendJson(reply, snapshot, {
        ...snapshot.data,
        nextCursor: nextOffsetCursor(scope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.post('/api/tasks', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const input = this.validateBody<NewTaskBody>('NewTask', request.body);
      this.sendMutation(reply, this.host.screwWebBatchB.createTask(input));
    });

    this.app.get('/api/task-requests/:clientRequestId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const clientRequestId = this.pathParam(request, 'clientRequestId');
      const snapshot = this.snapshot(() =>
        this.host.screwWebBatchB.getTaskCreation(clientRequestId),
      );
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/tasks/:taskId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const snapshot = this.snapshot(() => this.host.screwWebBatchB.getTaskDetail(taskId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/tasks/:taskId/start', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const key = this.idempotencyKey(request);
      const task = this.host.screwWebM4.startTask(taskId, request.headers['if-match'], key);
      this.sendJson(reply, this.currentSnapshotMeta(), task, 200);
    });

    this.app.post('/api/tasks/:taskId/pause', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const key = this.idempotencyKey(request);
      const task = this.host.screwWebM4.pauseTask(taskId, request.headers['if-match'], key);
      this.sendJson(reply, this.currentSnapshotMeta(), task, 200);
    });

    this.app.post('/api/tasks/:taskId/resume', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const key = this.idempotencyKey(request);
      const task = this.host.screwWebM4.resumeTask(taskId, request.headers['if-match'], key);
      this.sendJson(reply, this.currentSnapshotMeta(), task, 200);
    });

    this.app.post('/api/tasks/:taskId/end', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const body = request.body === undefined || request.body === null ? {} : request.body;
      const input = this.validateBody<{ reason?: string }>('EndTask', body);
      const key = this.idempotencyKey(request);
      const task = this.host.screwWebM4.endTask(
        taskId,
        request.headers['if-match'],
        key,
        input.reason,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), task, 202);
    });

    this.app.put('/api/tasks/:taskId/config', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const input = this.validateOpsBody<TaskConfigChangeInput>('TaskConfigChange', request.body);
      const key = this.idempotencyKey(request);
      const detail = this.host.screwWebM4.updateTaskConfig(
        taskId,
        input,
        request.headers['if-match'],
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), detail, 200);
    });

    this.app.get('/api/tasks/:taskId/execution', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const snapshot = this.snapshot(() => this.host.screwWebM4.getExecution(taskId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/tasks/:taskId/nodes/:nodeId/events', async (request, reply) => {
      const taskId = this.pathParam(request, 'taskId');
      const nodeId = this.pathParam(request, 'nodeId');
      const raw = assertAllowedQuery(request.query, ['round', 'query', 'limit', 'cursor']);
      let round: number | undefined;
      if (raw.round !== undefined) {
        if (!/^[1-9]\d*$/.test(raw.round) || !Number.isSafeInteger(Number(raw.round))) {
          throw badRequest('round 必须是正整数', 'round');
        }
        round = Number(raw.round);
      }
      const text = parseOptionalString(raw.query, 'query', 120);
      const limit = parseLimit(raw.limit);
      const cursorScope = `node-records|${taskId}|${nodeId}|round=${String(round)}|query=${text ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, cursorScope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebM4.listNodeRecords(taskId, nodeId, {
          ...(round === undefined ? {} : { round }),
          ...(text === undefined ? {} : { query: text }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(cursorScope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.get('/api/approvals', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'taskId', 'sessionId', 'nodeId', 'engagementId', 'status', 'from', 'to', 'limit', 'cursor',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const sessionId = parseOptionalString(raw.sessionId, 'sessionId', 128);
      const nodeId = parseOptionalString(raw.nodeId, 'nodeId', 128);
      const engagementId = parseOptionalString(raw.engagementId, 'engagementId', 128);
      const status = parseOptionalEnum(raw.status, 'status', [
        'pending', 'approved', 'denied', 'expired', 'cancelled',
      ] as const);
      for (const name of ['from', 'to'] as const) {
        if (raw[name] !== undefined && !isValidCalendarDate(raw[name] as string)) {
          throw badRequest(`${name} 必须是 YYYY-MM-DD`, name);
        }
      }
      if (raw.from !== undefined && raw.to !== undefined && (raw.to as string) < (raw.from as string)) {
        throw badRequest('to 不得早于 from', 'to');
      }
      const limit = parseLimit(raw.limit);
      const cursorScope =
        `approvals|query=${text ?? ''}|task=${taskId ?? ''}|session=${sessionId ?? ''}` +
        `|node=${nodeId ?? ''}|engagement=${engagementId ?? ''}|status=${status ?? ''}` +
        `|from=${raw.from ?? ''}|to=${raw.to ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, cursorScope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebM4.listApprovals({
          ...(text === undefined ? {} : { query: text }),
          ...(taskId === undefined ? {} : { taskId }),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(nodeId === undefined ? {} : { nodeId }),
          ...(engagementId === undefined ? {} : { engagementId }),
          ...(status === undefined ? {} : { status }),
          ...(raw.from === undefined ? {} : { from: raw.from }),
          ...(raw.to === undefined ? {} : { to: raw.to }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(cursorScope, offset, limit, snapshot.data.items.length, snapshot.data.total),
      });
    });

    this.app.get('/api/approvals/export', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'taskId', 'sessionId', 'nodeId', 'engagementId', 'status', 'from', 'to',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const sessionId = parseOptionalString(raw.sessionId, 'sessionId', 128);
      const nodeId = parseOptionalString(raw.nodeId, 'nodeId', 128);
      const engagementId = parseOptionalString(raw.engagementId, 'engagementId', 128);
      const status = parseOptionalEnum(raw.status, 'status', [
        'pending', 'approved', 'denied', 'expired', 'cancelled',
      ] as const);
      assertDateRange(raw);
      const items = this.host.screwWebM4.exportApprovals({
        ...(text === undefined ? {} : { query: text }),
        ...(taskId === undefined ? {} : { taskId }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(nodeId === undefined ? {} : { nodeId }),
        ...(engagementId === undefined ? {} : { engagementId }),
        ...(status === undefined ? {} : { status }),
        ...(raw.from === undefined ? {} : { from: raw.from }),
        ...(raw.to === undefined ? {} : { to: raw.to }),
      });
      this.sendDownload(reply, {
        name: 'approvals-export.json',
        mediaType: 'application/json; charset=utf-8',
        bytes: Buffer.from(JSON.stringify(items), 'utf8'),
      });
    });

    this.app.get('/api/approvals/:approvalId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const approvalId = this.pathParam(request, 'approvalId');
      const snapshot = this.snapshot(() => this.host.screwWebM4.approvalView(approvalId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/approvals/:approvalId/decision', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const approvalId = this.pathParam(request, 'approvalId');
      const input = this.validateBody<{ decision: 'approved' | 'denied'; note?: string }>(
        'Decision',
        request.body,
      );
      const key = this.idempotencyKey(request);
      const approval = this.host.screwWebM4.decideApproval(
        approvalId,
        input.decision,
        input.note,
        request.headers['if-match'],
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), approval, 200);
    });

    this.app.get('/api/tasks/:taskId/intents', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'round', 'nodeId', 'status', 'limit', 'cursor',
      ]);
      const taskId = this.pathParam(request, 'taskId');
      const text = parseOptionalString(raw.query, 'query', 120);
      const round = parseOptionalPositiveInt(raw.round, 'round');
      const nodeId = parseOptionalString(raw.nodeId, 'nodeId', 128);
      const status = parseOptionalEnum(raw.status, 'status', [
        'pending', 'ready', 'running', 'done', 'blocked', 'exhausted', 'failed', 'cancelled',
      ] as const);
      const limit = parseLimit(raw.limit);
      const scope =
        `intents|${taskId}|query=${text ?? ''}|round=${round ?? ''}|node=${nodeId ?? ''}` +
        `|status=${status ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listIntents(taskId, {
          ...(text === undefined ? {} : { query: text }),
          ...(round === undefined ? {} : { round }),
          ...(nodeId === undefined ? {} : { nodeId }),
          ...(status === undefined ? {} : { status }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(
          scope,
          offset,
          limit,
          snapshot.data.items.length,
          snapshot.data.total,
        ),
      });
    });

    this.app.get('/api/tasks/:taskId/intents/:intentId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const intentId = this.pathParam(request, 'intentId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getIntent(taskId, intentId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/tasks/:taskId/facts', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'round', 'nodeId', 'confidence', 'source', 'limit', 'cursor',
      ]);
      const taskId = this.pathParam(request, 'taskId');
      const text = parseOptionalString(raw.query, 'query', 120);
      const round = parseOptionalPositiveInt(raw.round, 'round');
      const nodeId = parseOptionalString(raw.nodeId, 'nodeId', 128);
      const confidence = parseOptionalEnum(raw.confidence, 'confidence', [
        'observed', 'inferred',
      ] as const);
      const source = parseOptionalEnum(raw.source, 'source', [
        'target_response', 'tool_output', 'third_party_intel', 'operator_input', 'inference',
      ] as const);
      const limit = parseLimit(raw.limit);
      const scope =
        `facts|${taskId}|query=${text ?? ''}|round=${round ?? ''}|node=${nodeId ?? ''}` +
        `|confidence=${confidence ?? ''}|source=${source ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listFacts(taskId, {
          ...(text === undefined ? {} : { query: text }),
          ...(round === undefined ? {} : { round }),
          ...(nodeId === undefined ? {} : { nodeId }),
          ...(confidence === undefined ? {} : { confidence }),
          ...(source === undefined ? {} : { source }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(
          scope,
          offset,
          limit,
          snapshot.data.items.length,
          snapshot.data.total,
        ),
      });
    });

    this.app.get('/api/tasks/:taskId/facts/:factId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const factId = this.pathParam(request, 'factId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getFact(taskId, factId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/tasks/:taskId/activity', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'kind', 'from', 'to', 'limit', 'cursor',
      ]);
      const taskId = this.pathParam(request, 'taskId');
      const text = parseOptionalString(raw.query, 'query', 120);
      const kind = parseOptionalEnum(raw.kind, 'kind', [
        'task', 'node', 'approval', 'intent', 'evidence', 'finding', 'report', 'note',
      ] as const);
      assertDateRange(raw);
      const limit = parseLimit(raw.limit);
      const scope =
        `activity|${taskId}|query=${text ?? ''}|kind=${kind ?? ''}` +
        `|from=${raw.from ?? ''}|to=${raw.to ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listActivity(taskId, {
          ...(text === undefined ? {} : { query: text }),
          ...(kind === undefined ? {} : { kind }),
          ...(raw.from === undefined ? {} : { from: raw.from }),
          ...(raw.to === undefined ? {} : { to: raw.to }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(
          scope,
          offset,
          limit,
          snapshot.data.items.length,
          snapshot.data.total,
        ),
      });
    });

    this.app.post('/api/tasks/:taskId/notes', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const input = this.validateCompleteBody<{ text: string }>('TaskNote', request.body);
      const key = this.idempotencyKey(request);
      const activity = this.host.screwWebResults.addTaskNote(taskId, input.text, key);
      this.sendJson(reply, this.currentSnapshotMeta(), activity, 201);
    });

    this.app.get('/api/evidence', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'taskId', 'nodeId', 'findingId', 'starred', 'type', 'linked',
        'from', 'to', 'limit', 'cursor',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const nodeId = parseOptionalString(raw.nodeId, 'nodeId', 128);
      const findingId = parseOptionalString(raw.findingId, 'findingId', 128);
      const starred = parseOptionalBoolean(raw.starred, 'starred');
      const type = parseOptionalEnum(raw.type, 'type', [
        'snapshot', 'document', 'log', 'structured',
      ] as const);
      const linked = parseOptionalBoolean(raw.linked, 'linked');
      assertDateRange(raw);
      const limit = parseLimit(raw.limit);
      const scope =
        `evidence|query=${text ?? ''}|task=${taskId ?? ''}|node=${nodeId ?? ''}` +
        `|finding=${findingId ?? ''}|starred=${String(starred)}|type=${type ?? ''}` +
        `|linked=${String(linked)}|from=${raw.from ?? ''}|to=${raw.to ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listEvidence({
          ...(text === undefined ? {} : { query: text }),
          ...(taskId === undefined ? {} : { taskId }),
          ...(nodeId === undefined ? {} : { nodeId }),
          ...(findingId === undefined ? {} : { findingId }),
          ...(starred === undefined ? {} : { starred }),
          ...(type === undefined ? {} : { type }),
          ...(linked === undefined ? {} : { linked }),
          ...(raw.from === undefined ? {} : { from: raw.from }),
          ...(raw.to === undefined ? {} : { to: raw.to }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(
          scope,
          offset,
          limit,
          snapshot.data.items.length,
          snapshot.data.total,
        ),
      });
    });

    this.app.get('/api/evidence/export', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'taskId', 'nodeId', 'findingId', 'starred', 'type', 'linked', 'from', 'to',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const nodeId = parseOptionalString(raw.nodeId, 'nodeId', 128);
      const findingId = parseOptionalString(raw.findingId, 'findingId', 128);
      const starred = parseOptionalBoolean(raw.starred, 'starred');
      const type = parseOptionalEnum(raw.type, 'type', [
        'snapshot', 'document', 'log', 'structured',
      ] as const);
      const linked = parseOptionalBoolean(raw.linked, 'linked');
      assertDateRange(raw);
      const items = this.host.screwWebResults.exportEvidence({
        ...(text === undefined ? {} : { query: text }),
        ...(taskId === undefined ? {} : { taskId }),
        ...(nodeId === undefined ? {} : { nodeId }),
        ...(findingId === undefined ? {} : { findingId }),
        ...(starred === undefined ? {} : { starred }),
        ...(type === undefined ? {} : { type }),
        ...(linked === undefined ? {} : { linked }),
        ...(raw.from === undefined ? {} : { from: raw.from }),
        ...(raw.to === undefined ? {} : { to: raw.to }),
      });
      this.sendDownload(reply, {
        name: 'evidence-export.json',
        mediaType: 'application/json; charset=utf-8',
        bytes: Buffer.from(JSON.stringify(items), 'utf8'),
      });
    });

    this.app.get('/api/evidence/:evidenceId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const evidenceId = this.pathParam(request, 'evidenceId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getEvidence(evidenceId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.put('/api/evidence/:evidenceId/bookmark', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const evidenceId = this.pathParam(request, 'evidenceId');
      const input = this.validateOpsBody<{ starred: boolean }>('Bookmark', request.body);
      const key = this.idempotencyKey(request);
      const evidence = this.host.screwWebResults.starEvidence(
        evidenceId,
        input,
        request.headers['if-match'],
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), evidence, 200);
    });

    this.app.get('/api/evidence/:evidenceId/preview', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const evidenceId = this.pathParam(request, 'evidenceId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.previewEvidence(evidenceId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/evidence/:evidenceId/file', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const evidenceId = this.pathParam(request, 'evidenceId');
      const file = this.host.screwWebResults.readEvidenceFile(evidenceId);
      this.sendDownload(reply, file);
    });

    this.app.get('/api/findings', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'taskId', 'evidenceId', 'severity', 'status', 'from', 'to', 'limit', 'cursor',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const evidenceId = parseOptionalString(raw.evidenceId, 'evidenceId', 128);
      const severity = parseOptionalEnum(raw.severity, 'severity', [
        'info', 'low', 'medium', 'high', 'critical',
      ] as const);
      const status = parseOptionalEnum(raw.status, 'status', [
        'candidate', 'verified', 'rejected',
      ] as const);
      assertDateRange(raw);
      const limit = parseLimit(raw.limit);
      const scope =
        `findings|query=${text ?? ''}|task=${taskId ?? ''}|evidence=${evidenceId ?? ''}` +
        `|severity=${severity ?? ''}|status=${status ?? ''}` +
        `|from=${raw.from ?? ''}|to=${raw.to ?? ''}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listFindings({
          ...(text === undefined ? {} : { query: text }),
          ...(taskId === undefined ? {} : { taskId }),
          ...(evidenceId === undefined ? {} : { evidenceId }),
          ...(severity === undefined ? {} : { severity }),
          ...(status === undefined ? {} : { status }),
          ...(raw.from === undefined ? {} : { from: raw.from }),
          ...(raw.to === undefined ? {} : { to: raw.to }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(
          scope,
          offset,
          limit,
          snapshot.data.items.length,
          snapshot.data.total,
        ),
        counts: snapshot.data.counts,
      });
    });

    this.app.get('/api/findings/export', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, [
        'query', 'taskId', 'evidenceId', 'severity', 'status', 'from', 'to',
      ]);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const evidenceId = parseOptionalString(raw.evidenceId, 'evidenceId', 128);
      const severity = parseOptionalEnum(raw.severity, 'severity', [
        'info', 'low', 'medium', 'high', 'critical',
      ] as const);
      const status = parseOptionalEnum(raw.status, 'status', [
        'candidate', 'verified', 'rejected',
      ] as const);
      assertDateRange(raw);
      const items = this.host.screwWebResults.exportFindings({
        ...(text === undefined ? {} : { query: text }),
        ...(taskId === undefined ? {} : { taskId }),
        ...(evidenceId === undefined ? {} : { evidenceId }),
        ...(severity === undefined ? {} : { severity }),
        ...(status === undefined ? {} : { status }),
        ...(raw.from === undefined ? {} : { from: raw.from }),
        ...(raw.to === undefined ? {} : { to: raw.to }),
      });
      this.sendDownload(reply, {
        name: 'findings-export.json',
        mediaType: 'application/json; charset=utf-8',
        bytes: Buffer.from(JSON.stringify(items), 'utf8'),
      });
    });

    this.app.get('/api/findings/:findingId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const findingId = this.pathParam(request, 'findingId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getFinding(findingId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.post('/api/findings/:findingId/reviews', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const findingId = this.pathParam(request, 'findingId');
      const input = this.validateResultsBody<{
        status: 'verified' | 'rejected';
        note: string;
        evidenceIds: string[];
      }>('Verdict', request.body);
      const key = this.idempotencyKey(request);
      const finding = this.host.screwWebResults.reviewFinding(
        findingId,
        input,
        request.headers['if-match'],
        key,
      );
      this.sendJson(reply, this.currentSnapshotMeta(), finding, 200);
    });

    this.app.get('/api/reports', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['query', 'taskId', 'stale', 'limit', 'cursor']);
      const text = parseOptionalString(raw.query, 'query', 120);
      const taskId = parseOptionalString(raw.taskId, 'taskId', 128);
      const stale = parseOptionalBoolean(raw.stale, 'stale');
      const limit = parseLimit(raw.limit);
      const scope =
        `reports|query=${text ?? ''}|task=${taskId ?? ''}|stale=${String(stale)}|limit=${limit}`;
      const offset = decodeOffsetCursor(raw.cursor, scope);
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.listReports({
          ...(text === undefined ? {} : { query: text }),
          ...(taskId === undefined ? {} : { taskId }),
          ...(stale === undefined ? {} : { stale }),
          limit,
          offset,
        }),
      );
      this.sendJson(reply, snapshot, {
        items: snapshot.data.items,
        total: snapshot.data.total,
        nextCursor: nextOffsetCursor(
          scope,
          offset,
          limit,
          snapshot.data.items.length,
          snapshot.data.total,
        ),
      });
    });

    this.app.post('/api/tasks/:taskId/reports', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const taskId = this.pathParam(request, 'taskId');
      const key = this.idempotencyKey(request);
      const job = this.host.screwWebResults.generateReport(taskId, key);
      this.sendJson(reply, this.currentSnapshotMeta(), job, 202);
    });

    this.app.get('/api/report-jobs/:jobId', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const jobId = this.pathParam(request, 'jobId');
      const snapshot = this.snapshot(() => this.host.screwWebResults.getReportJob(jobId));
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/reports/:reportId/versions/:version', async (request, reply) => {
      assertAllowedQuery(request.query, []);
      const reportId = this.pathParam(request, 'reportId');
      const version = requirePositiveInt(this.pathParam(request, 'version'), 'version');
      const snapshot = this.snapshot(() =>
        this.host.screwWebResults.getReport(reportId, version),
      );
      this.sendJson(reply, snapshot, snapshot.data);
    });

    this.app.get('/api/reports/:reportId/versions/:version/file', async (request, reply) => {
      const raw = assertAllowedQuery(request.query, ['format']);
      const format = parseOptionalEnum(raw.format, 'format', ['json', 'md'] as const);
      if (format === undefined) throw badRequest('format 必填', 'format');
      const reportId = this.pathParam(request, 'reportId');
      const version = requirePositiveInt(this.pathParam(request, 'version'), 'version');
      const file = this.host.screwWebResults.readReportFile(reportId, version, format);
      this.sendDownload(reply, file);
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
    'screwChatSessions',
    'screwEvents',
    'screwWorkspace',
    'screwSettings',
    'screwNotifications',
    'screwWebBatchB',
    'screwWebM3',
    'screwWebM4',
    'screwWebResults',
  ],
  async apply(ctx: Context, config: WebApiConfig = {}): Promise<void> {
    const service = new WebApiService(ctx, config);
    ctx.effect(() => () => service.close());
    await service.start();
  },
};
