import type { DatabaseSync } from 'node:sqlite';
import {
  BUDGET_UNITS,
  applyIntentTransition,
  type ApprovalRecord,
  type ApprovalStatus,
  type AssetKind,
  type AssetRecord,
  type BudgetAmounts,
  type BudgetReservation,
  type BudgetReservationStatus,
  type BudgetScopeKind,
  type BudgetUnit,
  type EngagementRecord,
  type EngagementStatus,
  type EvidenceRecord,
  type FactConfidence,
  type FactRecord,
  type FactSource,
  type FindingRecord,
  type FindingSeverity,
  type FindingStatus,
  type FindingVerdict,
  type FindingVerificationRecord,
  type GoalRecord,
  type GoalStatus,
  type IntentRecord,
  type IntentStatus,
  type RiskLevel,
  type ScopeRule,
  type TaskRecord,
  type TaskKind,
  type TaskCheckpoint,
  type CheckpointOrigin,
  type TaskStatus,
  type WrapUpPhase,
} from '@screwllum/core';

function parseJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

interface EngagementRow {
  id: string;
  name: string;
  authorization_ref: string;
  status: EngagementStatus;
  scope_version: number;
  allow_json: string;
  deny_json: string;
  ports_json: string | null;
  allowed_risks_json: string;
  auto_approve_risks_json: string;
  allowed_capabilities_json: string;
  not_before: string | null;
  not_after: string | null;
  budget_json: string;
  created_at: string;
  updated_at: string;
}

export class EngagementRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(record: EngagementRecord): void {
    this.db
      .prepare(
        `INSERT INTO engagements (
           id, name, authorization_ref, status, scope_version, allow_json, deny_json,
           ports_json, allowed_risks_json, auto_approve_risks_json,
           allowed_capabilities_json, not_before, not_after, budget_json,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.name,
        record.authorizationRef,
        record.status,
        record.scopeVersion,
        JSON.stringify(record.allow),
        JSON.stringify(record.deny),
        record.ports === null ? null : JSON.stringify(record.ports),
        JSON.stringify(record.allowedRisks),
        JSON.stringify(record.autoApproveRisks),
        JSON.stringify(record.allowedCapabilities),
        record.notBefore,
        record.notAfter,
        JSON.stringify(record.budget),
        record.createdAt,
        record.updatedAt,
      );
  }

  get(id: string): EngagementRecord | undefined {
    const row = this.db
      .prepare('SELECT * FROM engagements WHERE id = ?')
      .get(id) as EngagementRow | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  list(): EngagementRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM engagements ORDER BY created_at DESC, id DESC')
      .all() as unknown as EngagementRow[];
    return rows.map((row) => this.map(row));
  }

  updateScope(
    id: string,
    scopeVersion: number,
    allow: ScopeRule[],
    deny: ScopeRule[],
    ports: number[] | null,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE engagements
         SET scope_version = ?, allow_json = ?, deny_json = ?, ports_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        scopeVersion,
        JSON.stringify(allow),
        JSON.stringify(deny),
        ports === null ? null : JSON.stringify(ports),
        updatedAt,
        id,
      );
  }

  private map(row: EngagementRow): EngagementRecord {
    return {
      id: row.id,
      name: row.name,
      authorizationRef: row.authorization_ref,
      status: row.status,
      scopeVersion: row.scope_version,
      allow: parseJson<ScopeRule[]>(row.allow_json),
      deny: parseJson<ScopeRule[]>(row.deny_json),
      ports: row.ports_json === null ? null : parseJson<number[]>(row.ports_json),
      allowedRisks: parseJson<RiskLevel[]>(row.allowed_risks_json),
      autoApproveRisks: parseJson<RiskLevel[]>(row.auto_approve_risks_json),
      allowedCapabilities: parseJson<string[]>(row.allowed_capabilities_json),
      notBefore: row.not_before,
      notAfter: row.not_after,
      budget: parseJson<BudgetAmounts>(row.budget_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

interface TaskRow {
  id: string;
  engagement_id: string;
  kind: TaskKind;
  title: string;
  description: string;
  status: TaskStatus;
  revision: number;
  created_at: string;
  updated_at: string;
}

interface GoalRow {
  id: string;
  task_id: string;
  text: string;
  vuln_class: string | null;
  status: GoalStatus;
  created_at: string;
  updated_at: string;
}

interface IntentRow {
  id: string;
  task_id: string;
  summary: string;
  status: IntentStatus;
  priority: number;
  dedupe_key: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

interface AssetRow {
  id: string;
  engagement_id: string;
  kind: AssetKind;
  canonical_value: string;
  props_json: string;
  created_at: string;
}

export class TaskRepository {
  constructor(private readonly db: DatabaseSync) {}

  insertTask(task: TaskRecord): void {
    this.db
      .prepare(
        `INSERT INTO tasks
          (id, engagement_id, kind, title, description, status, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        task.id,
        task.engagementId,
        task.kind,
        task.title,
        task.description,
        task.status,
        task.revision,
        task.createdAt,
        task.updatedAt,
      );
  }

