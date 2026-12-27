import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  BUDGET_UNITS,
  DomainValidationError,
  isBudgetScopeKind,
  normalizeBudgetAmounts,
  type BudgetAmounts,
  type BudgetBalance,
  type BudgetReservation,
  type BudgetReserveResult,
  type BudgetScope,
  type BudgetUnit,
  type JsonValue,
} from '@screwllum/core';
import { newId } from './ids.js';
import { BudgetRepository, TaskRuntimeRepository } from './repositories.js';
import type {} from './contracts.js';

function requireScope(scope: BudgetScope): BudgetScope {
  if (typeof scope !== 'object' || scope === null) {
    throw new DomainValidationError('Budget scope must be an object');
  }
  if (!isBudgetScopeKind(scope.kind) || typeof scope.id !== 'string' || scope.id.trim() === '') {
    throw new DomainValidationError('Budget scope requires a valid kind and non-empty id');
  }
  return scope;
}

/**
 * Reservation ledger for task/intent budgets. All operations are synchronous
 * transactions on the host's single SQLite connection, so concurrent callers
 * cannot both pass affordability checks and overspend.
 */
export class BudgetService extends Service {
  private readonly repo: BudgetRepository;

  constructor(private readonly host: Context) {
    super(host, 'screwBudget');
    this.repo = new BudgetRepository(host.screwStore.database);
  }

  /** Keep the Web-facing BudgetUsage.version monotonic on every task budget change. */
  private bumpTaskBudgetVersion(scope: BudgetScope): void {
    if (scope.kind !== 'task') return;
    this.host.screwStore.database
      .prepare('UPDATE tasks SET budget_version = budget_version + 1 WHERE id = ?')
      .run(scope.id);
  }

  private emitBudgetUpdated(scope: BudgetScope): void {
    if (scope.kind !== 'task') return;
    (this.host.get('screwWebM4') as
      | { emitBudgetUpdated?: (taskId: string) => void }
      | undefined)?.emitBudgetUpdated?.(scope.id);
  }

  reserve(scopeInput: BudgetScope, amountInput: BudgetAmounts): BudgetReserveResult {
    const scope = requireScope(scopeInput);
    const amounts = normalizeBudgetAmounts(amountInput, { requireNonEmpty: true });
    return this.host.screwStore.transaction(() => {
      const now = new Date().toISOString();
      const accounts = this.repo.getAccounts(scope.kind, scope.id);
      const byUnit = new Map(accounts.map((account) => [account.unit, account]));
      const shortages: Array<{ unit: BudgetUnit; requested: number; available: number }> = [];

      for (const unit of BUDGET_UNITS) {
        const requested = amounts[unit];
        if (requested === undefined) continue;
        const account = byUnit.get(unit);
        const available = account === undefined ? 0 : account.limit - account.used - account.reserved;
        if (requested > available) {
          shortages.push({ unit, requested, available: Math.max(0, available) });
        }
      }
      if (shortages.length > 0) return { ok: false, shortages };

      for (const unit of BUDGET_UNITS) {
        const requested = amounts[unit];
        if (requested === undefined) continue;
        const account = byUnit.get(unit);
        if (account === undefined) throw new Error(`Missing budget account for ${unit}`);
        this.repo.updateAccount(
          scope.kind,
          scope.id,
          unit,
          account.used,
          account.reserved + requested,
          now,
        );
      }

      const reservation: BudgetReservation = {
        id: newId('res'),
        scope,
        amounts,
        status: 'reserved',
        createdAt: now,
        updatedAt: now,
      };
      this.repo.insertReservation(reservation);
      this.host.screwStore.appendActivity({
        kind: 'budget.reserved',
        actor: 'budget',
        taskId: scope.kind === 'task' ? scope.id : null,
        message: `Reserved budget ${reservation.id} for ${scope.kind}:${scope.id}.`,
        data: { reservationId: reservation.id, amounts },
      });
      this.bumpTaskBudgetVersion(scope);
      this.emitBudgetUpdated(scope);
      return { ok: true, reservation };
    });
  }

  settle(id: string, actualInput: BudgetAmounts): BudgetReservation {
    const actual = normalizeBudgetAmounts(actualInput, { allowZero: true });
    return this.host.screwStore.transaction(() => {
      const reservation = this.repo.getReservation(id);
      if (reservation === undefined) {
        throw new DomainValidationError(`Budget reservation not found: ${id}`);
      }
      if (reservation.status === 'settled') return reservation;
      if (reservation.status === 'released') {
        throw new DomainValidationError(`Budget reservation ${id} was already released`);
      }
      for (const unit of BUDGET_UNITS) {
        const used = actual[unit] ?? 0;
        const reserved = reservation.amounts[unit] ?? 0;
        if (used > reserved) {
          throw new DomainValidationError(
            `Cannot settle ${used} ${unit}; only ${reserved} was reserved`,
          );
        }
      }

      const now = new Date().toISOString();
      const accounts = this.repo.getAccounts(reservation.scope.kind, reservation.scope.id);
      const byUnit = new Map(accounts.map((account) => [account.unit, account]));
      for (const unit of BUDGET_UNITS) {
        const reserved = reservation.amounts[unit];
        if (reserved === undefined) continue;
        const account = byUnit.get(unit);
        if (account === undefined) throw new Error(`Missing budget account for ${unit}`);
        this.repo.updateAccount(
          reservation.scope.kind,
          reservation.scope.id,
          unit,
          account.used + (actual[unit] ?? 0),
          account.reserved - reserved,
          now,
        );
      }
      this.repo.updateReservationStatus(id, 'settled', now);
      this.host.screwStore.appendActivity({
        kind: 'budget.settled',
        actor: 'budget',
        taskId: reservation.scope.kind === 'task' ? reservation.scope.id : null,
        message: `Budget reservation ${id} settled.`,
        data: { reservationId: id, actual },
      });
      this.bumpTaskBudgetVersion(reservation.scope);
      this.emitBudgetUpdated(reservation.scope);
      return { ...reservation, status: 'settled', updatedAt: now };
    });
  }

