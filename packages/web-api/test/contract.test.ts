import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ContractValidator,
  WEB_MVP_CONTRACT_VERSION,
  loadContract,
  readOpenApiDocument,
  type ContractValidationResult,
  type JsonRecord,
  type OpenApiDocument,
} from '../src/index.js';

type SchemaLike = { $ref?: string; [key: string]: unknown };

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function operationCount(document: OpenApiDocument): number {
  return new ContractValidator(document).operations().length;
}

function schemaRefName(schema: unknown): string | undefined {
  if (!isRecord(schema) || typeof schema.$ref !== 'string') return undefined;
  const prefix = '#/components/schemas/';
  return schema.$ref.startsWith(prefix) ? schema.$ref.slice(prefix.length) : undefined;
}

function resolveObject(document: OpenApiDocument, value: unknown): unknown {
  if (!isRecord(value) || typeof value.$ref !== 'string') return value;
  const ref = value.$ref;
  if (!ref.startsWith('#/')) return value;
  return ref
    .slice(2)
    .split('/')
    .reduce<unknown>((current, part) => (isRecord(current) ? current[part] : undefined), document);
}

function collectValidationExamples(
  document: OpenApiDocument,
  validator: ContractValidator,
): { checked: number; failures: string[] } {
  const failures: string[] = [];
  let checked = 0;

  const validateJSON = (
    label: string,
    schema: unknown,
    example: unknown,
  ): void => {
    const schemaName = schemaRefName(schema);
    if (schemaName === undefined) {
      failures.push(`${label}: JSON media schema is not a component $ref`);
      return;
    }
    const result: ContractValidationResult = validator.validateSchema(schemaName, example);
    checked += 1;
    if (!result.valid) {
      failures.push(
        `${label} -> ${schemaName}: ${result.errors
          .slice(0, 3)
          .map((error) => `${error.path} ${error.keyword} ${error.message}`)
          .join('; ')}`,
      );
    }
  };

  const validateContent = (label: string, content: unknown): void => {
    if (!isRecord(content)) return;
    const json = content['application/json'];
    if (isRecord(json)) {
      if (json.example !== undefined) {
        validateJSON(`${label} example`, json.schema, json.example);
      }
      if (isRecord(json.examples)) {
        for (const [name, entry] of Object.entries(json.examples)) {
          if (isRecord(entry) && entry.value !== undefined) {
            validateJSON(`${label} examples.${name}`, json.schema, entry.value);
          }
        }
      }
    }
    const sse = content['text/event-stream'];
    if (isRecord(sse) && isRecord(sse.examples)) {
      for (const [name, entry] of Object.entries(sse.examples)) {
        if (!isRecord(entry) || typeof entry.value !== 'string') continue;
        const dataLine = entry.value
          .split(/\r?\n/)
          .find((line) => line.startsWith('data:'));
        assert.ok(dataLine !== undefined, `${label} SSE example ${name} has no data line`);
        const frame: unknown = JSON.parse(dataLine.slice(5).trim());
        checked += 1;
        const result = validator.validateSchema('EventEnvelope', frame);
        if (!result.valid) {
          failures.push(
            `${label} SSE examples.${name} -> EventEnvelope: ${result.errors
              .slice(0, 3)
              .map((error) => `${error.path} ${error.keyword} ${error.message}`)
              .join('; ')}`,
          );
        }
        const status = entry['x-mvp-status'];
        assert.ok(status === 'MUST' || status === 'RESERVED', `${label} SSE example ${name} has no MVP status`);
      }
    }
  };

  for (const [path, pathItem] of Object.entries(document.paths)) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const operation = pathItem[method];
      if (!isRecord(operation)) continue;
      const label = `${method.toUpperCase()} ${path}`;
      if (isRecord(operation.requestBody)) {
        const body = resolveObject(document, operation.requestBody);
        if (isRecord(body)) validateContent(`${label} requestBody`, body.content);
      }
      if (isRecord(operation.responses)) {
        for (const [status, rawResponse] of Object.entries(operation.responses)) {
          const response = resolveObject(document, rawResponse);
          if (isRecord(response)) validateContent(`${label} response ${status}`, response.content);
        }
      }
    }
  }

  const componentResponses = document.components?.responses ?? {};
  for (const [name, rawResponse] of Object.entries(componentResponses)) {
    const response = resolveObject(document, rawResponse);
    if (isRecord(response)) validateContent(`components.responses.${name}`, response.content);
  }
  return { checked, failures };
}

