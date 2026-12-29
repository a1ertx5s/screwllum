import { randomUUID } from 'node:crypto';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  FACT_CONFIDENCES,
  FINDING_SEVERITIES,
  type AgentRunEvent,
  type AgentBuiltinToolGate,
  type AgentRunHandle,
  type AgentRunOptions,
  type AgentRunRequest,
  type AgentRunResult,
  type AgentToolCall,
  type AgentToolHandler,
  type AgentToolResult,
  type AgentToolSpec,
  type BudgetReservation,
  type FactConfidence,
  type FactSource,
  type FindingSeverity,
  type JsonObject,
  type JsonValue,
  type TaskCheckpoint,
  type TaskRecord,
  type TaskStatus,
} from '@screwllum/core';
import { newId } from './ids.js';
import {
  TaskRepository,
  TaskRuntimeRepository,
  type ClaimedIntent,
} from './repositories.js';
import type {} from './contracts.js';

export interface EngineRunInput extends Omit<AgentRunRequest, 'runId'> {
  runId?: string;
  taskId?: string;
  toolHandler?: AgentToolHandler;
}

export interface EngineRunTaskOptions {
  maxSteps?: number;
  leaseMs?: number;
  signal?: AbortSignal;
  /** Maximum concurrently running Worker sessions for this task run. */
  maxWorkers?: number;
}

export interface EngineRunTaskResult {
  taskId: string;
  status: TaskStatus;
  reason: string;
  steps: number;
}

interface PlannerOutcome {
  added: number;
  error?: string;
  noWorkReason?: string;
}

type ScheduledWorkerResult =
  | {
      slot: number;
      workerId: string;
      claimed: ClaimedIntent;
      ok: true;
      outcome: { budgetBlocked: boolean };
    }
  | {
      slot: number;
      workerId: string;
      claimed: ClaimedIntent;
      ok: false;
      error: unknown;
    };

const WRAPUP_RESERVE_TURNS = 1;
const WRAPUP_MAX_FACTS = 8;
const WRAPUP_MAX_MS = 60_000;
const DEFAULT_MAX_WORKERS = 3;
const MAX_WORKERS = 8;

const PLANNER_CHECKPOINT_TOOL: AgentToolSpec = {
  name: 'screw_record_checkpoint',
  label: 'Record wrap-up checkpoint',
  description:
    'Record the single wrap-up checkpoint. Summarize only persisted facts and open directions. Do not request new probes.',
  parameters: {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      nextSteps: { type: 'array', items: { type: 'string' } },
      openQuestions: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary'],
    additionalProperties: false,
  },
};

const PLANNER_WRAPUP_SYSTEM_PROMPT = `You are the wrap-up Planner inside Screwllum, an authorized security testing system.
Do not probe targets and do not add new exploration intents. Read the persisted facts, intent
statuses and the previous checkpoint. Call screw_record_checkpoint exactly once with a concise
summary of what was learned, the next steps worth taking if the operator extends the budget,
and any open questions. Only state conclusions supported by persisted facts or explicitly mark
them as hypotheses. If there is no useful direction, still record a short truthful checkpoint.`;

const PLANNER_ADD_INTENTS_TOOL: AgentToolSpec = {
  name: 'screw_add_intents',
  label: 'Add exploration intents',
  description:
    'Add one to four concrete exploration intents. Omit this call when there is no genuinely new, uncovered direction.',
  parameters: {
    type: 'object',
    properties: {
      intents: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          properties: {
            summary: { type: 'string' },
            priority: { type: 'integer' },
            dedupeKey: { type: 'string' },
          },
          required: ['summary'],
          additionalProperties: false,
        },
      },
    },
    required: ['intents'],
    additionalProperties: false,
  },
};

const WORKER_FACT_SOURCES = ['target_response', 'tool_output', 'inference'] as const;

const WORKER_RECORD_FACT_TOOL: AgentToolSpec = {
  name: 'record_fact',
  label: 'Record fact',
  description:
    'Record one fact from this intent. Observations (target_response, tool_output) require at least one evidenceRefs id from this task and confidence "observed". Pure inference must use source "inference" and confidence "inferred". Cite only evidence ids actually returned by tools.',
  parameters: {
    type: 'object',
    properties: {
      summary: { type: 'string' },
      detail: { type: 'string' },
      source: { type: 'string', enum: [...WORKER_FACT_SOURCES] },
      confidence: { type: 'string', enum: [...FACT_CONFIDENCES] },
      evidenceRefs: { type: 'array', items: { type: 'string' } },
    },
    required: ['summary', 'source', 'confidence'],
    additionalProperties: false,
  },
};

const WORKER_REPORT_FINDING_TOOL: AgentToolSpec = {
  name: 'report_finding',
  label: 'Report finding candidate',
  description:
    'Propose one finding candidate from concrete, reproduced evidence. This only creates a candidate; an operator or verifier must explicitly verify or reject it. Supply existing evidenceRefs from this task and optional factRefs/goalId. Do not mark a finding verified yourself.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      summary: { type: 'string' },
      severity: { type: 'string', enum: [...FINDING_SEVERITIES] },
      vulnClass: { type: 'string' },
      goalId: { type: 'string' },
      evidenceRefs: { type: 'array', items: { type: 'string' } },
      factRefs: { type: 'array', items: { type: 'string' } },
    },
    required: ['title', 'summary', 'severity', 'evidenceRefs'],
    additionalProperties: false,
  },
};

const WORKER_SYSTEM_PROMPT = `You are the Worker inside Screwllum, an authorized security testing system.
Complete exactly the single intent in the prompt. Do not invent observations or evidence.
Use only the provided tools. When you have observed something useful, persist it with record_fact
and include only evidence ids returned by tools. A target_response or tool_output fact must cite
evidence; if there is no evidence, only source "inference" with confidence "inferred" is allowed.
When you have a concrete, evidence-reproducible vulnerability, call report_finding with its
evidenceRefs to create a candidate. A candidate is not a verified finding; never claim that
the operator or an independent verifier has approved it.
Do not perform actions outside the authorized scope.
When the intent is complete, stop without further tool calls.
If a tool returns budget_exhausted, do not probe again: use record_fact for observations you
already captured with existing evidenceRefs, then finish.`;

