import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  BUDGET_UNITS,
  CHECKPOINT_ORIGINS,
  DomainValidationError,
  FACT_CONFIDENCES,
  FACT_SOURCES,
  applyIntentTransition,
  applyTaskTransition,
  normalizeAssetValue,
  normalizeEngagementInput,
  normalizeScopeUpdate,
  type AssetKind,
  type AssetRecord,
  type BudgetUnit,
  type CheckpointOrigin,
  type EngagementInput,
  type EngagementRecord,
  type EvidenceRecord,
  type FactConfidence,
  type FactRecord,
  type FactSource,
  type GoalRecord,
  type IntentAction,
  type IntentRecord,
  type JsonValue,
  type ScopeUpdateInput,
  type TaskAction,
  type TaskCheckpoint,
  type TaskKind,
  type TaskRecord,
  type WrapUpPhase,
  TASK_KINDS,
} from '@screwllum/core';
import { newId } from './ids.js';
import { presentTask } from './web-presenters.js';
import {
  BudgetRepository,
  CheckpointRepository,
  EngagementRepository,
  EvidenceRepository,
  FactRepository,
  TaskRuntimeRepository,
  TaskRepository,
} from './repositories.js';
import type {} from './contracts.js';

export interface CreateTaskInput {
  engagementId: string;
  title: string;
  description?: string;
  kind?: TaskKind;
  goals: Array<{ text: string; vulnClass?: string | null }>;
}

export interface TaskDetails {
  task: TaskRecord;
  goals: GoalRecord[];
  intents: IntentRecord[];
  facts: FactRecord[];
  lastCheckpoint: TaskCheckpoint | null;
  wrapup: {
    phase: WrapUpPhase;
    reason: string | null;
    startedAt: string | null;
    completedAt: string | null;
  } | null;
}

export interface CreateIntentInput {
  taskId: string;
  summary: string;
  priority?: number;
  dedupeKey?: string | null;
  /** Defaults to ready: there is no dependency graph in M1. */
  initialState?: 'pending' | 'ready';
}

export interface RegisterAssetInput {
  engagementId: string;
  kind: AssetKind;
  value: string;
  props?: Record<string, JsonValue>;
}

export interface RecordFactInput {
  taskId: string;
  intentId?: string | null;
  source: FactSource;
  confidence: FactConfidence;
  summary: string;
  detail?: string | null;
  evidenceRefs?: string[];
}

export interface RecordCheckpointInput {
  taskId: string;
  summary: string;
  nextSteps?: string[];
  openQuestions?: string[];
  origin?: CheckpointOrigin;
}

function nonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DomainValidationError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

/**
 * Engagement, Task, Goal, Intent and Asset state ownership. All writes that
 * combine a domain change with an audit Activity run in one SQLite transaction.
 */
export class EngagementService extends Service {
  private readonly engagements: EngagementRepository;
  private readonly tasks: TaskRepository;
  private readonly budgets: BudgetRepository;
  private readonly facts: FactRepository;
  private readonly evidence: EvidenceRepository;
  private readonly checkpoints: CheckpointRepository;
  private readonly runtimes: TaskRuntimeRepository;

  constructor(private readonly host: Context) {
    super(host, 'screwEngagement');
    const db = host.screwStore.database;
    this.engagements = new EngagementRepository(db);
    this.tasks = new TaskRepository(db);
    this.budgets = new BudgetRepository(db);
    this.facts = new FactRepository(db);
    this.evidence = new EvidenceRepository(db);
    this.checkpoints = new CheckpointRepository(db);
    this.runtimes = new TaskRuntimeRepository(db);
  }

