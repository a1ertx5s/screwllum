import { isIP } from 'node:net';
import {
  normalizeBudgetAmounts,
  type BudgetAmounts,
} from './budget.js';
import { DomainValidationError, InvalidTransitionError } from './errors.js';

export const RISK_LEVELS = ['passive', 'active', 'intrusive'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const SCOPE_RULE_KINDS = ['domain', 'host', 'ip', 'cidr'] as const;
export type ScopeRuleKind = (typeof SCOPE_RULE_KINDS)[number];

export interface ScopeRule {
  kind: ScopeRuleKind;
  value: string;
}

export type ActionTargetKind = 'host' | 'ip';

export interface ActionTarget {
  kind: ActionTargetKind;
  value: string;
  port?: number;
}

export type EngagementStatus = 'active' | 'closed';

export interface EngagementInput {
  name: string;
  authorizationRef: string;
  allow: ScopeRule[];
  deny?: ScopeRule[];
  ports?: number[] | null;
  allowedRisks: RiskLevel[];
  autoApproveRisks?: RiskLevel[];
  allowedCapabilities?: string[];
  notBefore?: string | null;
  notAfter?: string | null;
  budget?: BudgetAmounts;
}

export interface NormalizedEngagementInput {
  name: string;
  authorizationRef: string;
  allow: ScopeRule[];
  deny: ScopeRule[];
  ports: number[] | null;
  allowedRisks: RiskLevel[];
  autoApproveRisks: RiskLevel[];
  allowedCapabilities: string[];
  notBefore: string | null;
  notAfter: string | null;
  budget: BudgetAmounts;
}

export interface EngagementRecord extends NormalizedEngagementInput {
  id: string;
  status: EngagementStatus;
  scopeVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface ScopeUpdateInput {
  allow: ScopeRule[];
  deny?: ScopeRule[];
  ports?: number[] | null;
}

export interface NormalizedScopeUpdate {
  allow: ScopeRule[];
  deny: ScopeRule[];
  ports: number[] | null;
}

export function normalizeHostname(value: string): string {
  if (typeof value !== 'string') {
    throw new DomainValidationError('Hostname must be a string');
  }
  let host = value.trim().toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host.length === 0 || host.length > 253) {
    throw new DomainValidationError(`Invalid hostname "${value}"`);
  }
  if (isIP(host) !== 0) {
    throw new DomainValidationError(`Hostname must not be an IP literal: "${value}"`);
  }
  if (!/^[a-z0-9.-]+$/.test(host)) {
    throw new DomainValidationError(`Invalid hostname "${value}"`);
  }
  for (const label of host.split('.')) {
    if (label.length === 0 || label.length > 63) {
      throw new DomainValidationError(`Invalid hostname label in "${value}"`);
    }
    if (label.startsWith('-') || label.endsWith('-')) {
      throw new DomainValidationError(`Invalid hostname label in "${value}"`);
    }
  }
  return host;
}

export function canonicalizeIp(value: string): string {
  if (typeof value !== 'string') {
    throw new DomainValidationError('IP address must be a string');
  }
  const text = value.trim().toLowerCase();
  const family = isIP(text);
  if (family === 0 || text.includes('%')) {
    throw new DomainValidationError(`Invalid IP address "${value}"`);
  }
  if (family === 4) {
    return text
      .split('.')
      .map((part) => String(Number(part)))
      .join('.');
  }
  return text;
}

function normalizeCidr(value: string): string {
  const text = value.trim().toLowerCase();
  const slash = text.indexOf('/');
  if (slash <= 0 || slash !== text.lastIndexOf('/')) {
    throw new DomainValidationError(`Invalid CIDR "${value}"`);
  }
  const address = canonicalizeIp(text.slice(0, slash));
  const prefixText = text.slice(slash + 1);
  if (!/^(0|[1-9][0-9]*)$/.test(prefixText)) {
    throw new DomainValidationError(`Invalid CIDR prefix in "${value}"`);
  }
  const prefix = Number(prefixText);
  const bits = isIP(address) === 4 ? 32 : 128;
  if (prefix < 0 || prefix > bits) {
    throw new DomainValidationError(`CIDR prefix out of range in "${value}"`);
  }
  return `${address}/${prefix}`;
}

export function normalizeScopeRule(rule: ScopeRule): ScopeRule {
  if (typeof rule !== 'object' || rule === null) {
    throw new DomainValidationError('Scope rule must be an object');
  }
  if (!SCOPE_RULE_KINDS.includes(rule.kind)) {
    throw new DomainValidationError(`Unknown scope rule kind "${String(rule.kind)}"`);
  }
  if (typeof rule.value !== 'string' || rule.value.trim() === '') {
    throw new DomainValidationError(`Scope rule "${rule.kind}" requires a value`);
  }
  switch (rule.kind) {
    case 'host':
      return { kind: 'host', value: normalizeHostname(rule.value) };
    case 'domain':
      return { kind: 'domain', value: normalizeHostname(rule.value) };
    case 'ip':
      return { kind: 'ip', value: canonicalizeIp(rule.value) };
    case 'cidr':
      return { kind: 'cidr', value: normalizeCidr(rule.value) };
  }
}

export function normalizeScopeRules(rules: unknown, label = 'scope rules'): ScopeRule[] {
  if (!Array.isArray(rules)) {
    throw new DomainValidationError(`${label} must be an array`);
  }
  const seen = new Set<string>();
  const normalized: ScopeRule[] = [];
  rules.forEach((rule, index) => {
    try {
      const next = normalizeScopeRule(rule as ScopeRule);
      const key = `${next.kind}:${next.value}`;
      if (!seen.has(key)) {
        seen.add(key);
        normalized.push(next);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new DomainValidationError(`Invalid ${label}[${index}]: ${message}`);
    }
  });
  return normalized;
}

export function normalizePort(port: unknown): number {
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new DomainValidationError(`Invalid TCP/UDP port "${String(port)}"`);
  }
  return port;
}

export function normalizePorts(value: unknown): number[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0) {
    throw new DomainValidationError('ports must be a non-empty array when provided');
  }
  const ports = [...new Set(value.map((port) => normalizePort(port)))].sort((a, b) => a - b);
  return ports;
}