  getTask(id: string): TaskRecord | undefined {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as
      | TaskRow
      | undefined;
    return row === undefined ? undefined : this.mapTask(row);
  }

  listTasks(engagementId?: string): TaskRecord[] {
    const rows = (
      engagementId === undefined
        ? this.db.prepare('SELECT * FROM tasks ORDER BY created_at DESC, id DESC').all()
        : this.db
            .prepare(
              'SELECT * FROM tasks WHERE engagement_id = ? ORDER BY created_at DESC, id DESC',
            )
            .all(engagementId)
    ) as unknown as TaskRow[];
    return rows.map((row) => this.mapTask(row));
  }

  updateTaskStatus(
    id: string,
    status: TaskStatus,
    expectedRevision: number,
    updatedAt: string,
  ): TaskRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE tasks
         SET status = ?, revision = revision + 1, updated_at = ?
         WHERE id = ? AND revision = ?`,
      )
      .run(status, updatedAt, id, expectedRevision);
    if (result.changes === 0) return undefined;
    return this.getTask(id);
  }

  insertGoal(goal: GoalRecord): void {
    this.db
      .prepare(
        `INSERT INTO goals (id, task_id, text, vuln_class, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        goal.id,
        goal.taskId,
        goal.text,
        goal.vulnClass,
        goal.status,
        goal.createdAt,
        goal.updatedAt,
      );
  }

  listGoals(taskId: string): GoalRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM goals WHERE task_id = ? ORDER BY rowid ASC')
      .all(taskId) as unknown as GoalRow[];
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      text: row.text,
      vulnClass: row.vuln_class,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  updateGoalStatus(
    goalId: string,
    taskId: string,
    status: GoalStatus,
    updatedAt: string,
  ): GoalRecord | undefined {
    this.db
      .prepare('UPDATE goals SET status = ?, updated_at = ? WHERE id = ? AND task_id = ?')
      .run(status, updatedAt, goalId, taskId);
    return this.listGoals(taskId).find((goal) => goal.id === goalId);
  }

  insertIntent(intent: IntentRecord): void {
    this.db
      .prepare(
        `INSERT INTO intents
          (id, task_id, summary, status, priority, dedupe_key, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        intent.id,
        intent.taskId,
        intent.summary,
        intent.status,
        intent.priority,
        intent.dedupeKey,
        intent.revision,
        intent.createdAt,
        intent.updatedAt,
      );
  }

  getIntent(id: string): IntentRecord | undefined {
    const row = this.db.prepare('SELECT * FROM intents WHERE id = ?').get(id) as
      | IntentRow
      | undefined;
    return row === undefined ? undefined : this.mapIntent(row);
  }

  listIntents(taskId: string): IntentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM intents WHERE task_id = ? ORDER BY rowid ASC')
      .all(taskId) as unknown as IntentRow[];
    return rows.map((row) => this.mapIntent(row));
  }

  claimNextReadyIntent(
    taskId: string,
    workerId: string,
    claimToken: string,
    now: string,
    leaseExpiresAt: string,
  ): ClaimedIntent | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM intents
         WHERE task_id = ? AND status = 'ready'
         ORDER BY priority DESC, rowid ASC LIMIT 1`,
      )
      .get(taskId) as IntentRow | undefined;
    if (row === undefined) return undefined;
    const current = this.mapIntent(row);
    const nextStatus = applyIntentTransition(current.status, 'claim');
    const result = this.db
      .prepare(
        `UPDATE intents
         SET status = ?, revision = revision + 1, updated_at = ?,
             claim_token = ?, claimed_by = ?, lease_expires_at = ?, node_id = ?
         WHERE id = ? AND status = 'ready' AND revision = ?`,
      )
      .run(
        nextStatus,
        now,
        claimToken,
        workerId,
        leaseExpiresAt,
        `node-${workerId}`,
        current.id,
        current.revision,
      );
    if (result.changes === 0) return undefined;
    const updated = this.getIntent(current.id);
    return updated === undefined ? undefined : { intent: updated, claimToken };
  }

  finishClaimedIntent(
    id: string,
    claimToken: string,
    action: 'complete' | 'block' | 'exhaust' | 'fail' | 'cancel',
    now: string,
  ): IntentRecord | undefined {
    const current = this.getIntent(id);
    if (current === undefined || current.status !== 'running') return undefined;
    const nextStatus = applyIntentTransition(current.status, action);
    const result = this.db
      .prepare(
        `UPDATE intents
         SET status = ?, revision = revision + 1, updated_at = ?,
             claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL
         WHERE id = ? AND status = 'running' AND claim_token = ?`,
      )
      .run(nextStatus, now, id, claimToken);
    if (result.changes === 0) return undefined;
    return this.getIntent(id);
  }

  failRunningIntent(id: string, now: string): IntentRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE intents
         SET status = 'failed', revision = revision + 1, updated_at = ?,
             claim_token = NULL, claimed_by = NULL, lease_expires_at = NULL
         WHERE id = ? AND status = 'running'`,
      )
      .run(now, id);
    return result.changes === 0 ? undefined : this.getIntent(id);
  }

  updateIntentStatus(
    id: string,
    status: IntentStatus,
    expectedRevision: number,
    updatedAt: string,
  ): IntentRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE intents
         SET status = ?, revision = revision + 1, updated_at = ?
         WHERE id = ? AND revision = ?`,
      )
      .run(status, updatedAt, id, expectedRevision);
    if (result.changes === 0) return undefined;
    return this.getIntent(id);
  }

  upsertAsset(asset: AssetRecord): AssetRecord {
    this.db
      .prepare(
        `INSERT INTO assets (id, engagement_id, kind, canonical_value, props_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (engagement_id, kind, canonical_value) DO NOTHING`,
      )
      .run(
        asset.id,
        asset.engagementId,
        asset.kind,
        asset.canonicalValue,
        JSON.stringify(asset.props),
        asset.createdAt,
      );
    const row = this.db
      .prepare(
        'SELECT * FROM assets WHERE engagement_id = ? AND kind = ? AND canonical_value = ?',
      )
      .get(asset.engagementId, asset.kind, asset.canonicalValue) as unknown as AssetRow;
    return {
      id: row.id,
      engagementId: row.engagement_id,
      kind: row.kind,
      canonicalValue: row.canonical_value,
      props: parseJson<Record<string, unknown>>(row.props_json),
      createdAt: row.created_at,
    };
  }

  listAssets(engagementId: string): AssetRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM assets WHERE engagement_id = ? ORDER BY created_at ASC, id ASC')
      .all(engagementId) as unknown as AssetRow[];
    return rows.map((row) => ({
      id: row.id,
      engagementId: row.engagement_id,
      kind: row.kind,
      canonicalValue: row.canonical_value,
      props: parseJson<Record<string, unknown>>(row.props_json),
      createdAt: row.created_at,
    }));
  }

  private mapTask(row: TaskRow): TaskRecord {
    return {
      id: row.id,
      engagementId: row.engagement_id,
      kind: row.kind,
      title: row.title,
      description: row.description,
      status: row.status,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapIntent(row: IntentRow): IntentRecord {
    return {
      id: row.id,
      taskId: row.task_id,
      summary: row.summary,
      status: row.status,
      priority: row.priority,
      dedupeKey: row.dedupe_key,
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

interface BudgetAccountRow {
  scope_kind: BudgetScopeKind;
  scope_id: string;
  unit: BudgetUnit;
  limit_value: number;
  used_value: number;
  reserved_value: number;
  updated_at: string;
}

interface BudgetReservationRow {
  id: string;
  scope_kind: BudgetScopeKind;
  scope_id: string;
  amounts_json: string;
  status: BudgetReservationStatus;
  created_at: string;
  updated_at: string;
}

export interface BudgetAccount {
  unit: BudgetUnit;
  limit: number;
  used: number;
  reserved: number;
  updatedAt: string;
}

export class BudgetRepository {
  constructor(private readonly db: DatabaseSync) {}

  upsertAccount(
    scopeKind: BudgetScopeKind,
    scopeId: string,
    unit: BudgetUnit,
    limit: number,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO budget_accounts
          (scope_kind, scope_id, unit, limit_value, used_value, reserved_value, updated_at)
         VALUES (?, ?, ?, ?, 0, 0, ?)
         ON CONFLICT (scope_kind, scope_id, unit) DO UPDATE SET
           limit_value = excluded.limit_value,
           updated_at = excluded.updated_at`,
      )
      .run(scopeKind, scopeId, unit, limit, updatedAt);
  }

  addToAccountLimit(
    scopeKind: BudgetScopeKind,
    scopeId: string,
    unit: BudgetUnit,
    delta: number,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE budget_accounts
         SET limit_value = limit_value + ?, updated_at = ?
         WHERE scope_kind = ? AND scope_id = ? AND unit = ?`,
      )
      .run(delta, updatedAt, scopeKind, scopeId, unit);
  }

  getAccounts(scopeKind: BudgetScopeKind, scopeId: string): BudgetAccount[] {
    const rows = this.db
      .prepare('SELECT * FROM budget_accounts WHERE scope_kind = ? AND scope_id = ?')
      .all(scopeKind, scopeId) as unknown as BudgetAccountRow[];
    return rows.map((row) => ({
      unit: row.unit,
      limit: row.limit_value,
      used: row.used_value,
      reserved: row.reserved_value,
      updatedAt: row.updated_at,
    }));
  }

  updateAccount(
    scopeKind: BudgetScopeKind,
    scopeId: string,
    unit: BudgetUnit,
    used: number,
    reserved: number,
    updatedAt: string,
  ): void {
    this.db
      .prepare(
        `UPDATE budget_accounts
         SET used_value = ?, reserved_value = ?, updated_at = ?
         WHERE scope_kind = ? AND scope_id = ? AND unit = ?`,
      )
      .run(used, reserved, updatedAt, scopeKind, scopeId, unit);
  }

  insertReservation(reservation: BudgetReservation): void {
    this.db
      .prepare(
        `INSERT INTO budget_reservations
          (id, scope_kind, scope_id, amounts_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        reservation.id,
        reservation.scope.kind,
        reservation.scope.id,
        JSON.stringify(reservation.amounts),
        reservation.status,
        reservation.createdAt,
        reservation.updatedAt,
      );
  }

  getReservation(id: string): BudgetReservation | undefined {
    const row = this.db
      .prepare('SELECT * FROM budget_reservations WHERE id = ?')
      .get(id) as BudgetReservationRow | undefined;
    if (row === undefined) return undefined;
    return {
      id: row.id,
      scope: { kind: row.scope_kind, id: row.scope_id },
      amounts: parseJson<BudgetAmounts>(row.amounts_json),
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  updateReservationStatus(
    id: string,
    status: BudgetReservationStatus,
    updatedAt: string,
  ): void {
    this.db
      .prepare('UPDATE budget_reservations SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, updatedAt, id);
  }
}

export function isBudgetUnit(value: string): value is BudgetUnit {
  return (BUDGET_UNITS as readonly string[]).includes(value);
}

export interface ClaimedIntent {
  intent: IntentRecord;
  claimToken: string;
}

export interface TaskRuntimeState {
  taskId: string;
  planDirty: boolean;
  plannerNoProgress: number;
  plannerRound: number;
  wrapupPhase: WrapUpPhase;
  wrapupReason: string | null;
  wrapupStartedAt: string | null;
  wrapupCompletedAt: string | null;
  updatedAt: string;
}

interface TaskRuntimeRow {
  task_id: string;
  plan_dirty: number;
  planner_no_progress: number;
  planner_round: number;
  wrapup_phase: WrapUpPhase;
  wrapup_reason: string | null;
  wrapup_started_at: string | null;
  wrapup_completed_at: string | null;
  updated_at: string;
}

export class TaskRuntimeRepository {
  constructor(private readonly db: DatabaseSync) {}

  ensure(taskId: string, now: string): void {
    this.db
      .prepare(
        `INSERT INTO task_runtime (task_id, updated_at) VALUES (?, ?)
         ON CONFLICT (task_id) DO NOTHING`,
      )
      .run(taskId, now);
  }

  get(taskId: string): TaskRuntimeState | undefined {
    const row = this.db
      .prepare('SELECT * FROM task_runtime WHERE task_id = ?')
      .get(taskId) as TaskRuntimeRow | undefined;
    if (row === undefined) return undefined;
    return {
      taskId: row.task_id,
      planDirty: row.plan_dirty === 1,
      plannerNoProgress: row.planner_no_progress,
      plannerRound: row.planner_round,
      wrapupPhase: row.wrapup_phase,
      wrapupReason: row.wrapup_reason,
      wrapupStartedAt: row.wrapup_started_at,
      wrapupCompletedAt: row.wrapup_completed_at,
      updatedAt: row.updated_at,
    };
  }

  markPlanDirty(taskId: string, now: string): void {
    this.ensure(taskId, now);
    this.db
      .prepare('UPDATE task_runtime SET plan_dirty = 1, updated_at = ? WHERE task_id = ?')
      .run(now, taskId);
  }

  clearPlanDirty(taskId: string, now: string): void {
    this.db
      .prepare(
        `UPDATE task_runtime
         SET plan_dirty = 0, planner_no_progress = 0, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(now, taskId);
  }

  nextPlannerRound(taskId: string, now: string): number {
    this.ensure(taskId, now);
    this.db
      .prepare(
        `UPDATE task_runtime
         SET planner_round = planner_round + 1, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(now, taskId);
    return this.get(taskId)?.plannerRound ?? 1;
  }

  incrementNoProgress(taskId: string, now: string): number {
    this.ensure(taskId, now);
    this.db
      .prepare(
        `UPDATE task_runtime
         SET planner_no_progress = planner_no_progress + 1, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(now, taskId);
    return this.get(taskId)?.plannerNoProgress ?? 1;
  }

  beginWrapup(taskId: string, reason: string, now: string): void {
    this.ensure(taskId, now);
    this.db
      .prepare(
        `UPDATE task_runtime
         SET wrapup_phase = 'wrapup_pending', wrapup_reason = ?,
             wrapup_started_at = ?, wrapup_completed_at = NULL, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(reason, now, now, taskId);
  }

  completeWrapup(taskId: string, now: string): void {
    this.ensure(taskId, now);
    this.db
      .prepare(
        `UPDATE task_runtime
         SET wrapup_phase = 'wrapup_done', wrapup_completed_at = ?, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(now, now, taskId);
  }

  stopWithoutWrapup(taskId: string, reason: string, now: string): void {
    this.ensure(taskId, now);
    this.db
      .prepare(
        `UPDATE task_runtime
         SET wrapup_phase = 'stop_without_wrapup', wrapup_reason = ?,
             wrapup_completed_at = ?, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(reason, now, now, taskId);
  }

  resetWrapup(taskId: string, now: string): void {
    this.ensure(taskId, now);
    this.db
      .prepare(
        `UPDATE task_runtime
         SET wrapup_phase = 'exploring', wrapup_reason = NULL,
             wrapup_started_at = NULL, wrapup_completed_at = NULL, updated_at = ?
         WHERE task_id = ?`,
      )
      .run(now, taskId);
  }
}

interface TaskCheckpointRow {
  id: string;
  task_id: string;
  summary: string;
  details_json: string;
  origin: CheckpointOrigin;
  created_at: string;
}

interface TaskCheckpointDetails {
  nextSteps?: unknown;
  openQuestions?: unknown;
}

export class CheckpointRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(checkpoint: TaskCheckpoint): void {
    this.db
      .prepare(
        `INSERT INTO task_checkpoints
          (id, task_id, summary, details_json, origin, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        checkpoint.id,
        checkpoint.taskId,
        checkpoint.summary,
        JSON.stringify({
          nextSteps: checkpoint.nextSteps,
          openQuestions: checkpoint.openQuestions,
        }),
        checkpoint.origin,
        checkpoint.createdAt,
      );
  }

  getLatest(taskId: string): TaskCheckpoint | undefined {
    const row = this.db
      .prepare(
        `SELECT * FROM task_checkpoints
         WHERE task_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get(taskId) as TaskCheckpointRow | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  list(taskId: string): TaskCheckpoint[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM task_checkpoints
         WHERE task_id = ?
         ORDER BY created_at ASC, rowid ASC`,
      )
      .all(taskId) as unknown as TaskCheckpointRow[];
    return rows.map((row) => this.map(row));
  }

  private map(row: TaskCheckpointRow): TaskCheckpoint {
    const details = parseJson<TaskCheckpointDetails>(row.details_json);
    return {
      id: row.id,
      taskId: row.task_id,
      summary: row.summary,
      nextSteps: Array.isArray(details.nextSteps)
        ? details.nextSteps.filter((value): value is string => typeof value === 'string')
        : [],
      openQuestions: Array.isArray(details.openQuestions)
        ? details.openQuestions.filter((value): value is string => typeof value === 'string')
        : [],
      origin: row.origin,
      createdAt: row.created_at,
    };
  }
}

interface FactRow {
  id: string;
  task_id: string;
  intent_id: string | null;
  source: FactSource;
  confidence: FactConfidence;
  summary: string;
  detail: string | null;
  evidence_refs_json: string;
  created_at: string;
}

export class FactRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(fact: FactRecord): void {
    this.db
      .prepare(
        `INSERT INTO facts
          (id, task_id, intent_id, source, confidence, summary, detail, evidence_refs_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        fact.id,
        fact.taskId,
        fact.intentId,
        fact.source,
        fact.confidence,
        fact.summary,
        fact.detail,
        JSON.stringify(fact.evidenceRefs),
        fact.createdAt,
      );
  }

  list(taskId: string): FactRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM facts WHERE task_id = ? ORDER BY rowid ASC')
      .all(taskId) as unknown as FactRow[];
    return rows.map((row) => ({
      id: row.id,
      taskId: row.task_id,
      intentId: row.intent_id,
      source: row.source,
      confidence: row.confidence,
      summary: row.summary,
      detail: row.detail,
      evidenceRefs: parseJson<string[]>(row.evidence_refs_json),
      createdAt: row.created_at,
    }));
  }
}

interface EvidenceRow {
  id: string;
  task_id: string;
  sha256: string;
  media_type: string;
  size: number;
  metadata_json: string;
  created_at: string;
}

export class EvidenceRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(record: EvidenceRecord): void {
    this.db
      .prepare(
        `INSERT INTO evidence
          (id, task_id, sha256, media_type, size, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.taskId,
        record.sha256,
        record.mediaType,
        record.size,
        JSON.stringify(record.metadata),
        record.createdAt,
      );
  }

  get(id: string): EvidenceRecord | undefined {
    const row = this.db.prepare('SELECT * FROM evidence WHERE id = ?').get(id) as
      | EvidenceRow
      | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  listByTask(taskId: string): EvidenceRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM evidence WHERE task_id = ? ORDER BY rowid ASC')
      .all(taskId) as unknown as EvidenceRow[];
    return rows.map((row) => this.map(row));
  }

  private map(row: EvidenceRow): EvidenceRecord {
    return {
      id: row.id,
      taskId: row.task_id,
      sha256: row.sha256,
      mediaType: row.media_type,
      size: row.size,
      metadata: parseJson<Record<string, unknown>>(row.metadata_json),
      createdAt: row.created_at,
    };
  }
}

interface ApprovalRow {
  id: string;
  task_id: string;
  intent_id: string | null;
  capability: string;
  action_digest: string;
  risk: string;
  summary: string;
  details_json: string;
  status: ApprovalStatus;
  requested_at: string;
  expires_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_reason: string | null;
}

export class ApprovalRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(record: ApprovalRecord): void {
    this.db
      .prepare(
        `INSERT INTO approvals
          (id, task_id, intent_id, capability, action_digest, risk, summary, details_json,
           status, requested_at, expires_at, decided_at, decided_by, decision_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.taskId,
        record.intentId,
        record.capability,
        record.actionDigest,
        record.risk,
        record.summary,
        JSON.stringify(record.details),
        record.status,
        record.requestedAt,
        record.expiresAt,
        record.decidedAt,
        record.decidedBy,
        record.decisionReason,
      );
  }

  get(id: string): ApprovalRecord | undefined {
    const row = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id) as
      | ApprovalRow
      | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  list(taskId?: string, status?: ApprovalStatus): ApprovalRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (taskId !== undefined) {
      clauses.push('task_id = ?');
      params.push(taskId);
    }
    if (status !== undefined) {
      clauses.push('status = ?');
      params.push(status);
    }
    const sql = `SELECT * FROM approvals${clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY rowid DESC`;
    const rows = this.db.prepare(sql).all(...params) as unknown as ApprovalRow[];
    return rows.map((row) => this.map(row));
  }

  decide(
    id: string,
    status: Exclude<ApprovalStatus, 'pending'>,
    decidedAt: string,
    decidedBy: string,
    decisionReason: string | null,
  ): ApprovalRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE approvals
         SET status = ?, decided_at = ?, decided_by = ?, decision_reason = ?,
             version = COALESCE(version, 1) + 1,
             decision_source = CASE WHEN ? = 'system' THEN 'timeout' ELSE 'operator' END
         WHERE id = ? AND status = 'pending'`,
      )
      .run(status, decidedAt, decidedBy, decisionReason, decidedBy, id);
    return result.changes === 0 ? undefined : this.get(id);
  }

  private map(row: ApprovalRow): ApprovalRecord {
    return {
      id: row.id,
      taskId: row.task_id,
      intentId: row.intent_id,
      capability: row.capability,
      actionDigest: row.action_digest,
      risk: row.risk,
      summary: row.summary,
      details: parseJson<ApprovalRecord['details']>(row.details_json),
      status: row.status,
      requestedAt: row.requested_at,
      expiresAt: row.expires_at,
      decidedAt: row.decided_at,
      decidedBy: row.decided_by,
      decisionReason: row.decision_reason,
    };
  }
}

interface FindingRow {
  id: string;
  task_id: string;
  title: string;
  summary: string;
  severity: FindingSeverity;
  vuln_class: string | null;
  goal_id: string | null;
  status: FindingStatus;
  evidence_refs_json: string;
  fact_refs_json: string;
  revision: number;
  created_at: string;
  updated_at: string;
}

interface FindingVerificationRow {
  id: string;
  finding_id: string;
  task_id: string;
  verdict: FindingVerdict;
  note: string;
  evidence_refs_json: string;
  verified_by: string;
  created_at: string;
}

export class FindingRepository {
  constructor(private readonly db: DatabaseSync) {}

  insert(finding: FindingRecord): void {
    this.db
      .prepare(
        `INSERT INTO findings
          (id, task_id, title, summary, severity, vuln_class, goal_id, status,
           evidence_refs_json, fact_refs_json, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        finding.id,
        finding.taskId,
        finding.title,
        finding.summary,
        finding.severity,
        finding.vulnClass,
        finding.goalId,
        finding.status,
        JSON.stringify(finding.evidenceRefs),
        JSON.stringify(finding.factRefs),
        finding.revision,
        finding.createdAt,
        finding.updatedAt,
      );
  }

  get(id: string): FindingRecord | undefined {
    const row = this.db.prepare('SELECT * FROM findings WHERE id = ?').get(id) as
      | FindingRow
      | undefined;
    return row === undefined ? undefined : this.map(row);
  }

  list(taskId?: string, status?: FindingStatus): FindingRecord[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (taskId !== undefined) {
      clauses.push('task_id = ?');
      params.push(taskId);
    }
    if (status !== undefined) {
      clauses.push('status = ?');
      params.push(status);
    }
    const sql = `SELECT * FROM findings${clauses.length > 0 ? ` WHERE ${clauses.join(' AND ')}` : ''} ORDER BY rowid DESC`;
    const rows = this.db.prepare(sql).all(...params) as unknown as FindingRow[];
    return rows.map((row) => this.map(row));
  }

  updateStatus(
    id: string,
    status: FindingStatus,
    evidenceRefs: string[],
    updatedAt: string,
  ): FindingRecord | undefined {
    const result = this.db
      .prepare(
        `UPDATE findings
         SET status = ?, evidence_refs_json = ?, revision = revision + 1, updated_at = ?
         WHERE id = ? AND status = 'candidate'`,
      )
      .run(status, JSON.stringify(evidenceRefs), updatedAt, id);
    return result.changes === 0 ? undefined : this.get(id);
  }

  insertVerification(record: FindingVerificationRecord): void {
    this.db
      .prepare(
        `INSERT INTO finding_verifications
          (id, finding_id, task_id, verdict, note, evidence_refs_json, verified_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.findingId,
        record.taskId,
        record.verdict,
        record.note,
        JSON.stringify(record.evidenceRefs),
        record.verifiedBy,
        record.createdAt,
      );
  }

  listVerifications(findingId?: string): FindingVerificationRecord[] {
    const rows =
      findingId === undefined
        ? (this.db
            .prepare('SELECT * FROM finding_verifications ORDER BY rowid DESC')
            .all() as unknown as FindingVerificationRow[])
        : (this.db
            .prepare(
              'SELECT * FROM finding_verifications WHERE finding_id = ? ORDER BY rowid ASC',
            )
            .all(findingId) as unknown as FindingVerificationRow[]);
    return rows.map((row) => ({
      id: row.id,
      findingId: row.finding_id,
      taskId: row.task_id,
      verdict: row.verdict,
      note: row.note,
      evidenceRefs: parseJson<string[]>(row.evidence_refs_json),
      verifiedBy: row.verified_by,
      createdAt: row.created_at,
    }));
  }

  private map(row: FindingRow): FindingRecord {
    return {
      id: row.id,
      taskId: row.task_id,
      title: row.title,
      summary: row.summary,
      severity: row.severity,
      vulnClass: row.vuln_class,
      goalId: row.goal_id,
      status: row.status,
      evidenceRefs: parseJson<string[]>(row.evidence_refs_json),
      factRefs: parseJson<string[]>(row.fact_refs_json),
      revision: row.revision,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