  createEngagement(input: EngagementInput): EngagementRecord {
    const normalized = normalizeEngagementInput(input);
    const now = new Date().toISOString();
    const record: EngagementRecord = {
      id: newId('eng'),
      status: 'active',
      scopeVersion: 1,
      ...normalized,
      createdAt: now,
      updatedAt: now,
    };
    this.host.screwStore.transaction(() => {
      this.engagements.insert(record);
      this.host.screwStore.appendActivity({
        kind: 'engagement.created',
        actor: 'operator',
        message: `Engagement ${record.id} created.`,
        data: {
          engagementId: record.id,
          authorizationRef: record.authorizationRef,
          scopeVersion: record.scopeVersion,
          allowRules: record.allow.length,
          denyRules: record.deny.length,
        },
      });
    });
    return record;
  }

  updateEngagementScope(id: string, input: ScopeUpdateInput): EngagementRecord {
    const normalized = normalizeScopeUpdate(input);
    return this.host.screwStore.transaction(() => {
      const current = this.engagements.get(id);
      if (current === undefined) throw new Error(`Engagement not found: ${id}`);
      const nextVersion = current.scopeVersion + 1;
      const updatedAt = new Date().toISOString();
      this.engagements.updateScope(
        id,
        nextVersion,
        normalized.allow,
        normalized.deny,
        normalized.ports,
        updatedAt,
      );
      this.host.screwStore.appendActivity({
        kind: 'engagement.scope-updated',
        actor: 'operator',
        message: `Engagement ${id} scope version ${nextVersion} saved.`,
        data: { engagementId: id, fromVersion: current.scopeVersion, toVersion: nextVersion },
      });
      return this.engagements.get(id) as EngagementRecord;
    });
  }

  getEngagement(id: string): EngagementRecord | undefined {
    return this.engagements.get(id);
  }

  listEngagements(): EngagementRecord[] {
    return this.engagements.list();
  }