function normalizeCapabilities(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new DomainValidationError('allowedCapabilities must be an array');
  }
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'string' || raw.trim() === '') {
      throw new DomainValidationError('allowedCapabilities entries must be non-empty strings');
    }
    seen.add(raw.trim());
  }
  return [...seen];
}

function normalizeIsoTime(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') {
    throw new DomainValidationError(`${field} must be an ISO date-time string`);
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new DomainValidationError(`${field} is not a valid date-time`);
  }
  return new Date(parsed).toISOString();
}

function normalizeRiskList(
  value: unknown,
  field: string,
  allowEmpty = false,
): RiskLevel[] {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    throw new DomainValidationError(
      `${field} must be ${allowEmpty ? 'an array' : 'a non-empty array'}`,
    );
  }
  const seen = new Set<RiskLevel>();
  for (const raw of value) {
    if (typeof raw !== 'string' || !(RISK_LEVELS as readonly string[]).includes(raw)) {
      throw new DomainValidationError(`Unknown risk level "${String(raw)}" in ${field}`);
    }
    seen.add(raw as RiskLevel);
  }
  return [...seen];
}

export function normalizeEngagementInput(input: EngagementInput): NormalizedEngagementInput {
  if (typeof input !== 'object' || input === null) {
    throw new DomainValidationError('Engagement input must be an object');
  }
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new DomainValidationError('Engagement name must not be empty');
  }
  if (typeof input.authorizationRef !== 'string' || input.authorizationRef.trim() === '') {
    throw new DomainValidationError('Engagement authorizationRef must not be empty');
  }

  const allow = normalizeScopeRules(input.allow, 'allow');
  if (allow.length === 0) {
    throw new DomainValidationError('Engagement must declare at least one allowed scope rule');
  }
  const deny = normalizeScopeRules(input.deny ?? [], 'deny');
  const ports = normalizePorts(input.ports);

  const allowedRisks = normalizeRiskList(input.allowedRisks, 'allowedRisks');
  const autoApproveRisks =
    input.autoApproveRisks === undefined
      ? []
      : normalizeRiskList(input.autoApproveRisks, 'autoApproveRisks', true);
  for (const risk of autoApproveRisks) {
    if (!allowedRisks.includes(risk)) {
      throw new DomainValidationError(
        `autoApproveRisks includes "${risk}" which is not in allowedRisks`,
      );
    }
  }

  const allowedCapabilities = normalizeCapabilities(input.allowedCapabilities);
  const notBefore = normalizeIsoTime(input.notBefore, 'notBefore');
  const notAfter = normalizeIsoTime(input.notAfter, 'notAfter');
  if (notBefore !== null && notAfter !== null && Date.parse(notBefore) > Date.parse(notAfter)) {
    throw new DomainValidationError('notBefore must not be after notAfter');
  }
  const budget = normalizeBudgetAmounts(input.budget ?? {});

  return {
    name: input.name.trim(),
    authorizationRef: input.authorizationRef.trim(),
    allow,
    deny,
    ports,
    allowedRisks,
    autoApproveRisks,
    allowedCapabilities,
    notBefore,
    notAfter,
    budget,
  };
}

export function normalizeScopeUpdate(input: ScopeUpdateInput): NormalizedScopeUpdate {
  if (typeof input !== 'object' || input === null) {
    throw new DomainValidationError('Scope update must be an object');
  }
  const allow = normalizeScopeRules(input.allow, 'allow');
  if (allow.length === 0) {
    throw new DomainValidationError('Scope update must keep at least one allowed rule');
  }
  return {
    allow,
    deny: normalizeScopeRules(input.deny ?? [], 'deny'),
    ports: normalizePorts(input.ports),
  };
}

