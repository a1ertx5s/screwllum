import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import addFormatsModule, { type FormatsPlugin } from 'ajv-formats';
import YAML from 'yaml';

// ajv and ajv-formats ship CommonJS with a default export in their types.
// Under NodeNext a default import refers to the CJS module namespace, so pick
// the actual .default constructor/plugin at runtime while keeping types.
const Ajv2020 = (
  (Ajv2020Module as unknown as { default?: typeof import('ajv/dist/2020.js').Ajv2020 }).default ??
  Ajv2020Module
) as unknown as typeof import('ajv/dist/2020.js').Ajv2020;
const addFormats = (
  (addFormatsModule as unknown as { default?: FormatsPlugin }).default ?? addFormatsModule
) as unknown as FormatsPlugin;

/** The first Web contract frozen for the MVP backend. */
export const WEB_MVP_CONTRACT_VERSION = '0.3.0-mvp.1';
export const WEB_MVP_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.yaml';

/** Draft increment for the result-readability milestone (not frozen yet). */
export const WEB_RESULTS_CONTRACT_VERSION = '0.4.0-results.1';
export const WEB_RESULTS_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.results.yaml';

/** Draft increment for the operation/export closure (TSK-10, EVD-05/06, FND-04, APR-04). */
export const WEB_OPS_CONTRACT_VERSION = '0.5.0-ops.1';
export const WEB_OPS_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.ops.yaml';

/** Cumulative draft completing the remaining session, authorization, knowledge and settings operations. */
export const WEB_COMPLETE_CONTRACT_VERSION = '0.6.0-complete.1';
export const WEB_COMPLETE_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.complete.yaml';

/** Additive setting: global auto-approval switch (Web and CLI). */
export const WEB_APPROVAL_CONTRACT_VERSION = '0.7.0-approval.1';
export const WEB_APPROVAL_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.approval.yaml';

/** Additive setting: first-run model configuration onboarding. */
export const WEB_ONBOARDING_CONTRACT_VERSION = '0.8.0-onboarding.1';
export const WEB_ONBOARDING_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.onboarding.yaml';

/** Additive setting: provider API key storage and model discovery. */
export const WEB_MODEL_SETUP_CONTRACT_VERSION = '0.9.0-model-setup.1';
export const WEB_MODEL_SETUP_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.model-setup.yaml';

/** Additive session setting: automatic Operator continuation. */
export const WEB_AUTO_CONTINUE_CONTRACT_VERSION = '0.10.0-auto-continue.1';
export const WEB_AUTO_CONTINUE_CONTRACT_RELATIVE_PATH = 'docs/plans/frontend/api/openapi.auto-continue.yaml';

export type JsonRecord = Record<string, unknown>;

export interface OpenApiInfo {
  title: string;
  version: string;
  description?: string;
}

export interface OpenApiMvpMetadata {
  operator: string;
  timeZone: string;
  calendarTimeZone: string;
  idempotencyRetentionHours: number;
  taskRequestRetentionHours: number;
  eventRetentionHours: number;
  heartbeatSeconds: number;
  modelOverrides: boolean;
  modelParameterOverrides: boolean;
  sessionDefaults: {
    approvalMode: string;
    loopMode: string;
    maxLoopIterations: number;
    budgetEnvelope: {
      maxTotalTurns: number;
      maxTotalToolCalls: number;
      maxTopups: number;
    };
  };
  taskBudgetDefaults: { workers: number; turns: number; calls: number };
}

export interface OpenApiDocument {
  openapi: string;
  info: OpenApiInfo;
  servers?: Array<{ url: string }>;
  paths: Record<string, Record<string, unknown>>;
  components?: {
    schemas?: Record<string, JsonRecord>;
    responses?: Record<string, unknown>;
  };
  'x-mvp'?: OpenApiMvpMetadata;
}

export interface ContractIssue {
  path: string;
  keyword: string;
  message: string;
}

export interface ContractValidationResult {
  valid: boolean;
  errors: ContractIssue[];
}

