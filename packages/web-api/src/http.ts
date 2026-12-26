import { createHash, randomUUID } from 'node:crypto';
import type { FastifyReply } from 'fastify';

export interface ProblemField {
  field: string;
  reason: string;
}

export interface ProblemBody {
  code: string;
  message: string;
  requestId: string;
  retryable: boolean;
  fields?: ProblemField[];
}

export class ApiProblem extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly fields?: ProblemField[],
    readonly extras: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiProblem';
  }
}

export function badRequest(message: string, field?: string): ApiProblem {
  return new ApiProblem(
    400,
    'BAD_REQUEST',
    message,
    false,
    field === undefined ? undefined : [{ field, reason: message }],
  );
}

export function newRequestId(): string {
  return `req_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

export function problemBody(problem: ApiProblem, requestId: string): ProblemBody {
  return {
    code: problem.code,
    message: problem.message,
    requestId,
    retryable: problem.retryable,
    ...(problem.fields === undefined ? {} : { fields: problem.fields }),
    ...problem.extras,
  };
}

export function sendProblem(reply: FastifyReply, requestId: string, problem: ApiProblem): void {
  reply
    .code(problem.statusCode)
    .header('X-Request-Id', requestId)
    .type('application/json; charset=utf-8')
    .send(problemBody(problem, requestId));
}

export function assertAllowedQuery(
  query: unknown,
  allowed: readonly string[],
): Record<string, string | undefined> {
  if (query === undefined || query === null) return {};
  if (typeof query !== 'object' || Array.isArray(query)) throw badRequest('Invalid query string');
  const result: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    if (!allowed.includes(key)) throw badRequest(`Unknown query parameter: ${key}`, key);
    if (Array.isArray(value)) throw badRequest(`Query parameter ${key} must be a single value`, key);
    if (value !== undefined && typeof value !== 'string') {
      throw badRequest(`Query parameter ${key} must be a string`, key);
    }
    result[key] = value as string | undefined;
  }
  return result;
}

export function parseOptionalString(
  value: string | undefined,
  field: string,
  maxLength: number,
): string | undefined {
  if (value === undefined) return undefined;
  if (value.length < 1 || value.length > maxLength) {
    throw badRequest(`${field} must be 1..${maxLength} characters`, field);
  }
  return value;
}

export function parseOptionalEnum<T extends string>(
  value: string | undefined,
  field: string,
  allowed: readonly T[],
): T | undefined {
  if (value === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(value)) {
    throw badRequest(`${field} must be one of: ${allowed.join(', ')}`, field);
  }
  return value as T;
}

export function parseOptionalBoolean(
  value: string | undefined,
  field: string,
): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw badRequest(`${field} must be true or false`, field);
}

export function parseLimit(value: string | undefined, defaultValue = 20): number {
  if (value === undefined) return defaultValue;
  if (!/^\d+$/.test(value)) throw badRequest('limit must be an integer between 1 and 100', 'limit');
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
    throw badRequest('limit must be an integer between 1 and 100', 'limit');
  }
  return parsed;
}

function scopeDigest(scope: string): string {
  return createHash('sha256').update(scope).digest('hex').slice(0, 16);
}

export function encodeOffsetCursor(scope: string, offset: number): string {
  const payload = JSON.stringify({ s: scopeDigest(scope), o: offset });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeOffsetCursor(
  cursor: string | undefined,
  scope: string,
): number {
  if (cursor === undefined) return 0;
  if (cursor.length < 1 || cursor.length > 512) throw badRequest('Invalid cursor', 'cursor');
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      s?: unknown;
      o?: unknown;
    };
    if (parsed.s !== scopeDigest(scope) || !Number.isSafeInteger(parsed.o) || (parsed.o as number) < 0) {
      throw new Error('cursor scope/offset mismatch');
    }
    return parsed.o as number;
  } catch {
    throw badRequest('Invalid or mismatched cursor', 'cursor');
  }
}

export function nextOffsetCursor(
  scope: string,
  offset: number,
  limit: number,
  count: number,
  total: number,
): string | null {
  return offset + count < total && count > 0 ? encodeOffsetCursor(scope, offset + limit) : null;
}
