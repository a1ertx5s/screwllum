import { DomainValidationError } from './errors.js';

export const BUDGET_UNITS = ['tokens', 'turns', 'toolCalls', 'wallClockMs'] as const;
export type BudgetUnit = (typeof BUDGET_UNITS)[number];

export type BudgetAmounts = Partial<Record<BudgetUnit, number>>;

export const BUDGET_SCOPE_KINDS = ['task', 'intent'] as const;
export type BudgetScopeKind = (typeof BUDGET_SCOPE_KINDS)[number];

export interface BudgetScope {
  kind: BudgetScopeKind;
  id: string;
}

export type BudgetReservationStatus = 'reserved' | 'settled' | 'released';

export interface BudgetReservation {
  id: string;
  scope: BudgetScope;
  amounts: BudgetAmounts;
  status: BudgetReservationStatus;
  createdAt: string;
  updatedAt: string;
}

export interface BudgetBalance {
  unit: BudgetUnit;
  limit: number;
  used: number;
  reserved: number;
  available: number;
}

export interface BudgetShortage {
  unit: BudgetUnit;
  requested: number;
  available: number;
}

export type BudgetReserveResult =
  | { ok: true; reservation: BudgetReservation }
  | { ok: false; shortages: BudgetShortage[] };

/**
 * Validate and normalize a partial budget amount object. Unknown units and
 * non-integer values are rejected at the boundary so callers cannot create an
 * account or reservation whose units are later ignored.
 */
export function normalizeBudgetAmounts(
  value: unknown,
  options: { allowZero?: boolean; requireNonEmpty?: boolean } = {},
): BudgetAmounts {
  if (value === undefined || value === null) value = {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new DomainValidationError('Budget amounts must be an object');
  }
  const allowZero = options.allowZero === true;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!(BUDGET_UNITS as readonly string[]).includes(key)) {
      throw new DomainValidationError(`Unknown budget unit "${key}"`);
    }
  }

  const result: BudgetAmounts = {};
  for (const unit of BUDGET_UNITS) {
    const raw = record[unit];
    if (raw === undefined) continue;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
      throw new DomainValidationError(`Budget unit "${unit}" must be an integer`);
    }
    if (raw < 0 || (!allowZero && raw === 0)) {
      throw new DomainValidationError(
        allowZero
          ? `Budget unit "${unit}" must be non-negative`
          : `Budget unit "${unit}" must be a positive integer`,
      );
    }
    result[unit] = raw;
  }
  if (options.requireNonEmpty === true && Object.keys(result).length === 0) {
    throw new DomainValidationError('At least one budget unit is required');
  }
  return result;
}

export function isBudgetScopeKind(value: unknown): value is BudgetScopeKind {
  return typeof value === 'string' && (BUDGET_SCOPE_KINDS as readonly string[]).includes(value);
}