export function normalizeActionTarget(target: ActionTarget): ActionTarget {
  if (typeof target !== 'object' || target === null) {
    throw new DomainValidationError('Action target must be an object');
  }
  if (typeof target.value !== 'string') {
    throw new DomainValidationError('Action target value must be a string');
  }
  let value: string;
  if (target.kind === 'host') value = normalizeHostname(target.value);
  else if (target.kind === 'ip') value = canonicalizeIp(target.value);
  else throw new DomainValidationError(`Unknown action target kind "${String(target.kind)}"`);

  if (target.port !== undefined) {
    const port = normalizePort(target.port);
    return { kind: target.kind, value, port };
  }
  return { kind: target.kind, value };
}

export function inferActionTarget(value: string, port?: number): ActionTarget {
  const text = value.trim();
  if (isIP(text) !== 0) {
    return normalizeActionTarget({ kind: 'ip', value: text, ...(port === undefined ? {} : { port }) });
  }
  return normalizeActionTarget({ kind: 'host', value: text, ...(port === undefined ? {} : { port }) });
}

export const TASK_STATUSES = [
  'draft',
  'active',
  'paused',
  'closing',
  'completed',
  'failed',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_KINDS = [
  'general',
  'web',
  'reverse',
  'crypto',
  'pwn',
  'code_audit',
  'forensics',
  'misc',
] as const;
export type TaskKind = (typeof TASK_KINDS)[number];

export const TASK_TERMINAL_STATUSES: readonly TaskStatus[] = [
  'completed',
  'failed',
  'cancelled',
];

export const TASK_ACTIONS = [
  'start',
  'pause',
  'resume',
  'beginClosing',
  'complete',
  'fail',
  'cancel',
] as const;
export type TaskAction = (typeof TASK_ACTIONS)[number];

const TASK_TRANSITIONS: Record<TaskAction, { from: readonly TaskStatus[]; to: TaskStatus }> = {
  start: { from: ['draft'], to: 'active' },
  pause: { from: ['active'], to: 'paused' },
  resume: { from: ['paused'], to: 'active' },
  beginClosing: { from: ['active', 'paused'], to: 'closing' },
  complete: { from: ['closing'], to: 'completed' },
  fail: { from: ['closing'], to: 'failed' },
  cancel: { from: ['draft', 'active', 'paused', 'closing'], to: 'cancelled' },
};

export function applyTaskTransition(current: TaskStatus, action: TaskAction): TaskStatus {
  const rule = TASK_TRANSITIONS[action];
  if (rule === undefined || !rule.from.includes(current)) {
    throw new InvalidTransitionError('Task', current, action);
  }
  return rule.to;
}

export interface TaskRecord {
  id: string;
  engagementId: string;
  kind: TaskKind;
  title: string;
  description: string;
  status: TaskStatus;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export type GoalStatus = 'open' | 'achieved' | 'waived' | 'cancelled';

export interface GoalRecord {
  id: string;
  taskId: string;
  text: string;
  vulnClass: string | null;
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
}

export const INTENT_STATUSES = [
  'pending',
  'ready',
  'running',
  'done',
  'blocked',
  'exhausted',
  'failed',
  'cancelled',
] as const;
export type IntentStatus = (typeof INTENT_STATUSES)[number];

export const INTENT_ACTIONS = [
  'markReady',
  'claim',
  'complete',
  'block',
  'exhaust',
  'fail',
  'cancel',
] as const;
export type IntentAction = (typeof INTENT_ACTIONS)[number];

const INTENT_TRANSITIONS: Record<IntentAction, { from: readonly IntentStatus[]; to: IntentStatus }> = {
  markReady: { from: ['pending'], to: 'ready' },
  claim: { from: ['ready'], to: 'running' },
  complete: { from: ['running'], to: 'done' },
  block: { from: ['running'], to: 'blocked' },
  exhaust: { from: ['running'], to: 'exhausted' },
  fail: { from: ['running'], to: 'failed' },
  cancel: { from: ['pending', 'ready', 'running'], to: 'cancelled' },
};

export function applyIntentTransition(current: IntentStatus, action: IntentAction): IntentStatus {
  const rule = INTENT_TRANSITIONS[action];
  if (rule === undefined || !rule.from.includes(current)) {
    throw new InvalidTransitionError('Intent', current, action);
  }
  return rule.to;
}

export interface IntentRecord {
  id: string;
  taskId: string;
  summary: string;
  status: IntentStatus;
  priority: number;
  dedupeKey: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export const ASSET_KINDS = ['host', 'ip', 'service', 'endpoint'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export interface AssetRecord {
  id: string;
  engagementId: string;
  kind: AssetKind;
  canonicalValue: string;
  props: Record<string, unknown>;
  createdAt: string;
}

export function normalizeAssetValue(kind: AssetKind, value: string): string {
  if (!ASSET_KINDS.includes(kind)) {
    throw new DomainValidationError(`Unknown asset kind "${String(kind)}"`);
  }
  if (kind === 'host') return normalizeHostname(value);
  if (kind === 'ip') return canonicalizeIp(value);
  const text = value.trim();
  if (text === '') throw new DomainValidationError('Asset value must not be empty');
  return text;
}