  createTask(input: CreateTaskInput): TaskDetails {
    const engagementId = nonEmpty(input.engagementId, 'engagementId');
    const title = nonEmpty(input.title, 'title');
    const kind: TaskKind = input.kind ?? 'general';
    if (!(TASK_KINDS as readonly string[]).includes(kind)) {
      throw new DomainValidationError(`Unknown task kind: ${String(kind)}`);
    }
    if (typeof input.description !== 'string' && input.description !== undefined) {
      throw new DomainValidationError('description must be a string');
    }
    if (!Array.isArray(input.goals) || input.goals.length === 0) {
      throw new DomainValidationError('A task must declare at least one goal');
    }
    const goals = input.goals.map((goal, index) => {
      if (typeof goal !== 'object' || goal === null) {
        throw new DomainValidationError(`goals[${index}] must be an object`);
      }
      const text = nonEmpty(goal.text, `goals[${index}].text`);
      let vulnClass: string | null = null;
      if (goal.vulnClass !== undefined && goal.vulnClass !== null) {
        vulnClass = nonEmpty(goal.vulnClass, `goals[${index}].vulnClass`);
      }
      return { text, vulnClass };
    });

    return this.host.screwStore.transaction(() => {
      const engagement = this.engagements.get(engagementId);
      if (engagement === undefined) throw new Error(`Engagement not found: ${engagementId}`);
      if (engagement.status !== 'active') {
        throw new Error(`Engagement ${engagementId} is ${engagement.status}; cannot create task`);
      }
      const now = new Date().toISOString();
      const task: TaskRecord = {
        id: newId('task'),
        engagementId,
        kind,
        title,
        description: input.description?.trim() ?? '',
        status: 'draft',
        revision: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.tasks.insertTask(task);

      const goalRecords: GoalRecord[] = goals.map((goal) => ({
        id: newId('goal'),
        taskId: task.id,
        text: goal.text,
        vulnClass: goal.vulnClass,
        status: 'open',
        createdAt: now,
        updatedAt: now,
      }));
      for (const goal of goalRecords) this.tasks.insertGoal(goal);

      for (const unit of BUDGET_UNITS) {
        const limit = engagement.budget[unit as BudgetUnit];
        if (limit !== undefined) {
          this.budgets.upsertAccount('task', task.id, unit as BudgetUnit, limit, now);
        }
      }

      this.host.screwStore.appendActivity({
        kind: 'task.created',
        actor: 'operator',
        taskId: task.id,
        message: `Task ${task.id} created for engagement ${engagementId}.`,
        data: { engagementId, goalCount: goalRecords.length },
      });
      return {
        task,
        goals: goalRecords,
        intents: [],
        facts: [],
        lastCheckpoint: null,
        wrapup: null,
      };
    });
  }

  getTask(id: string): TaskRecord | undefined {
    return this.tasks.getTask(id);
  }

  listTasks(engagementId?: string): TaskRecord[] {
    return this.tasks.listTasks(engagementId);
  }

  getTaskDetails(id: string): TaskDetails | undefined {
    const task = this.tasks.getTask(id);
    if (task === undefined) return undefined;
    const runtime = this.runtimes.get(id);
    return {
      task,
      goals: this.tasks.listGoals(id),
      intents: this.tasks.listIntents(id),
      facts: this.facts.list(id),
      lastCheckpoint: this.checkpoints.getLatest(id) ?? null,
      wrapup:
        runtime === undefined
          ? null
          : {
              phase: runtime.wrapupPhase,
              reason: runtime.wrapupReason,
              startedAt: runtime.wrapupStartedAt,
              completedAt: runtime.wrapupCompletedAt,
            },
    };
  }

  transitionTask(id: string, action: TaskAction, actor = 'operator'): TaskRecord {
    return this.host.screwStore.transaction(() => {
      const current = this.tasks.getTask(id);
      if (current === undefined) throw new Error(`Task not found: ${id}`);
      const nextStatus = applyTaskTransition(current.status, action);
      const updatedAt = new Date().toISOString();
      const updated = this.tasks.updateTaskStatus(id, nextStatus, current.revision, updatedAt);
      if (updated === undefined) throw new Error(`Concurrent modification of task ${id}`);
      this.host.screwStore.appendActivity({
        kind: 'task.status-changed',
        actor,
        taskId: id,
        message: `Task ${id}: ${current.status} -> ${nextStatus} (${action}).`,
        data: { from: current.status, to: nextStatus, action },
      });
      const events = this.host.get('screwEvents') as
        | {
            append(event: {
              type: string;
              sessionId?: string | null;
              taskId?: string | null;
              payload: import('@screwllum/core').JsonValue;
            }): unknown;
          }
        | undefined;
      if (events !== undefined) {
        const sessionRow = this.host.screwStore.database
          .prepare('SELECT session_id FROM chat_session_tasks WHERE task_id = ?')
          .get(id) as { session_id: string } | undefined;
        if (sessionRow !== undefined) {
          const taskRow = this.host.screwStore.database
            .prepare('SELECT * FROM tasks WHERE id = ?')
            .get(id) as unknown as import('./web-presenters.js').TaskRowForView;
          events.append({
            type: 'task.updated',
            sessionId: sessionRow.session_id,
            taskId: id,
            payload: presentTask(this.host.screwStore.database, taskRow) as never,
          });
        }
      }
      // The Web task supervisor must also pick up a start/resume initiated by
      // the Operator chat tools, not just the REST command path. CLI does not
      // load screwWebM4 and keeps its existing synchronous task_run behavior.
      (this.host.get('screwWebM4') as
        | { onTaskTransition?: (taskId: string, action: string) => void }
        | undefined)?.onTaskTransition?.(id, action);
      (this.host.get('screwWebM3') as
        | { onTaskTransition?: (taskId: string, action: string, actor: string) => void }
        | undefined)?.onTaskTransition?.(id, action, actor);
      return updated;
    });
  }

  closeTask(id: string, result: 'completed' | 'failed' | 'cancelled'): TaskRecord {
    return this.host.screwStore.transaction(() => {
      const current = this.tasks.getTask(id);
      if (current === undefined) throw new Error(`Task not found: ${id}`);
      if (result === 'cancelled') {
        this.transitionTask(id, 'cancel');
        return this.tasks.getTask(id) as TaskRecord;
      }
      if (current.status !== 'closing') this.transitionTask(id, 'beginClosing');
      this.transitionTask(id, result === 'completed' ? 'complete' : 'fail');
      return this.tasks.getTask(id) as TaskRecord;
    });
  }

  createIntent(input: CreateIntentInput): IntentRecord {
    const taskId = nonEmpty(input.taskId, 'taskId');
    const summary = nonEmpty(input.summary, 'summary');
    if (
      input.priority !== undefined &&
      (typeof input.priority !== 'number' || !Number.isInteger(input.priority))
    ) {
      throw new DomainValidationError('priority must be an integer');
    }
    let dedupeKey: string | null = null;
    if (input.dedupeKey !== undefined && input.dedupeKey !== null) {
      dedupeKey = nonEmpty(input.dedupeKey, 'dedupeKey');
    }
    const initialState = input.initialState ?? 'ready';
    if (initialState !== 'pending' && initialState !== 'ready') {
      throw new DomainValidationError(`Unknown initial intent state "${String(initialState)}"`);
    }

    return this.host.screwStore.transaction(() => {
      const task = this.tasks.getTask(taskId);
      if (task === undefined) throw new Error(`Task not found: ${taskId}`);
      if (task.status !== 'active') {
        throw new Error(`Task ${taskId} is ${task.status}; intents require an active task`);
      }
      const now = new Date().toISOString();
      const intent: IntentRecord = {
        id: newId('intent'),
        taskId,
        summary,
        status: initialState,
        priority: input.priority ?? 0,
        dedupeKey,
        revision: 0,
        createdAt: now,
        updatedAt: now,
      };
      this.tasks.insertIntent(intent);
      const runtimeRow = this.host.screwStore.database
        .prepare('SELECT planner_round FROM task_runtime WHERE task_id = ?')
        .get(taskId) as { planner_round: number } | undefined;
      this.host.screwStore.database
        .prepare('UPDATE intents SET node_id = ?, "round" = ? WHERE id = ?')
        .run('node-planner', Math.max(1, runtimeRow?.planner_round ?? 1), intent.id);
      this.host.screwStore.appendActivity({
        kind: 'intent.created',
        actor: 'operator',
        taskId,
        message: `Intent ${intent.id} created.`,
        data: { intentId: intent.id, initialState },
      });
      (this.host.get('screwWebM4') as
        | { emitIntentUpdated?: (intentId: string, workerId?: string) => void }
        | undefined)?.emitIntentUpdated?.(intent.id);
      return intent;
    });
  }

  listIntents(taskId: string): IntentRecord[] {
    return this.tasks.listIntents(taskId);
  }

  transitionIntent(id: string, action: IntentAction): IntentRecord {
    return this.host.screwStore.transaction(() => {
      const current = this.tasks.getIntent(id);
      if (current === undefined) throw new Error(`Intent not found: ${id}`);
      const nextStatus = applyIntentTransition(current.status, action);
      const updatedAt = new Date().toISOString();
      const updated = this.tasks.updateIntentStatus(
        id,
        nextStatus,
        current.revision,
        updatedAt,
      );
      if (updated === undefined) throw new Error(`Concurrent modification of intent ${id}`);
      this.host.screwStore.appendActivity({
        kind: 'intent.status-changed',
        actor: 'operator',
        taskId: current.taskId,
        message: `Intent ${id}: ${current.status} -> ${nextStatus} (${action}).`,
        data: { intentId: id, from: current.status, to: nextStatus, action },
      });
      (this.host.get('screwWebM4') as
        | { emitIntentUpdated?: (intentId: string, workerId?: string) => void }
        | undefined)?.emitIntentUpdated?.(updated.id);
      return updated;
    });
  }

  registerAsset(input: RegisterAssetInput): AssetRecord {
    const engagementId = nonEmpty(input.engagementId, 'engagementId');
    const kind = input.kind;
    if (typeof input.value !== 'string') {
      throw new DomainValidationError('asset value must be a string');
    }
    if (
      input.props !== undefined &&
      (typeof input.props !== 'object' || input.props === null || Array.isArray(input.props))
    ) {
      throw new DomainValidationError('asset props must be an object when provided');
    }
    const canonicalValue = normalizeAssetValue(kind, input.value);
    const props = input.props ?? {};
    return this.host.screwStore.transaction(() => {
      const engagement = this.engagements.get(engagementId);
      if (engagement === undefined) throw new Error(`Engagement not found: ${engagementId}`);
      const asset: AssetRecord = {
        id: newId('asset'),
        engagementId,
        kind,
        canonicalValue,
        props,
        createdAt: new Date().toISOString(),
      };
      const stored = this.tasks.upsertAsset(asset);
      if (stored.id === asset.id) {
        this.host.screwStore.appendActivity({
          kind: 'asset.registered',
          actor: 'operator',
          message: `Asset ${stored.id} registered (${kind}).`,
          data: { engagementId, assetId: stored.id, kind },
        });
      }
      return stored;
    });
  }

  listAssets(engagementId: string): AssetRecord[] {
    return this.tasks.listAssets(engagementId);
  }

  recordFact(input: RecordFactInput): FactRecord {
    const taskId = nonEmpty(input.taskId, 'taskId');
    const summary = nonEmpty(input.summary, 'summary');
    if (!(FACT_SOURCES as readonly string[]).includes(input.source)) {
      throw new DomainValidationError(`Unknown fact source "${String(input.source)}"`);
    }
    if (!(FACT_CONFIDENCES as readonly string[]).includes(input.confidence)) {
      throw new DomainValidationError(`Unknown fact confidence "${String(input.confidence)}"`);
    }
    if (input.detail !== undefined && input.detail !== null && typeof input.detail !== 'string') {
      throw new DomainValidationError('detail must be a string or null');
    }
    if (input.evidenceRefs !== undefined && !Array.isArray(input.evidenceRefs)) {
      throw new DomainValidationError('evidenceRefs must be an array');
    }
    const evidenceRefs = [...new Set(input.evidenceRefs ?? [])];
    for (const evidenceId of evidenceRefs) {
      if (typeof evidenceId !== 'string' || evidenceId.trim() === '') {
        throw new DomainValidationError('evidenceRefs must contain non-empty strings');
      }
    }
    const requiresEvidence = input.source === 'target_response' || input.source === 'tool_output';
    if (requiresEvidence && input.confidence !== 'observed') {
      throw new DomainValidationError(
        `Fact source "${input.source}" must use confidence "observed"`,
      );
    }
    if (requiresEvidence && evidenceRefs.length === 0) {
      throw new DomainValidationError(
        `Fact source "${input.source}" requires at least one evidence reference`,
      );
    }
    if (input.source === 'inference' && input.confidence !== 'inferred') {
      throw new DomainValidationError('Fact source "inference" requires confidence "inferred"');
    }
    return this.host.screwStore.transaction(() => {
      const task = this.tasks.getTask(taskId);
      if (task === undefined) throw new Error(`Task not found: ${taskId}`);
      if (input.intentId !== undefined && input.intentId !== null) {
        const intent = this.tasks.getIntent(input.intentId);
        if (intent === undefined || intent.taskId !== taskId) {
          throw new DomainValidationError(
            `Intent ${input.intentId} does not belong to task ${taskId}`,
          );
        }
      }
      for (const evidenceId of evidenceRefs) {
        const record: EvidenceRecord | undefined = this.evidence.get(evidenceId);
        if (record === undefined || record.taskId !== taskId) {
          throw new DomainValidationError(
            `Evidence ${evidenceId} is not available for task ${taskId}`,
          );
        }
      }
      const fact: FactRecord = {
        id: newId('fact'),
        taskId,
        intentId: input.intentId ?? null,
        source: input.source,
        confidence: input.confidence,
        summary,
        detail: input.detail ?? null,
        evidenceRefs,
        createdAt: new Date().toISOString(),
      };
      this.facts.insert(fact);
      const placement =
        fact.intentId === null
          ? undefined
          : (this.host.screwStore.database
              .prepare('SELECT node_id, "round" FROM intents WHERE id = ?')
              .get(fact.intentId) as { node_id: string | null; round: number } | undefined);
      const runtimeRow = this.host.screwStore.database
        .prepare('SELECT planner_round FROM task_runtime WHERE task_id = ?')
        .get(taskId) as { planner_round: number } | undefined;
      this.host.screwStore.database
        .prepare('UPDATE facts SET node_id = ?, "round" = ? WHERE id = ?')
        .run(
          placement?.node_id ?? 'node-planner',
          placement?.round ?? Math.max(1, runtimeRow?.planner_round ?? 1),
          fact.id,
        );
      this.host.screwStore.appendActivity({
        kind: 'fact.recorded',
        actor: 'agent',
        taskId,
        message: fact.summary,
        data: {
          factId: fact.id,
          intentId: fact.intentId,
          source: fact.source,
          confidence: fact.confidence,
        },
      });
      (this.host.get('screwWebM4') as
        | { emitFactCreated?: (factId: string) => void }
        | undefined)?.emitFactCreated?.(fact.id);
      return fact;
    });
  }

  recordCheckpoint(input: RecordCheckpointInput): TaskCheckpoint {
    const taskId = nonEmpty(input.taskId, 'taskId');
    const summary = nonEmpty(input.summary, 'summary');
    if (summary.length > 2_000) {
      throw new DomainValidationError('checkpoint summary must be at most 2000 characters');
    }
    const normalizeList = (value: unknown, field: string): string[] => {
      if (value === undefined) return [];
      if (!Array.isArray(value)) throw new DomainValidationError(`${field} must be an array`);
      if (value.length > 8) throw new DomainValidationError(`${field} may contain at most 8 items`);
      return value.map((item, index) => {
        const text = nonEmpty(item, `${field}[${index}]`);
        if (text.length > 500) {
          throw new DomainValidationError(`${field}[${index}] must be at most 500 characters`);
        }
        return text;
      });
    };
    const nextSteps = normalizeList(input.nextSteps, 'nextSteps');
    const openQuestions = normalizeList(input.openQuestions, 'openQuestions');
    const origin: CheckpointOrigin = input.origin ?? 'planner';
    if (!(CHECKPOINT_ORIGINS as readonly string[]).includes(origin)) {
      throw new DomainValidationError(`Unknown checkpoint origin "${String(origin)}"`);
    }
    return this.host.screwStore.transaction(() => {
      const task = this.tasks.getTask(taskId);
      if (task === undefined) throw new Error(`Task not found: ${taskId}`);
      const checkpoint: TaskCheckpoint = {
        id: newId('cp'),
        taskId,
        summary,
        nextSteps,
        openQuestions,
        origin,
        createdAt: new Date().toISOString(),
      };
      this.checkpoints.insert(checkpoint);
      this.host.screwStore.appendActivity({
        kind: 'wrapup.checkpoint-recorded',
        actor: origin === 'planner' ? 'planner' : 'engine',
        taskId,
        message: `Task ${taskId} checkpoint ${checkpoint.id} recorded (${origin}).`,
        data: {
          checkpointId: checkpoint.id,
          origin,
          nextStepCount: nextSteps.length,
          openQuestionCount: openQuestions.length,
        },
      });
      return checkpoint;
    });
  }

  getLatestCheckpoint(taskId: string): TaskCheckpoint | undefined {
    return this.checkpoints.getLatest(taskId);
  }
}

export const EngagementPlugin: Plugin.Object<undefined> = {
  name: 'screw-engagement',
  inject: ['screwStore'],
  apply(ctx: Context): void {
    new EngagementService(ctx);
  },
};