const PLANNER_SYSTEM_PROMPT = `You are the Planner inside Screwllum, an authorized security testing system.
You never execute tools or probe targets. Read the snapshot and add only genuinely new, concrete,
uncovered exploration intents by calling screw_add_intents once (never more than the snapshot's
budget.maxNewIntents). Do not duplicate
pending, ready or running intents. If there is no new direction, do not call any tool.
Respect the engagement scope and risk policy at all times.`;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function summarizeActivityEvent(event: AgentRunEvent): JsonObject {
  const data: JsonObject = { eventType: event.type };
  if (event.message !== undefined) data.message = event.message;
  if (event.usage !== undefined) data.usage = event.usage as unknown as JsonObject;
  if (event.data !== undefined) data.data = event.data;
  return data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Engine services: foreground, database-backed drive loop with single-flight
 * Planner rounds and bounded concurrent Worker sessions (default 3, max 8 per
 * Task). Planner and wrap-up are barriers between Worker batches. It
 * deliberately pauses for operator attention on no-work or budget exhaustion
 * instead of spinning. Planner/Worker cognition still runs through the
 * injected screwPi runtime and never touches SQLite directly.
 */
export class EngineService extends Service {
  private readonly tasks: TaskRepository;
  private readonly runtimes: TaskRuntimeRepository;
  private readonly runningTasks = new Set<string>();

  constructor(private readonly host: Context) {
    super(host, 'screwEngine');
    const db = host.screwStore.database;
    this.tasks = new TaskRepository(db);
    this.runtimes = new TaskRuntimeRepository(db);
  }

  private runWithModel(
    taskId: string | undefined,
    request: AgentRunRequest,
    handler: AgentToolHandler,
    options?: AgentRunOptions,
  ): AgentRunHandle {
    const { role } = request;
    if (request.model === undefined && (role === 'planner' || role === 'worker')) {
      const web = this.host.get('screwWebM4') as Context['screwWebM4'] | undefined;
      const model = web?.roleModel(role, taskId);
      if (model !== undefined) request = { ...request, model };
    }
    return this.host.screwPi.run(request, handler, options);
  }

  async runRole(input: EngineRunInput): Promise<AgentRunResult> {
    const runId = input.runId ?? randomUUID();
    const { toolHandler, taskId, runId: _ignoredRunId, ...rest } = input;
    const request: AgentRunRequest = { ...rest, runId };
    const handler: AgentToolHandler =
      toolHandler ??
      ((call) => ({
        content: `M0 has no tool implementation registered for "${call.name}".`,
        isError: true,
      }));

    this.host.screwStore.appendActivity({
      kind: 'run.requested',
      actor: 'engine',
      taskId: taskId ?? null,
      message: `Run ${runId} requested for role "${request.role}".`,
      data: { runId, role: request.role, toolCount: request.tools.length },
    });

    let handle: AgentRunHandle | undefined;
    try {
      handle = this.runWithModel(taskId, request, handler);
      for await (const event of handle.events) {
        this.host.screwStore.appendActivity({
          kind: `agent.${event.type}`,
          actor: 'agent',
          taskId: taskId ?? null,
          message: event.message ?? `Agent ${event.type} event for run ${runId}.`,
          data: summarizeActivityEvent(event),
        });
      }
      const result = await handle.completed;
      this.host.screwStore.appendActivity({
        kind: 'run.finished',
        actor: 'engine',
        taskId: taskId ?? null,
        message: `Run ${runId} finished with status "${result.status}".`,
        data: {
          runId,
          status: result.status,
          ...(result.error === undefined ? {} : { error: result.error }),
        },
      });
      return result;
    } catch (error) {
      const message = errorMessage(error);
      const result: AgentRunResult = { runId, status: 'failed', error: message };
      this.host.screwStore.appendActivity({
        kind: 'run.finished',
        actor: 'engine',
        taskId: taskId ?? null,
        message: `Run ${runId} failed in the engine: ${message}`,
        data: { runId, status: result.status, error: message },
      });
      return result;
    }
  }

  /**
   * Bounded concurrent drive loop. Up to maxWorkers ready intents run in
   * separate Pi Worker sessions. Planner rounds and wrap-up are barriers: they
   * only run when no Worker is active, and runTask never returns while a
   * launched Worker is still unsettled.
   */
  async runTask(
    taskId: string,
    options: EngineRunTaskOptions = {},
  ): Promise<EngineRunTaskResult> {
    const maxWorkers = options.maxWorkers ?? DEFAULT_MAX_WORKERS;
    if (!Number.isInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > MAX_WORKERS) {
      throw new Error(`maxWorkers must be an integer between 1 and ${MAX_WORKERS}`);
    }
    if (this.runningTasks.has(taskId)) {
      throw new Error(`Task ${taskId} is already running in this engine`);
    }
    this.runningTasks.add(taskId);
    const maxSteps = options.maxSteps ?? 100;
    const leaseMs = options.leaseMs ?? 60_000;
    let steps = 0;

    try {
      await this.recoverOrphanedRunningIntents(taskId);
      const active = new Map<number, Promise<ScheduledWorkerResult>>();
      let aborted = false;
      let stopLaunching = false;
      let stopWrapupReason: string | undefined;
      let hasWorkerError = false;
      let workerError: unknown;

      while (true) {
        if (options.signal?.aborted === true) aborted = true;
        const task = this.tasks.getTask(taskId);
        if (task === undefined) throw new Error(`Task not found: ${taskId}`);

        // Fill free Worker slots. Claims and turn reservations happen in the
        // scheduler, synchronously, so concurrent Workers cannot oversubscribe.
        if (
          !aborted &&
          !stopLaunching &&
          !hasWorkerError &&
          task.status === 'active'
        ) {
          while (active.size < maxWorkers && steps < maxSteps) {
            if (options.signal?.aborted === true) {
              aborted = true;
              break;
            }
            const available = this.remainingBudget(taskId);
            // Keep one turn untouched for the final wrap-up Planner.
            if (
              available.toolCalls < 1 ||
              available.turns - WRAPUP_RESERVE_TURNS < 1
            ) {
              break;
            }
            const turnBudget = this.host.screwBudget.reserve(
              { kind: 'task', id: taskId },
              { turns: 1 },
            );
            if (!turnBudget.ok) break;

            let slot = 1;
            while (active.has(slot)) slot += 1;
            const workerId = `worker-${slot}`;
            const now = new Date().toISOString();
            const claimed = this.host.screwStore.transaction(() => {
              const found = this.tasks.claimNextReadyIntent(
                taskId,
                workerId,
                newId('claim'),
                now,
                new Date(Date.now() + leaseMs).toISOString(),
              );
              if (found !== undefined) {
                (this.host.get('screwWebM4') as
                  | { emitIntentUpdated?: (intentId: string, workerId?: string) => void }
                  | undefined)?.emitIntentUpdated?.(found.intent.id, workerId);
              }
              return found;
            });
            if (claimed === undefined) {
              // No ready Intent: return the turn reservation and let the
              // scheduler decide whether to run the Planner or wrap up.
              this.host.screwBudget.release(turnBudget.reservation.id);
              break;
            }

            steps += 1;
            const promise = this.runWorkerIntent(
              task,
              claimed,
              workerId,
              turnBudget.reservation,
              options.signal,
            ).then<ScheduledWorkerResult, ScheduledWorkerResult>(
              (outcome) => ({ slot, workerId, claimed, ok: true, outcome }),
              (error: unknown) => ({ slot, workerId, claimed, ok: false, error }),
            );
            active.set(slot, promise);
            this.host.screwStore.appendActivity({
              kind: 'worker.started',
              actor: 'engine',
              taskId,
              message: `Worker ${workerId} started intent ${claimed.intent.id}.`,
              data: {
                workerId,
                intentId: claimed.intent.id,
                runId: `worker:${claimed.intent.id}:${claimed.intent.revision}`,
              },
            });
            (this.host.get('screwWebM4') as
              | { onWorkerStarted(taskId: string, workerId: string, summary: string): void }
              | undefined)?.onWorkerStarted(taskId, workerId, claimed.intent.summary);
          }
        }

        if (active.size > 0) {
          const settled = await Promise.race(active.values());
          active.delete(settled.slot);
          (this.host.get('screwWebM4') as
            | { onWorkerFinished(taskId: string, workerId: string, ok: boolean): void }
            | undefined)?.onWorkerFinished(
              taskId,
              settled.workerId,
              settled.ok && (settled.ok ? settled.outcome.budgetBlocked !== true : false),
            );
          if (!settled.ok) {
            if (!hasWorkerError) {
              workerError = settled.error;
              hasWorkerError = true;
            }
            stopLaunching = true;
          } else if (settled.outcome.budgetBlocked) {
            stopLaunching = true;
            stopWrapupReason ??= 'tool-budget-exhausted';
          }
          continue;
        }

        if (hasWorkerError) throw workerError;
        if (aborted || options.signal?.aborted === true) {
          return {
            taskId,
            status: this.currentTaskStatus(taskId),
            reason: 'aborted',
            steps,
          };
        }
        const current = this.tasks.getTask(taskId);
        if (current === undefined) throw new Error(`Task not found: ${taskId}`);
        if (current.status !== 'active') {
          return { taskId, status: current.status, reason: 'task-not-active', steps };
        }
        if (stopWrapupReason !== undefined) {
          return await this.enterWrapupOrStop(
            current,
            stopWrapupReason,
            steps,
            options.signal,
            'budget-insufficient',
          );
        }
        if (steps >= maxSteps) {
          return { taskId, status: current.status, reason: 'max-steps-reached', steps };
        }

        const now = new Date().toISOString();
        this.runtimes.ensure(taskId, now);
        const runtime = this.runtimes.get(taskId);
        if (runtime?.wrapupPhase === 'wrapup_pending') {
          return await this.runWrapUpPlanner(
            current,
            runtime.wrapupReason ?? 'wrapup-pending',
            steps,
            options.signal,
          );
        }
        if (
          runtime?.wrapupPhase === 'wrapup_done' ||
          runtime?.wrapupPhase === 'stop_without_wrapup'
        ) {
          const reason =
            runtime.wrapupPhase === 'wrapup_done' ? 'wrapup-complete' : 'budget-insufficient';
          const paused = this.pauseForAttention(taskId, reason, steps);
          return { taskId, status: paused.status, reason, steps };
        }

        const available = this.remainingBudget(taskId);
        const normalTurns = available.turns - WRAPUP_RESERVE_TURNS;
        if (normalTurns < 1 || available.toolCalls < 1) {
          return await this.enterWrapupOrStop(
            current,
            available.toolCalls < 1 ? 'tool-budget-exhausted' : 'turns-reserve-only',
            steps,
            options.signal,
            'budget-insufficient-for-planner',
          );
        }
        if (normalTurns < 2) {
          return await this.enterWrapupOrStop(
            current,
            'turns-reserve-only',
            steps,
            options.signal,
            'budget-insufficient-for-planner',
          );
        }

        steps += 1;
        const outcome = await this.runPlannerRound(current, options.signal);
        (this.host.get('screwWebM4') as
          | { onPlannerFinished(taskId: string, added: number, error?: string): void }
          | undefined)?.onPlannerFinished(taskId, outcome.added, outcome.error);
        if (outcome.added > 0) continue;
        if (outcome.error !== undefined) {
          return {
            taskId,
            status: this.currentTaskStatus(taskId),
            reason: `planner-failed:${outcome.error}`,
            steps,
          };
        }
        const reason = outcome.noWorkReason ?? 'planner-no-new-intents';
        const paused = this.pauseForAttention(taskId, reason, steps);
        return { taskId, status: paused.status, reason, steps };
      }
    } finally {
      this.runningTasks.delete(taskId);
      try {
        (this.host.get('screwWebM4') as
          | { onRunFinished(taskId: string, status: TaskStatus, reason: string): void }
          | undefined)?.onRunFinished(taskId, this.currentTaskStatus(taskId), 'loop-ended');
      } catch {
        // Projection hooks must never mask an engine result.
      }
    }
  }

  private currentTaskStatus(taskId: string): TaskStatus {
    return this.tasks.getTask(taskId)?.status ?? 'cancelled';
  }

  private remainingBudget(taskId: string): { turns: number; toolCalls: number } {
    const balances = this.host.screwBudget.getBalances({ kind: 'task', id: taskId });
    const available = (unit: 'turns' | 'toolCalls'): number =>
      balances.find((balance) => balance.unit === unit)?.available ?? 0;
    return { turns: available('turns'), toolCalls: available('toolCalls') };
  }

  private pauseForAttention(taskId: string, reason: string, steps: number): TaskRecord {
    const task = this.tasks.getTask(taskId);
    if (task === undefined) throw new Error(`Task not found: ${taskId}`);
    if (task.status !== 'active') return task;
    const updated = this.host.screwEngagement.transitionTask(taskId, 'pause', 'engine');
    this.host.screwStore.appendActivity({
      kind: 'engine.waiting',
      actor: 'engine',
      taskId,
      message: `Engine paused for operator attention: ${reason}`,
      data: { reason, steps },
    });
    return updated;
  }

  private async enterWrapupOrStop(
    task: TaskRecord,
    reason: string,
    steps: number,
    signal: AbortSignal | undefined,
    fallbackReason: string,
  ): Promise<EngineRunTaskResult> {
    const details = this.host.screwEngagement.getTaskDetails(task.id);
    const hasHistory =
      details !== undefined && (details.intents.length > 0 || details.facts.length > 0);
    const available = this.remainingBudget(task.id);
    const canWrapUp = hasHistory && available.turns >= WRAPUP_RESERVE_TURNS;

    if (!canWrapUp) {
      const effectiveReason = hasHistory ? 'wrapup-unavailable' : fallbackReason;
      this.runtimes.stopWithoutWrapup(task.id, effectiveReason, new Date().toISOString());
      this.host.screwStore.appendActivity({
        kind: 'wrapup.unavailable',
        actor: 'engine',
        taskId: task.id,
        message: `Task ${task.id} could not run a wrap-up: ${effectiveReason}.`,
        data: { reason: effectiveReason },
      });
      const paused = this.pauseForAttention(task.id, effectiveReason, steps);
      return { taskId: task.id, status: paused.status, reason: effectiveReason, steps };
    }

    this.runtimes.beginWrapup(task.id, reason, new Date().toISOString());
    this.host.screwStore.appendActivity({
      kind: 'wrapup.started',
      actor: 'engine',
      taskId: task.id,
      message: `Task ${task.id} entering wrap-up: ${reason}.`,
      data: { reason, steps },
    });
    return await this.runWrapUpPlanner(task, reason, steps, signal);
  }

  private parseCheckpointList(value: unknown, field: string): string[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new Error(`${field} must be an array of strings`);
    }
    if (value.length > 8) throw new Error(`${field} may contain at most 8 items`);
    return value.map((item, index) => {
      const text = (item as string).trim();
      if (text === '' || text.length > 500) {
        throw new Error(`${field}[${index}] must be a non-empty string of at most 500 characters`);
      }
      return text;
    });
  }

  private async runWrapUpPlanner(
    task: TaskRecord,
    reason: string,
    steps: number,
    signal?: AbortSignal,
  ): Promise<EngineRunTaskResult> {
    const now = new Date().toISOString();
    const turnBudget = this.host.screwBudget.reserve(
      { kind: 'task', id: task.id },
      { turns: 1 },
    );
    if (!turnBudget.ok) {
      this.runtimes.stopWithoutWrapup(task.id, 'wrapup-turn-unavailable', now);
      const paused = this.pauseForAttention(task.id, 'wrapup-unavailable', steps);
      return { taskId: task.id, status: paused.status, reason: 'wrapup-unavailable', steps };
    }

    const details = this.host.screwEngagement.getTaskDetails(task.id);
    if (details === undefined) throw new Error(`Task not found: ${task.id}`);
    const snapshot = {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
      },
      wrapupReason: reason,
      budget: this.remainingBudget(task.id),
      goals: details.goals.map((goal) => ({ id: goal.id, text: goal.text, status: goal.status })),
      intents: details.intents.map((intent) => ({
        id: intent.id,
        summary: intent.summary,
        status: intent.status,
      })),
      recentFacts: details.facts.slice(-20).map((fact) => ({
        id: fact.id,
        summary: fact.summary,
        detail: fact.detail,
        source: fact.source,
        confidence: fact.confidence,
        evidenceRefs: fact.evidenceRefs,
      })),
      lastCheckpoint: details.lastCheckpoint,
    };

    let recorded: TaskCheckpoint | undefined;
    const handler: AgentToolHandler = (call) => {
      if (call.name !== PLANNER_CHECKPOINT_TOOL.name) {
        return { content: `Unknown wrap-up tool: ${call.name}`, isError: true };
      }
      if (recorded !== undefined) {
        return { content: 'A checkpoint was already recorded for this wrap-up.', isError: true };
      }
      const args = call.arguments;
      if (typeof args.summary !== 'string' || args.summary.trim() === '') {
        return { content: 'screw_record_checkpoint requires a non-empty summary.', isError: true };
      }
      let nextSteps: string[];
      let openQuestions: string[];
      try {
        nextSteps = this.parseCheckpointList(args.nextSteps, 'nextSteps');
        openQuestions = this.parseCheckpointList(args.openQuestions, 'openQuestions');
      } catch (error) {
        return { content: errorMessage(error), isError: true };
      }
      try {
        recorded = this.host.screwEngagement.recordCheckpoint({
          taskId: task.id,
          summary: args.summary,
          nextSteps,
          openQuestions,
          origin: 'planner',
        });
        return { content: JSON.stringify({ ok: true, checkpointId: recorded.id }) };
      } catch (error) {
        return { content: errorMessage(error), isError: true };
      }
    };

    const runId = `wrapup-planner:${task.id}:${now}`;
    let result: AgentRunResult;
    try {
      const handle = this.runWithModel(
        task.id,
        {
          runId,
          role: 'planner',
          prompt: `Write the wrap-up checkpoint for this task.\n\n${JSON.stringify(snapshot, null, 2)}`,
          systemPrompt: PLANNER_WRAPUP_SYSTEM_PROMPT,
          tools: [PLANNER_CHECKPOINT_TOOL],
        },
        handler,
        { ...(signal === undefined ? {} : { signal }) },
      );
      for await (const event of handle.events) {
        this.host.screwStore.appendActivity({
          kind: `agent.${event.type}`,
          actor: 'agent',
          taskId: task.id,
          message: event.message ?? `Agent ${event.type} event.`,
          data: { runId, eventType: event.type, phase: 'wrapup' },
        });
      }
      result = await handle.completed;
    } catch (error) {
      result = { runId, status: 'failed', error: errorMessage(error) };
    }
    this.host.screwBudget.settle(turnBudget.reservation.id, { turns: 1 });

    if (recorded === undefined) {
      const factBits = details.facts.slice(-8).map((fact) => {
        const text = `${fact.summary} [${fact.source}/${fact.confidence}]`;
        return text.length > 220 ? `${text.slice(0, 217)}...` : text;
      });
      let summary =
        `Budget wrap-up (${reason}). ${details.facts.length} facts and ${details.intents.length} intents were persisted.`;
      if (factBits.length > 0) summary += ` Recent facts: ${factBits.join(' | ')}`;
      if (summary.length > 2_000) summary = `${summary.slice(0, 1_997)}...`;
      const nextSteps = details.intents
        .filter((intent) => intent.status === 'ready' || intent.status === 'pending')
        .slice(0, 8)
        .map((intent) => {
          const text = intent.summary;
          return text.length > 500 ? `${text.slice(0, 497)}...` : text;
        });
      const openQuestions =
        details.facts.length === 0
          ? ['No evidence-backed facts were recorded before wrap-up.']
          : [];
      try {
        recorded = this.host.screwEngagement.recordCheckpoint({
          taskId: task.id,
          summary,
          nextSteps,
          openQuestions,
          origin: 'host_fallback',
        });
      } catch (error) {
        this.host.screwStore.appendActivity({
          kind: 'wrapup.checkpoint-failed',
          actor: 'engine',
          taskId: task.id,
          message: `Fallback checkpoint could not be recorded: ${errorMessage(error)}`,
          data: { reason },
        });
      }
    }

    this.runtimes.completeWrapup(task.id, new Date().toISOString());
    this.host.screwStore.appendActivity({
      kind: 'wrapup.finished',
      actor: 'engine',
      taskId: task.id,
      message: `Task ${task.id} wrap-up finished (${result.status}).`,
      data: {
        reason,
        modelStatus: result.status,
        checkpointId: recorded?.id ?? null,
        checkpointOrigin: recorded?.origin ?? null,
        ...(result.error === undefined ? {} : { error: result.error }),
      },
    });
    const paused = this.pauseForAttention(task.id, 'wrapup-complete', steps + 1);
    return { taskId: task.id, status: paused.status, reason: 'wrapup-complete', steps: steps + 1 };
  }

  private async recoverOrphanedRunningIntents(taskId: string): Promise<void> {
    const running = this.tasks.listIntents(taskId).filter((intent) => intent.status === 'running');
    for (const intent of running) {
      const claimedBy = this.host.screwStore.database
        .prepare('SELECT claimed_by FROM intents WHERE id = ?')
        .get(intent.id) as { claimed_by: string | null } | undefined;
      const failed = this.tasks.failRunningIntent(intent.id, new Date().toISOString());
      if (failed !== undefined) {
        (this.host.get('screwWebM4') as
          | { emitIntentUpdated?: (intentId: string, workerId?: string) => void }
          | undefined)?.emitIntentUpdated?.(failed.id, claimedBy?.claimed_by ?? undefined);
        this.host.screwStore.appendActivity({
          kind: 'intent.orphaned',
          actor: 'engine',
          taskId,
          message: `Intent ${intent.id} was left running by a previous execution; marked failed.`,
          data: { intentId: intent.id },
        });
      }
    }
  }

  private async runWorkerIntent(
    task: TaskRecord,
    claimed: ClaimedIntent,
    workerId: string,
    turnReservation: BudgetReservation,
    signal?: AbortSignal,
  ): Promise<{ budgetBlocked: boolean }> {
    const intent = claimed.intent;
    try {
    const details = this.host.screwEngagement.getTaskDetails(task.id);
    const budgetBeforeRun = this.remainingBudget(task.id);
    const snapshot = {
      task: { id: task.id, title: task.title, description: task.description },
      intent: { id: intent.id, summary: intent.summary },
      goals: details?.goals.map((goal) => goal.text) ?? [],
      recentFacts: details?.facts.slice(-10).map((fact) => fact.summary) ?? [],
      findings:
        this.host
          .get('screwFindings')
          ?.listFindings(task.id)
          .slice(0, 20)
          .map((finding) => ({
            id: finding.id,
            title: finding.title,
            severity: finding.severity,
            status: finding.status,
          })) ?? [],
      budget: {
        turnsAvailableBeforeRun: budgetBeforeRun.turns,
        toolCallsAvailableBeforeRun: budgetBeforeRun.toolCalls,
      },
    };
    const tools: AgentToolSpec[] = [
      WORKER_RECORD_FACT_TOOL,
      WORKER_REPORT_FINDING_TOOL,
      ...this.host.screwTools.listWorkerTools(),
    ];
    const runId = `worker:${intent.id}:${intent.revision}`;
    const workerAbort = new AbortController();
    const abortFromParent = (): void => workerAbort.abort();
    if (signal?.aborted === true) workerAbort.abort();
    else signal?.addEventListener('abort', abortFromParent, { once: true });
    let workerWrapUp = false;
    let wrapUpFactCalls = 0;
    let wrapUpTimer: ReturnType<typeof setTimeout> | undefined;
    const wrapUpOptions = {
      errorCode: 'budget_exhausted' as const,
      wrapup: true,
    };
    const exhaustedToolResult = (): AgentToolResult => ({
      content: JSON.stringify({
        ok: false,
        error:
          'Tool budget is exhausted. Do not call http_probe again. Write any already-observed facts with record_fact using existing evidenceRefs, then finish.',
        ...wrapUpOptions,
      }),
      isError: true,
    });
    const beginWorkerWrapUp = (): void => {
      if (workerWrapUp) return;
      workerWrapUp = true;
      wrapUpTimer = setTimeout(() => workerAbort.abort(), WRAPUP_MAX_MS);
      wrapUpTimer.unref?.();
      this.host.screwStore.appendActivity({
        kind: 'worker.budget-exhausted',
        actor: 'budget',
        taskId: task.id,
        message: `Worker ${intent.id} entered wrap-up after toolCalls budget exhaustion.`,
        data: { workerId, intentId: intent.id, runId, wrapup: true },
      });
    };
    const handler: AgentToolHandler = async (call) => {
      if (workerWrapUp) {
        if (call.name === 'report_finding') {
          return this.handleReportFinding(task.id, call);
        }
        if (call.name !== 'record_fact') {
          return {
            content: JSON.stringify({
              ok: false,
              error:
                'Wrap-up mode: no further external actions are allowed. Record already-observed facts with existing evidenceRefs or finish.',
              ...wrapUpOptions,
            }),
            isError: true,
          };
        }
        if (wrapUpFactCalls >= WRAPUP_MAX_FACTS) {
          return {
            content: 'Wrap-up record_fact limit reached. Finish the run now.',
            isError: true,
          };
        }
        wrapUpFactCalls += 1;
        return this.handleRecordFact(task.id, intent.id, call);
      }
      if (call.name === 'record_fact') {
        return this.handleRecordFact(task.id, intent.id, call);
      }
      if (call.name === 'report_finding') {
        return this.handleReportFinding(task.id, call);
      }
      const toolResult = await this.host.screwTools.executeTool({
        taskId: task.id,
        intentId: intent.id,
        call,
        signal: workerAbort.signal,
      });
      if (toolResult.errorCode === 'budget_exhausted') {
        beginWorkerWrapUp();
        return exhaustedToolResult();
      }
      return toolResult;
    };
    const builtinToolGate: AgentBuiltinToolGate = {
      before: async (call, context) => {
        if (workerWrapUp) {
          return {
            allow: false,
            reason:
              'Wrap-up mode: no further external actions are allowed. Record already-observed facts with existing evidenceRefs or finish.',
          };
        }
        const authorization = await this.host.screwTools.authorizeBuiltinTool({
          taskId: task.id,
          intentId: intent.id,
          call,
          ...(context?.cwd === undefined ? {} : { cwd: context.cwd }),
          signal: workerAbort.signal,
        });
        if (authorization.budgetExhausted === true) beginWorkerWrapUp();
        return authorization.allow
          ? { allow: true }
          : { allow: false, reason: authorization.reason ?? 'Blocked by ToolGateway' };
      },
      after: (call, result, context) =>
        this.host.screwTools.recordBuiltinToolResult({
          taskId: task.id,
          intentId: intent.id,
          call,
          result,
          ...(context?.cwd === undefined ? {} : { cwd: context.cwd }),
        }),
    };

    let result: AgentRunResult;
    const artifactService = this.host.get('screwArtifacts') as
      | import('./artifacts.js').ArtifactService
      | undefined;
    const inputFiles = artifactService?.getTaskInputFiles(task.id) ?? [];
    try {
      const handle = this.runWithModel(
        task.id,
        {
          runId,
          role: 'worker',
          prompt: `Complete this single intent.\n\n${JSON.stringify(snapshot, null, 2)}`,
          systemPrompt: WORKER_SYSTEM_PROMPT,
          tools,
          builtinTools: true,
          ...(inputFiles.length === 0 ? {} : { inputFiles }),
        },
        handler,
        { signal: workerAbort.signal, builtinToolGate },
      );
      for await (const event of handle.events) {
        this.host.screwStore.appendActivity({
          kind: `agent.${event.type}`,
          actor: 'agent',
          taskId: task.id,
          message: event.message ?? `Agent ${event.type} event.`,
          data: { runId, intentId: intent.id, eventType: event.type },
        });
      }
      result = await handle.completed;
    } catch (error) {
      result = { runId, status: 'failed', error: errorMessage(error) };
    }
    if (wrapUpTimer !== undefined) clearTimeout(wrapUpTimer);
    signal?.removeEventListener('abort', abortFromParent);
    const action =
      result.status === 'completed'
        ? 'complete'
        : result.status === 'cancelled'
          ? 'cancel'
          : result.status === 'exhausted'
            ? 'exhaust'
            : 'fail';
    const effectiveAction = workerWrapUp ? 'exhaust' : action;
    const finished = this.tasks.finishClaimedIntent(
      intent.id,
      claimed.claimToken,
      effectiveAction,
      new Date().toISOString(),
    );
    if (finished !== undefined) {
      (this.host.get('screwWebM4') as
        | { emitIntentUpdated?: (intentId: string, workerId?: string) => void }
        | undefined)?.emitIntentUpdated?.(finished.id, workerId);
    }
    this.host.screwStore.appendActivity({
      kind: 'worker.finished',
      actor: 'engine',
      taskId: task.id,
      message:
        finished === undefined
          ? `Worker result for ${intent.id} rejected by claim fencing.`
          : `Worker intent ${intent.id} finished as ${finished.status}.`,
      data: {
        workerId,
        intentId: intent.id,
        status: finished?.status ?? 'fencing-rejected',
        runStatus: result.status,
        budgetExhausted: workerWrapUp,
        wrapUpFactCalls,
        ...(result.error === undefined ? {} : { error: result.error }),
      },
    });
    return { budgetBlocked: workerWrapUp };
    } finally {
      this.host.screwBudget.settle(turnReservation.id, { turns: 1 });
    }
  }

  private handleRecordFact(
    taskId: string,
    intentId: string,
    call: AgentToolCall,
  ): AgentToolResult {
    const args = call.arguments;
    if (typeof args.summary !== 'string' || args.summary.trim() === '') {
      return { content: 'record_fact requires a non-empty summary.', isError: true };
    }
    if (
      typeof args.source !== 'string' ||
      !(WORKER_FACT_SOURCES as readonly string[]).includes(args.source)
    ) {
      return { content: 'record_fact source is not valid.', isError: true };
    }
    if (
      typeof args.confidence !== 'string' ||
      !(FACT_CONFIDENCES as readonly string[]).includes(args.confidence)
    ) {
      return { content: 'record_fact confidence is not valid.', isError: true };
    }
    if (args.detail !== undefined && typeof args.detail !== 'string') {
      return { content: 'record_fact detail must be a string.', isError: true };
    }
    if (
      args.evidenceRefs !== undefined &&
      (!Array.isArray(args.evidenceRefs) ||
        args.evidenceRefs.some((value) => typeof value !== 'string'))
    ) {
      return { content: 'record_fact evidenceRefs must be an array of strings.', isError: true };
    }
    try {
      const fact = this.host.screwEngagement.recordFact({
        taskId,
        intentId,
        source: args.source as FactSource,
        confidence: args.confidence as FactConfidence,
        summary: args.summary,
        ...(args.detail === undefined ? {} : { detail: args.detail }),
        ...(args.evidenceRefs === undefined
          ? {}
          : { evidenceRefs: args.evidenceRefs as string[] }),
      });
      return { content: JSON.stringify({ ok: true, factId: fact.id }) };
    } catch (error) {
      return { content: errorMessage(error), isError: true };
    }
  }

  private handleReportFinding(taskId: string, call: AgentToolCall): AgentToolResult {
    const findings = this.host.get('screwFindings');
    if (findings === undefined) {
      return { content: 'Finding service is not available.', isError: true };
    }
    const args = call.arguments;
    if (
      typeof args.title !== 'string' ||
      typeof args.summary !== 'string' ||
      typeof args.severity !== 'string' ||
      !(FINDING_SEVERITIES as readonly string[]).includes(args.severity)
    ) {
      return {
        content: 'report_finding requires title, summary and a valid severity.',
        isError: true,
      };
    }
    if (
      !Array.isArray(args.evidenceRefs) ||
      args.evidenceRefs.some((value) => typeof value !== 'string') ||
      args.evidenceRefs.length === 0
    ) {
      return {
        content: 'report_finding requires at least one evidenceRefs id.',
        isError: true,
      };
    }
    if (
      args.factRefs !== undefined &&
      (!Array.isArray(args.factRefs) ||
        args.factRefs.some((value) => typeof value !== 'string'))
    ) {
      return { content: 'report_finding factRefs must be an array of strings.', isError: true };
    }
    if (args.vulnClass !== undefined && typeof args.vulnClass !== 'string') {
      return { content: 'report_finding vulnClass must be a string.', isError: true };
    }
    if (args.goalId !== undefined && typeof args.goalId !== 'string') {
      return { content: 'report_finding goalId must be a string.', isError: true };
    }
    try {
      const finding = findings.createFinding({
        taskId,
        title: args.title,
        summary: args.summary,
        severity: args.severity as FindingSeverity,
        evidenceRefs: args.evidenceRefs as string[],
        ...(args.factRefs === undefined ? {} : { factRefs: args.factRefs as string[] }),
        ...(args.vulnClass === undefined ? {} : { vulnClass: args.vulnClass }),
        ...(args.goalId === undefined ? {} : { goalId: args.goalId }),
        createdBy: 'worker',
      });
      return {
        content: JSON.stringify({
          ok: true,
          findingId: finding.id,
          status: finding.status,
          note: 'Candidate recorded. It is not verified until a verifier/operator explicitly approves it.',
        }),
      };
    } catch (error) {
      return { content: errorMessage(error), isError: true };
    }
  }

  private async runPlannerRound(
    task: TaskRecord,
    signal?: AbortSignal,
  ): Promise<PlannerOutcome> {
    (this.host.get('screwWebM4') as
      | { onPlannerStarted(taskId: string): void }
      | undefined)?.onPlannerStarted(task.id);
    const turnBudget = this.host.screwBudget.reserve(
      { kind: 'task', id: task.id },
      { turns: 1 },
    );
    if (!turnBudget.ok) return { added: 0, noWorkReason: 'planner-budget-insufficient' };
    const budgetAfterReserve = this.remainingBudget(task.id);
    const normalTurnsAfterPlanner = Math.max(
      0,
      budgetAfterReserve.turns - WRAPUP_RESERVE_TURNS,
    );
    const maxNewIntents = Math.max(
      0,
      Math.min(4, normalTurnsAfterPlanner, budgetAfterReserve.toolCalls),
    );
    if (maxNewIntents === 0) {
      this.host.screwBudget.release(turnBudget.reservation.id);
      return { added: 0, noWorkReason: 'budget-insufficient-for-planner' };
    }

    const engagement = this.host.screwEngagement.getEngagement(task.engagementId);
    const details = this.host.screwEngagement.getTaskDetails(task.id);
    if (engagement === undefined || details === undefined) {
      return { added: 0, error: 'task context missing' };
    }
    const round = this.runtimes.nextPlannerRound(task.id, new Date().toISOString());
    const snapshot = {
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
      },
      scope: {
        allow: engagement.allow,
        deny: engagement.deny,
        allowedRisks: engagement.allowedRisks,
        allowedCapabilities: engagement.allowedCapabilities,
      },
      goals: details.goals.map((goal) => ({ id: goal.id, text: goal.text, status: goal.status })),
      findings: this.host
        .get('screwFindings')
        ?.listFindings(task.id)
        .slice(0, 20)
        .map((finding) => ({
          id: finding.id,
          title: finding.title,
          severity: finding.severity,
          status: finding.status,
        })) ?? [],
      intents: details.intents.map((intent) => ({
        id: intent.id,
        summary: intent.summary,
        status: intent.status,
      })),
      recentFacts: details.facts.slice(-10).map((fact) => ({
        id: fact.id,
        summary: fact.summary,
        source: fact.source,
        confidence: fact.confidence,
      })),
      lastCheckpoint:
        details.lastCheckpoint === null
          ? null
          : {
              summary: details.lastCheckpoint.summary,
              nextSteps: details.lastCheckpoint.nextSteps,
              openQuestions: details.lastCheckpoint.openQuestions,
              createdAt: details.lastCheckpoint.createdAt,
            },
      availableCapabilities: this.host.screwTools.listWorkerTools().map((tool) => tool.name),
      budget: {
        normalTurnsAvailableAfterPlanner: normalTurnsAfterPlanner,
        turnsAvailableAfterPlanner: budgetAfterReserve.turns,
        toolCallsAvailable: budgetAfterReserve.toolCalls,
        maxNewIntents,
        wrapupReserveTurns: WRAPUP_RESERVE_TURNS,
      },
    };

    let added = 0;
    let skipped = 0;
    let capped = 0;
    const handler: AgentToolHandler = (call) => {
      if (call.name !== PLANNER_ADD_INTENTS_TOOL.name) {
        return { content: `Unknown planner tool: ${call.name}`, isError: true };
      }
      const rawIntents = call.arguments.intents;
      if (!Array.isArray(rawIntents) || rawIntents.length === 0 || rawIntents.length > 4) {
        return { content: 'screw_add_intents requires 1 to 4 intents.', isError: true };
      }
      const existing = this.host.screwEngagement.listIntents(task.id);
      const activeKeys = new Set(
        existing
          .filter((intent) => ['pending', 'ready', 'running'].includes(intent.status))
          .map((intent) => intent.dedupeKey)
          .filter((key): key is string => key !== null),
      );
      const activeSummaries = new Set(
        existing
          .filter((intent) => ['pending', 'ready', 'running'].includes(intent.status))
          .map((intent) => intent.summary.trim().toLowerCase()),
      );
      const parsed: Array<{ summary: string; priority?: number; dedupeKey?: string }> = [];
      for (const item of rawIntents) {
        if (!isRecord(item) || typeof item.summary !== 'string' || item.summary.trim() === '') {
          return { content: 'Each intent requires a non-empty summary.', isError: true };
        }
        let priority: number | undefined;
        if (item.priority !== undefined) {
          if (typeof item.priority !== 'number' || !Number.isInteger(item.priority)) {
            return { content: 'Intent priority must be an integer.', isError: true };
          }
          priority = item.priority;
        }
        let dedupeKey: string | undefined;
        if (item.dedupeKey !== undefined) {
          if (typeof item.dedupeKey !== 'string' || item.dedupeKey.trim() === '') {
            return { content: 'Intent dedupeKey must be a non-empty string.', isError: true };
          }
          dedupeKey = item.dedupeKey.trim();
        }
        parsed.push({
          summary: item.summary.trim(),
          ...(priority === undefined ? {} : { priority }),
          ...(dedupeKey === undefined ? {} : { dedupeKey }),
        });
      }

      for (const item of parsed) {
        const summaryKey = item.summary.toLowerCase();
        if (
          activeSummaries.has(summaryKey) ||
          (item.dedupeKey !== undefined && activeKeys.has(item.dedupeKey))
        ) {
          skipped += 1;
          continue;
        }
        if (added >= maxNewIntents) {
          capped += 1;
          continue;
        }
        this.host.screwEngagement.createIntent({
          taskId: task.id,
          summary: item.summary,
          initialState: 'ready',
          ...(item.priority === undefined ? {} : { priority: item.priority }),
          ...(item.dedupeKey === undefined ? {} : { dedupeKey: item.dedupeKey }),
        });
        activeSummaries.add(summaryKey);
        if (item.dedupeKey !== undefined) activeKeys.add(item.dedupeKey);
        added += 1;
      }
      return { content: JSON.stringify({ ok: true, added, skipped, capped, maxNewIntents }) };
    };

    const runId = `planner:${task.id}:${round}`;
    let result: AgentRunResult;
    try {
      const handle = this.runWithModel(
        task.id,
        {
          runId,
          role: 'planner',
          prompt: `Plan the next step for this task.\n\n${JSON.stringify(snapshot, null, 2)}`,
          systemPrompt: PLANNER_SYSTEM_PROMPT,
          tools: [PLANNER_ADD_INTENTS_TOOL],
        },
        handler,
        { ...(signal === undefined ? {} : { signal }) },
      );
      for await (const event of handle.events) {
        this.host.screwStore.appendActivity({
          kind: `agent.${event.type}`,
          actor: 'agent',
          taskId: task.id,
          message: event.message ?? `Agent ${event.type} event.`,
          data: { runId, eventType: event.type },
        });
      }
      result = await handle.completed;
    } catch (error) {
      result = { runId, status: 'failed', error: errorMessage(error) };
    }
    this.host.screwBudget.settle(turnBudget.reservation.id, { turns: 1 });

    if (result.status !== 'completed') {
      if (added > 0) {
        this.runtimes.markPlanDirty(task.id, new Date().toISOString());
        return { added };
      }
      return { added: 0, error: result.error ?? `planner status ${result.status}` };
    }
    if (added > 0) {
      this.runtimes.markPlanDirty(task.id, new Date().toISOString());
      return { added };
    }
    if (skipped > 0) return { added: 0, noWorkReason: 'planner-only-duplicates' };
    return { added: 0, noWorkReason: 'planner-no-new-intents' };
  }
}

export const EnginePlugin: Plugin.Object<undefined> = {
  name: 'screw-engine',
  inject: [
    'screwStore',
    'screwEngagement',
    'screwBudget',
    'screwPolicy',
    'screwEvidence',
    'screwApprovals',
    'screwTools',
    'screwPi',
  ],
  apply(ctx: Context): void {
    new EngineService(ctx);
  },
};
