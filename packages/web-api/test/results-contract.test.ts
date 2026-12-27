import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import {
  WEB_MVP_CONTRACT_VERSION,
  WEB_RESULTS_CONTRACT_RELATIVE_PATH,
  WEB_RESULTS_CONTRACT_VERSION,
  findOpenApiContractPath,
  loadContract,
  type JsonRecord,
  type OpenApiDocument,
} from '../src/index.js';

const resultsContractPath = join(dirname(findOpenApiContractPath()), 'openapi.results.yaml');
const addedOperations = [
  ['get', '/tasks/{taskId}/intents', 'EXE-03', 'listIntents'],
  ['get', '/tasks/{taskId}/facts', 'EXE-05', 'listFacts'],
  ['get', '/tasks/{taskId}/activity', 'EXE-07', 'listActivity'],
  ['get', '/evidence', 'EVD-01', 'listEvidence'],
  ['get', '/evidence/{evidenceId}', 'EVD-02', 'getEvidence'],
  ['get', '/evidence/{evidenceId}/preview', 'EVD-03', 'previewEvidence'],
  ['get', '/evidence/{evidenceId}/file', 'EVD-04', 'downloadEvidence'],
  ['get', '/findings', 'FND-01', 'listFindings'],
  ['get', '/findings/{findingId}', 'FND-02', 'getFinding'],
  ['post', '/findings/{findingId}/reviews', 'FND-03', 'reviewFinding'],
  ['get', '/reports', 'RPT-01', 'listReports'],
  ['post', '/tasks/{taskId}/reports', 'RPT-02', 'generateReport'],
  ['get', '/report-jobs/{jobId}', 'RPT-03', 'getReportJob'],
  ['get', '/reports/{reportId}/versions/{version}', 'RPT-04', 'getReport'],
  ['get', '/reports/{reportId}/versions/{version}/file', 'RPT-05', 'downloadReport'],
] as const;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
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

test('0.4.0-results.1 adds 15 result operations without changing the frozen 0.3.0 contract', () => {
  assert.equal(WEB_RESULTS_CONTRACT_VERSION, '0.4.0-results.1');
  assert.ok(WEB_RESULTS_CONTRACT_RELATIVE_PATH.endsWith('openapi.results.yaml'));
  const base = loadContract();
  const results = loadContract(resultsContractPath);
  assert.equal(base.document.info.version, WEB_MVP_CONTRACT_VERSION);
  assert.equal(results.document.info.version, WEB_RESULTS_CONTRACT_VERSION);
  assert.equal(results.validator.operations().length, 45);

  const operations = new Map(
    results.validator.operations().map((operation) => [operation.operationId, operation]),
  );
  for (const [method, path, interfaceId, operationId] of addedOperations) {
    const operation = operations.get(operationId);
    assert.ok(operation, `missing ${operationId}`);
    assert.equal(operation.method, method.toUpperCase());
    assert.equal(operation.path, path);
    const raw = results.document.paths[path]?.[method] as JsonRecord | undefined;
    assert.equal(raw?.['x-interface-id'], interfaceId);
  }

  assert.equal(new Set(results.validator.operations().map((operation) => operation.operationId)).size, 45);
  assert.equal(Object.keys(results.document.paths).length, Object.keys(base.document.paths).length + 15);
  for (const [path, item] of Object.entries(base.document.paths)) {
    assert.deepEqual(results.document.paths[path], item, `0.3.0 path changed: ${path}`);
  }
  for (const [name, schema] of Object.entries(base.document.components?.schemas ?? {})) {
    assert.deepEqual(
      results.document.components?.schemas?.[name],
      schema,
      `0.3.0 schema changed: ${name}`,
    );
  }
});

test('0.4.0-results.1 has resolvable refs and every JSON example validates', () => {
  const { document, validator } = loadContract(resultsContractPath);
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
  assert.ok(checked >= 200, `expected broad example coverage, checked ${checked}`);
  assert.deepEqual(failures, []);
});
