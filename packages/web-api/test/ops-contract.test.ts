import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  WEB_MVP_CONTRACT_VERSION,
  WEB_RESULTS_CONTRACT_VERSION,
  WEB_OPS_CONTRACT_RELATIVE_PATH,
  WEB_OPS_CONTRACT_VERSION,
  findOpenApiContractPath,
  loadContract,
  type JsonRecord,
  type OpenApiDocument,
} from '../src/index.js';

const apiDir = dirname(findOpenApiContractPath());
const resultsPath = join(apiDir, 'openapi.results.yaml');
const opsPath = join(apiDir, 'openapi.ops.yaml');
const fullPath = join(apiDir, 'full', 'openapi.yaml');

const addedOperations = [
  ['put', '/tasks/{taskId}/config', 'TSK-10', 'updateTaskConfig'],
  ['put', '/evidence/{evidenceId}/bookmark', 'EVD-05', 'starEvidence'],
  ['get', '/evidence/export', 'EVD-06', 'exportEvidence'],
  ['get', '/findings/export', 'FND-04', 'exportFindings'],
  ['get', '/approvals/export', 'APR-04', 'exportApprovals'],
] as const;
const fullChangedSchemas = ['Task', 'ConfigOverrides'];
const changedSchemas = [...fullChangedSchemas, 'NewTask'];
const fullNewSchemas = ['TaskConfigChange', 'ModelOverrides', 'Bookmark'];
const newSchemas = [...fullNewSchemas, 'BudgetOnlyConfigOverrides'];

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize);
  if (isRecord(value)) {
    const out: JsonRecord = {};
    for (const [key, item] of Object.entries(value)) out[key] = normalize(item);
    return out;
  }
  if (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+08:00$/.test(value)
  ) {
    const iso = new Date(value).toISOString();
    return iso.endsWith('.000Z') ? iso.slice(0, -5) + 'Z' : iso;
  }
  return value;
}

function deref(document: OpenApiDocument, value: unknown): unknown {
  if (!isRecord(value) || typeof value.$ref !== 'string' || !value.$ref.startsWith('#/')) {
    return value;
  }
  return value.$ref
    .slice(2)
    .split('/')
    .reduce<unknown>((current, part) => (isRecord(current) ? current[part] : undefined), document);
}

function allRefs(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) allRefs(item, found);
  } else if (isRecord(value)) {
    if (typeof value.$ref === 'string') found.push(value.$ref);
    for (const item of Object.values(value)) allRefs(item, found);
  }
  return found;
}

function validateExamples(
  document: OpenApiDocument,
  validator: ReturnType<typeof loadContract>['validator'],
): { checked: number; failures: string[] } {
  let checked = 0;
  const failures: string[] = [];
  const checkContent = (label: string, content: unknown): void => {
    if (!isRecord(content)) return;
    const json = content['application/json'];
    if (!isRecord(json) || !isRecord(json.schema)) return;
    const ref = json.schema.$ref;
    if (typeof ref !== 'string' || !ref.startsWith('#/components/schemas/')) return;
    const name = ref.slice('#/components/schemas/'.length);
    const check = (where: string, value: unknown): void => {
      checked += 1;
      const result = validator.validateSchema(name, value);
      if (!result.valid) {
        failures.push(
          `${label} ${where} -> ${name}: ${result.errors
            .slice(0, 3)
            .map((error) => `${error.path} ${error.keyword} ${error.message}`)
            .join('; ')}`,
        );
      }
    };
    if (json.example !== undefined) check('example', json.example);
    if (isRecord(json.examples)) {
      for (const [name, entry] of Object.entries(json.examples)) {
        if (isRecord(entry) && entry.value !== undefined) check(`examples.${name}`, entry.value);
      }
    }
  };
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const operation = item[method];
      if (!isRecord(operation)) continue;
      const label = `${method.toUpperCase()} ${path}`;
      const body = deref(document, operation.requestBody);
      if (isRecord(body)) checkContent(`${label} requestBody`, body.content);
      if (isRecord(operation.responses)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          const resolved = deref(document, response);
          if (isRecord(resolved)) checkContent(`${label} ${status}`, resolved.content);
        }
      }
    }
  }
  return { checked, failures };
}