test('frozen Web API contract exposes the v0.3.0-mvp.1 surface', () => {
  const { document, validator } = loadContract();
  assert.equal(document.info.version, WEB_MVP_CONTRACT_VERSION);
  assert.equal(document.info.version, '0.3.0-mvp.1');
  assert.equal(operationCount(document), 30);
  assert.equal(validator.operations().length, 30);
  assert.equal(document['x-mvp']?.operator, 'operator');
  assert.equal(document['x-mvp']?.timeZone, 'UTC');
  assert.equal(document['x-mvp']?.calendarTimeZone, 'Asia/Shanghai');
  assert.equal(document['x-mvp']?.idempotencyRetentionHours, 24);
  assert.equal(document['x-mvp']?.taskRequestRetentionHours, 168);
  assert.equal(document['x-mvp']?.eventRetentionHours, 24);
  assert.equal(document['x-mvp']?.heartbeatSeconds, 15);
  assert.equal(document['x-mvp']?.modelOverrides, false);
  assert.equal(document['x-mvp']?.modelParameterOverrides, false);
  assert.deepEqual(document['x-mvp']?.sessionDefaults, {
    approvalMode: 'human',
    loopMode: 'single',
    maxLoopIterations: 8,
    budgetEnvelope: { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 },
  });
  assert.deepEqual(document['x-mvp']?.taskBudgetDefaults, { workers: 3, turns: 15, calls: 70 });

  const methodsAndPaths = validator
    .operations()
    .map((operation) => `${operation.method} ${operation.path}`)
    .sort();
  for (const expected of [
    'GET /sessions',
    'POST /sessions',
    'POST /sessions/{sessionId}/messages',
    'POST /sessions/{sessionId}/attachments',
    'GET /tasks/create-options',
    'POST /tasks/{taskId}/start',
    'GET /tasks/{taskId}/execution',
    'POST /engagements',
    'POST /approvals/{approvalId}/decision',
    'GET /settings',
    'GET /notifications',
    'GET /dashboard',
    'GET /events',
  ]) {
    assert.ok(methodsAndPaths.includes(expected), `missing MVP operation: ${expected}`);
  }
  for (const deferred of [
    'PATCH /sessions/{sessionId}',
    'PUT /tasks/{taskId}/config',
    'GET /evidence',
    'GET /findings',
    'GET /reports',
    'GET /knowledge/documents',
    'PUT /settings/allocation',
    'POST /notifications/read',
  ]) {
    assert.ok(!methodsAndPaths.includes(deferred), `deferred operation must stay out of MVP: ${deferred}`);
  }
});

test('frozen contract defines 22 MUST and 8 RESERVED event schemas', () => {
  const { document, validator } = loadContract();
  const byStatus: Record<string, string[]> = { MUST: [], RESERVED: [] };
  for (const [name, schema] of Object.entries(document.components?.schemas ?? {})) {
    const status = schema['x-mvp-status'];
    if (status === 'MUST' || status === 'RESERVED') byStatus[status]?.push(name);
  }
  assert.equal(byStatus.MUST?.length, 22);
  assert.equal(byStatus.RESERVED?.length, 8);
  assert.ok(byStatus.MUST?.includes('LoopFinishedEvent'));
  assert.ok(byStatus.MUST?.includes('ApprovalDecidedEvent'));
  assert.ok(byStatus.MUST?.includes('StreamResetEvent'));
  assert.ok(byStatus.RESERVED?.includes('EvidenceCreatedEvent'));
  assert.ok(byStatus.RESERVED?.includes('NotificationCreatedEvent'));
  assert.ok(byStatus.RESERVED?.includes('SettingsUpdatedEvent'));

  // EventEnvelope is a discriminated oneOf; every example frame must match
  // exactly one branch, and a real wrong shape must be rejected.
  const eventNames = Object.keys(document.components?.schemas ?? {}).filter((name) =>
    name.endsWith('Event'),
  );
  assert.ok(eventNames.length >= 30);
  assert.equal(validator.hasSchema('EventEnvelope'), true);
  const invalid = validator.validateSchema('EventEnvelope', {
    eventId: 'evt-test',
    type: 'assistant.delta',
    occurredAt: '2026-12-26T06:32:18Z',
    sessionId: 'ses-test',
    taskId: null,
    turnId: 'turn-test',
    nodeId: null,
    payload: { messageId: 'msg-test', index: 0, text: '' },
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length > 0);
});

test('all frozen request/response/error/SSE examples validate against component schemas', () => {
  const { document, validator } = loadContract();
  const { checked, failures } = collectValidationExamples(document, validator);
  assert.ok(checked > 80, `expected broad example coverage, checked ${checked}`);
  assert.deepEqual(failures, []);
});

test('contract loader resolves explicit paths and produces isolated validators', () => {
  const loaded = readOpenApiDocument();
  assert.ok(loaded.path.endsWith('docs/plans/frontend/api/openapi.yaml'));
  const first = new ContractValidator(loaded.document);
  const second = new ContractValidator(loaded.document);
  assert.notEqual(first, second);
  const taskSchema: SchemaLike | undefined = loaded.document.components?.schemas?.Task;
  assert.ok(taskSchema !== undefined);
  assert.ok(first.schemaNames().includes('Task'));
  assert.equal(first.hasSchema('DoesNotExist'), false);
  assert.throws(() => first.validateSchema('DoesNotExist', {}), /Unknown OpenAPI schema/);
});