export interface ContractOperation {
  method: string;
  path: string;
  operationId: string;
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const ROOT_SCHEMA_ID = 'urn:screwllum:web-api:contract';

/**
 * Load the frozen OpenAPI document. A caller may give an explicit path; by
 * default we walk up from cwd so tests and the future server can locate the
 * checked-in contract without depending on a build output depth.
 */
export function findOpenApiContractPath(startDir: string = process.cwd()): string {
  let current = resolve(startDir);
  for (let depth = 0; depth < 12; depth += 1) {
    const candidate = join(current, WEB_MVP_CONTRACT_RELATIVE_PATH);
    if (existsSync(candidate)) return candidate;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  throw new Error(
    `Frozen Web API contract not found (${WEB_MVP_CONTRACT_RELATIVE_PATH}) above ${resolve(startDir)}`,
  );
}

export function readOpenApiDocument(contractPath?: string): { path: string; document: OpenApiDocument } {
  const path = resolve(contractPath ?? findOpenApiContractPath());
  const parsed: unknown = YAML.parse(readFileSync(path, 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Web API contract is not a YAML object: ${path}`);
  }
  const document = parsed as OpenApiDocument;
  if (typeof document.openapi !== 'string' || typeof document.info?.version !== 'string') {
    throw new Error(`Web API contract is missing openapi/info.version: ${path}`);
  }
  if (document.paths === null || typeof document.paths !== 'object') {
    throw new Error(`Web API contract is missing paths: ${path}`);
  }
  return { path, document };
}

function rewriteSchemaRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(rewriteSchemaRefs);
  if (value === null || typeof value !== 'object') return value;
  const record = value as JsonRecord;
  const result: JsonRecord = {};
  for (const [key, child] of Object.entries(record)) {
    if (key === '$ref' && typeof child === 'string' && child.startsWith('#/components/schemas/')) {
      result[key] = `#/$defs/${child.slice('#/components/schemas/'.length)}`;
    } else {
      result[key] = rewriteSchemaRefs(child);
    }
  }
  return result;
}

function toIssue(error: ErrorObject): ContractIssue {
  return {
    path: error.instancePath || '/',
    keyword: error.keyword,
    message: error.message ?? 'schema validation failed',
  };
}

/**
 * Compile the component schemas of a frozen OpenAPI document for request /
 * response / event-envelope validation. This is intentionally a contract
 * tool: it does not perform routing or generate DTOs.
 */
export class ContractValidator {
  private readonly ajv: InstanceType<typeof Ajv2020>;
  private readonly validators = new Map<string, ValidateFunction>();
  readonly document: OpenApiDocument;

  constructor(document: OpenApiDocument) {
    this.document = document;
    const schemas = document.components?.schemas ?? {};
    const defs: Record<string, unknown> = {};
    for (const [name, schema] of Object.entries(schemas)) {
      defs[name] = rewriteSchemaRefs(schema);
    }
    this.ajv = new Ajv2020({
      allErrors: true,
      strict: false,
      validateFormats: true,
    });
    addFormats(this.ajv);
    this.ajv.addSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: ROOT_SCHEMA_ID,
      $defs: defs,
    });
  }

  schemaNames(): string[] {
    return Object.keys(this.document.components?.schemas ?? {});
  }

  hasSchema(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.document.components?.schemas ?? {}, name);
  }

  private compile(name: string): ValidateFunction {
    if (!this.hasSchema(name)) throw new Error(`Unknown OpenAPI schema: ${name}`);
    const cached = this.validators.get(name);
    if (cached !== undefined) return cached;
    const validator = this.ajv.compile({
      $ref: `${ROOT_SCHEMA_ID}#/$defs/${name}`,
    });
    this.validators.set(name, validator);
    return validator;
  }

  validateSchema(name: string, value: unknown): ContractValidationResult {
    const validator = this.compile(name);
    const valid = validator(value) === true;
    return {
      valid,
      errors: valid
        ? []
        : (validator.errors ?? []).map(toIssue),
    };
  }

  /** All operations currently present in the frozen document. */
  operations(): ContractOperation[] {
    const operations: ContractOperation[] = [];
    for (const [path, pathItem] of Object.entries(this.document.paths)) {
      for (const method of HTTP_METHODS) {
        const operation = pathItem[method];
        if (operation === null || typeof operation !== 'object' || Array.isArray(operation)) continue;
        const record = operation as JsonRecord;
        const operationId =
          typeof record.operationId === 'string' ? record.operationId : `${method} ${path}`;
        operations.push({ method: method.toUpperCase(), path, operationId });
      }
    }
    return operations;
  }
}

export function loadContract(contractPath?: string): {
  path: string;
  document: OpenApiDocument;
  validator: ContractValidator;
} {
  const { path, document } = readOpenApiDocument(contractPath);
  return { path, document, validator: new ContractValidator(document) };
}