test('0.5.0-ops.1 adds exactly the 5 operation/export endpoints over 0.4', () => {
  assert.equal(WEB_OPS_CONTRACT_VERSION, '0.5.0-ops.1');
  assert.ok(WEB_OPS_CONTRACT_RELATIVE_PATH.endsWith('openapi.ops.yaml'));
  const base = loadContract();
  const results = loadContract(resultsPath);
  const ops = loadContract(opsPath);
  assert.equal(base.document.info.version, WEB_MVP_CONTRACT_VERSION);
  assert.equal(results.document.info.version, WEB_RESULTS_CONTRACT_VERSION);
  assert.equal(ops.document.info.version, WEB_OPS_CONTRACT_VERSION);
  assert.equal(results.validator.operations().length, 45);
  assert.equal(ops.validator.operations().length, 50);

  const operations = new Map(ops.validator.operations().map((operation) => [operation.operationId, operation]));
  for (const [method, path, interfaceId, operationId] of addedOperations) {
    const operation = operations.get(operationId);
    assert.ok(operation, `missing ${operationId}`);
    assert.equal(operation.method, method.toUpperCase());
    assert.equal(operation.path, path);
    const raw = ops.document.paths[path]?.[method] as JsonRecord | undefined;
    assert.equal(raw?.['x-interface-id'], interfaceId);
    assert.equal(raw?.['x-status'], 'proposed');
  }
  assert.equal(new Set(ops.validator.operations().map((operation) => operation.operationId)).size, 50);
  assert.equal(Object.keys(ops.document.paths).length, Object.keys(results.document.paths).length + 5);

  for (const [path, item] of Object.entries(results.document.paths)) {
    assert.deepEqual(ops.document.paths[path], item, `0.4 path changed: ${path}`);
  }
  for (const [name, schema] of Object.entries(results.document.components?.schemas ?? {})) {
    if (changedSchemas.includes(name)) continue;
    assert.deepEqual(ops.document.components?.schemas?.[name], schema, `0.4 schema changed: ${name}`);
  }
  for (const name of newSchemas) assert.ok(ops.document.components?.schemas?.[name], `missing ${name}`);
});

test('0.5.0-ops.1 copies the five full-document operations without dropping parameters', () => {
  const ops = loadContract(opsPath).document;
  const full = loadContract(fullPath).document;
  const ids = new Set<string>(addedOperations.map(([, , interfaceId]) => interfaceId));
  for (const [path, item] of Object.entries(full.paths)) {
    for (const [method, operation] of Object.entries(item)) {
      if (!isRecord(operation) || !ids.has(String(operation['x-interface-id']))) continue;
      const actual = structuredClone(ops.paths[path]?.[method]) as JsonRecord;
      const expected = structuredClone(operation) as JsonRecord;
      // The full TSK-10 example predates the required 0.4 sessionPolicy field.
      // Keep the added field out of the copied-operation comparison.
      if (actual['x-interface-id'] === 'TSK-10') {
        const a = (((actual.responses as JsonRecord)['200'] as JsonRecord).content as JsonRecord)['application/json'] as JsonRecord;
        ((a.example as JsonRecord)).sessionPolicy = undefined;
        delete (a.example as JsonRecord).sessionPolicy;
      }
      assert.deepEqual(
        normalize(actual),
        normalize(expected),
        `operation differs from full: ${String(operation['x-interface-id'])}`,
      );
    }
  }
  for (const name of [...fullNewSchemas, ...fullChangedSchemas]) {
    assert.deepEqual(
      normalize(ops.components?.schemas?.[name]),
      normalize(full.components?.schemas?.[name]),
      `schema differs from full: ${name}`,
    );
  }
  assert.deepEqual(
    ops.components?.schemas?.NewTask?.properties,
    { ...(loadContract(resultsPath).document.components?.schemas?.NewTask?.properties as JsonRecord), overrides: { $ref: '#/components/schemas/BudgetOnlyConfigOverrides' } },
  );
});

test('0.5.0-ops.1 enables configure action and full task config override shapes', () => {
  const ops = loadContract(opsPath).document;
  const task = ops.components?.schemas?.Task as JsonRecord;
  const actions = (task.properties as JsonRecord).actions as JsonRecord;
  assert.deepEqual((actions.items as JsonRecord).enum, ['start', 'pause', 'resume', 'end', 'configure']);
  const flag = ops['x-mvp'] as unknown as Record<string, unknown>;
  assert.equal(flag.modelOverrides, true);
  assert.equal(flag.modelParameterOverrides, true);

  const validator = loadContract(opsPath).validator;
  const sample = {
    mode: 'custom',
    defaultsVersion: 1,
    overrides: {
      models: { worker: 'local.a' },
      budget: { workers: 4 },
      parameters: {
        pi: { temperature: 0.3, maxTokens: 4096 },
        planner: { temperature: 0.3, maxTokens: 4096 },
        worker: { temperature: 0.3, maxTokens: 4096 },
      },
    },
  };
  assert.equal(validator.validateSchema('TaskConfigChange', sample).valid, true);
  assert.equal(
    validator.validateSchema('TaskConfigChange', { mode: 'inherit', defaultsVersion: 1, overrides: {} }).valid,
    false,
  );
  assert.equal(validator.validateSchema('Bookmark', { starred: true }).valid, true);
  assert.equal(validator.validateSchema('Bookmark', { starred: true, extra: 1 }).valid, false);
});

test('0.5.0-ops.1 has resolvable refs and every JSON example validates', () => {
  const { document, validator } = loadContract(opsPath);
  const unresolved = [...new Set(allRefs(document))].filter((ref) => {
    if (!ref.startsWith('#/')) return false;
    let current: unknown = document;
    for (const part of ref.slice(2).split('/')) {
      current = isRecord(current) ? current[part] : undefined;
    }
    return current === undefined;
  });
  assert.deepEqual(unresolved, []);
  const { checked, failures } = validateExamples(document, validator);
  assert.ok(checked >= 250, `expected broad example coverage, checked ${checked}`);
  assert.deepEqual(failures, []);
});
