import type { JsonValue } from '@screwllum/core';

export interface WebErrorField {
  field: string;
  reason: string;
}

/** Transport-neutral command error mapped to Problem by the Web API plugin. */
export class WebApplicationError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly options: {
      fields?: WebErrorField[];
      retryable?: boolean;
      extras?: Record<string, unknown>;
      currentApproval?: JsonValue;
    } = {},
  ) {
    super(message);
    this.name = 'WebApplicationError';
  }
}

export function webValidationFailed(
  fields: WebErrorField[],
  message = '请求字段校验失败',
): WebApplicationError {
  return new WebApplicationError(422, 'VALIDATION_FAILED', message, { fields });
}

export function webReferenceInvalid(field: string, reason: string): WebApplicationError {
  return new WebApplicationError(422, 'REFERENCE_INVALID', reason, {
    fields: [{ field, reason }],
  });
}

export function webNotFound(message: string): WebApplicationError {
  return new WebApplicationError(404, 'NOT_FOUND', message);
}

export function webStaleOptions(message: string, field?: string): WebApplicationError {
  return new WebApplicationError(409, 'STALE_OPTIONS', message, {
    ...(field === undefined ? {} : { fields: [{ field, reason: message }] }),
  });
}

export function webIdempotencyConflict(): WebApplicationError {
  return new WebApplicationError(
    409,
    'IDEMPOTENCY_CONFLICT',
    'The idempotency key was already used with different request content',
  );
}