  release(id: string): BudgetReservation {
    return this.host.screwStore.transaction(() => {
      const reservation = this.repo.getReservation(id);
      if (reservation === undefined) {
        throw new DomainValidationError(`Budget reservation not found: ${id}`);
      }
      if (reservation.status === 'released') return reservation;
      if (reservation.status === 'settled') {
        throw new DomainValidationError(`Budget reservation ${id} was already settled`);
      }

      const now = new Date().toISOString();
      const accounts = this.repo.getAccounts(reservation.scope.kind, reservation.scope.id);
      const byUnit = new Map(accounts.map((account) => [account.unit, account]));
      for (const unit of BUDGET_UNITS) {
        const reserved = reservation.amounts[unit];
        if (reserved === undefined) continue;
        const account = byUnit.get(unit);
        if (account === undefined) throw new Error(`Missing budget account for ${unit}`);
        this.repo.updateAccount(
          reservation.scope.kind,
          reservation.scope.id,
          unit,
          account.used,
          account.reserved - reserved,
          now,
        );
      }
      this.repo.updateReservationStatus(id, 'released', now);
      this.host.screwStore.appendActivity({
        kind: 'budget.released',
        actor: 'budget',
        taskId: reservation.scope.kind === 'task' ? reservation.scope.id : null,
        message: `Budget reservation ${id} released.`,
        data: { reservationId: id },
      });
      this.bumpTaskBudgetVersion(reservation.scope);
      this.emitBudgetUpdated(reservation.scope);
      return { ...reservation, status: 'released', updatedAt: now };
    });
  }

  getBalances(scopeInput: BudgetScope): BudgetBalance[] {
    const scope = requireScope(scopeInput);
    return this.repo.getAccounts(scope.kind, scope.id).map((account) => ({
      unit: account.unit,
      limit: account.limit,
      used: account.used,
      reserved: account.reserved,
      available: account.limit - account.used - account.reserved,
    }));
  }

  /**
   * Operator-only task budget extension. Increases the configured limit while
   * preserving all used/reserved amounts. A paused task's wrap-up phase is
   * reset so the next explicit resume/run can explore again using the previous
   * Facts and checkpoint.
   */
  topUp(scopeInput: BudgetScope, amountInput: BudgetAmounts): BudgetBalance[] {
    const scope = requireScope(scopeInput);
    if (scope.kind !== 'task') {
      throw new DomainValidationError('Budget top-up is only supported for task scope');
    }
    const amounts = normalizeBudgetAmounts(amountInput, { requireNonEmpty: true });
    return this.host.screwStore.transaction(() => {
      const now = new Date().toISOString();
      const taskRow = this.host.screwStore.database
        .prepare('SELECT status FROM tasks WHERE id = ?')
        .get(scope.id) as { status?: string } | undefined;
      if (taskRow === undefined) throw new DomainValidationError(`Task not found: ${scope.id}`);
      if (taskRow.status !== 'paused') {
        throw new DomainValidationError('Budget top-up is only allowed while the task is paused');
      }

      const before = this.repo.getAccounts('task', scope.id);
      for (const unit of BUDGET_UNITS) {
        const amount = amounts[unit];
        if (amount === undefined) continue;
        if (before.some((account) => account.unit === unit)) {
          this.repo.addToAccountLimit('task', scope.id, unit, amount, now);
        } else {
          this.repo.upsertAccount('task', scope.id, unit, amount, now);
        }
      }
      const runtime = new TaskRuntimeRepository(this.host.screwStore.database);
      runtime.resetWrapup(scope.id, now);
      const after = this.repo.getAccounts('task', scope.id);
      this.host.screwStore.appendActivity({
        kind: 'budget.topped-up',
        actor: 'operator',
        taskId: scope.id,
        message: `Task ${scope.id} budget increased: ${JSON.stringify(amounts)}.`,
        data: {
          amounts: amounts as unknown as JsonValue,
          before: before.map((account) => ({
            unit: account.unit,
            limit: account.limit,
            used: account.used,
            reserved: account.reserved,
          })),
          after: after.map((account) => ({
            unit: account.unit,
            limit: account.limit,
            used: account.used,
            reserved: account.reserved,
          })),
        },
      });
      this.bumpTaskBudgetVersion(scope);
      this.emitBudgetUpdated(scope);
      return after.map((account) => ({
        unit: account.unit,
        limit: account.limit,
        used: account.used,
        reserved: account.reserved,
        available: account.limit - account.used - account.reserved,
      }));
    });
  }
}

export const BudgetPlugin: Plugin.Object<undefined> = {
  name: 'screw-budget',
  inject: ['screwStore'],
  apply(ctx: Context): void {
    new BudgetService(ctx);
  },
};
