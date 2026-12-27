import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  WEB_COMPLETE_CONTRACT_RELATIVE_PATH,
  WEB_COMPLETE_CONTRACT_VERSION,
  WEB_OPS_CONTRACT_VERSION,
  findOpenApiContractPath,
  loadContract,
  type JsonRecord,
  type OpenApiDocument,
} from '../src/index.js';

const apiDir = dirname(findOpenApiContractPath());
const opsPath = join(apiDir, 'openapi.ops.yaml');
const completePath = join(apiDir, 'openapi.complete.yaml');
const fullPath = join(apiDir, 'full', 'openapi.yaml');
const methods = ['get', 'post', 'put', 'patch', 'delete'];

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
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+08:00$/.test(value)) {
    const iso = new Date(value).toISOString();
    return iso.endsWith('.000Z') ? iso.slice(0, -5) + 'Z' : iso;
  }
  return value;
}

function operationsOf(document: OpenApiDocument): Map<string, { method: string; path: string; op: JsonRecord }> {
  const result = new Map<string, { method: string; path: string; op: JsonRecord }>();
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of methods) {
      const op = item[method];
      if (isRecord(op) && typeof op['x-interface-id'] === 'string') {
        result.set(op['x-interface-id'], { method, path, op });
      }
    }
  }
  return result;
}

function deref(document: OpenApiDocument, value: unknown): unknown {
  if (!isRecord(value) || typeof value.$ref !== 'string' || !value.$ref.startsWith('#/')) return value;
  let current: unknown = document;
  for (const part of value.$ref.slice(2).split('/')) current = isRecord(current) ? current[part] : undefined;
  return current;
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
    for (const method of methods) {
      const operation = item[method];
      if (!isRecord(operation)) continue;
      const label = `${method.toUpperCase()} ${path}`;
      if (isRecord(operation.requestBody)) {
        const content = operation.requestBody.content;
        checkContent(`${label} requestBody`, content);
      }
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

test('0.6.0-complete.1 contains all 87 full-document operations without changing 0.5', () => {
  assert.equal(WEB_COMPLETE_CONTRACT_VERSION, '0.6.0-complete.1');
  assert.ok(WEB_COMPLETE_CONTRACT_RELATIVE_PATH.endsWith('openapi.complete.yaml'));
  const ops = loadContract(opsPath);
  const complete = loadContract(completePath);
  const full = loadContract(fullPath);
  assert.equal(ops.document.info.version, WEB_OPS_CONTRACT_VERSION);
  assert.equal(complete.document.info.version, WEB_COMPLETE_CONTRACT_VERSION);
  assert.equal(complete.validator.operations().length, 87);
  assert.equal(full.validator.operations().length, 87);

  const oldOps = operationsOf(ops.document);
  const newOps = operationsOf(complete.document);
  const fullOps = operationsOf(full.document);
  assert.deepEqual([...newOps.keys()].sort(), [...fullOps.keys()].sort());
  for (const [id, old] of oldOps) {
    const now = newOps.get(id);
    assert.ok(now, `missing ${id}`);
    assert.deepEqual(now.op, old.op, `0.5 operation changed: ${id}`);
  }
  for (const [name, schema] of Object.entries(ops.document.components?.schemas ?? {})) {
    assert.deepEqual(complete.document.components?.schemas?.[name], schema, `0.5 schema changed: ${name}`);
  }
});

test('0.6.0-complete.1 new operations and added schemas match the full contract', () => {
  const complete = loadContract(completePath);
  const full = loadContract(fullPath);
  const oldOps = operationsOf(loadContract(opsPath).document);
  const newOps = operationsOf(complete.document);
  const fullOps = operationsOf(full.document);
  let count = 0;
  for (const [id, entry] of newOps) {
    if (oldOps.has(id)) continue;
    count += 1;
    const expected = fullOps.get(id);
    assert.ok(expected, `not in full: ${id}`);
    const actualOp = normalize(entry.op) as JsonRecord;
    const expectedOp = normalize(expected.op) as JsonRecord;
    if (id === 'SES-04') {
      const actualExample = ((actualOp.responses as JsonRecord)['200'] as JsonRecord).content as JsonRecord;
      const line = (actualExample['application/json'] as JsonRecord).example as JsonRecord;
      delete line.approvalMode;
      delete line.loopMode;
      delete line.maxLoopIterations;
      delete line.budgetEnvelope;
    }
    assert.deepEqual(actualOp, expectedOp, `differs from full: ${id}`);
  }
  assert.equal(count, 37);

  for (const [name, schema] of Object.entries(complete.document.components?.schemas ?? {})) {
    if (opsSchemaExists(name)) continue;
    assert.deepEqual(normalize(schema), normalize(full.document.components?.schemas?.[name]), `schema differs from full: ${name}`);
  }
});

function opsSchemaExists(name: string): boolean {
  return Object.hasOwn(loadContract(opsPath).document.components?.schemas ?? {}, name);
}

test('0.6.0-complete.1 has resolvable refs and every JSON example validates', () => {
  const { document, validator } = loadContract(completePath);
  const unresolved = [...new Set(allRefs(document))].filter((ref) => {
    if (!ref.startsWith('#/')) return false;
    let current: unknown = document;
    for (const part of ref.slice(2).split('/')) current = isRecord(current) ? current[part] : undefined;
    return current === undefined;
  });
  assert.deepEqual(unresolved, []);
  const { checked, failures } = validateExamples(document, validator);
  assert.ok(checked >= 450, `expected broad example coverage, checked ${checked}`);
  assert.deepEqual(failures, []);
});
