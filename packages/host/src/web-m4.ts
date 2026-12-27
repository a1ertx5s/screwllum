import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type { DatabaseSync } from 'node:sqlite';
import type { JsonValue, TaskRecord, TaskStatus } from '@screwllum/core';
import type {} from './contracts.js';
import { newId } from './ids.js';
import {
  presentApproval,
  type WebApprovalRow,
  type WebApprovalView,
} from './web-approval-view.js';
import {
  WebApplicationError,
  webIdempotencyConflict,
  webNotFound,
  webStaleOptions,
  webValidationFailed,
} from './web-errors.js';
import { presentTask, type TaskRowForView, type TaskView } from './web-presenters.js';
import { webRequestHash } from './web-batch-b.js';
import { calendarDateInShanghai } from './web-authorization.js';
import { presentFact, presentIntent } from './web-result-presenters.js';
import type { ResolvedConfigView, SettingsView } from './settings.js';

interface TaskRow extends TaskRowForView {
  objective: string;
  config_json: string | null;
  engagement_version: number | null;
  execution_version: number | null;
  budget_version: number | null;
  ended_at: string | null;
  end_reason: string | null;
}

interface NodeRow {
  task_id: string;
  node_id: string;
  round: number;
  role: 'pi' | 'planner' | 'worker';
  label: string;
  model_id: string;
  assignment: string;
  status: NodeView['status'];
  wait_reason: string | null;
  approval_id: string | null;
  version: number;
  updated_at: string;
}

export interface NodeView {
  taskId: string;
  nodeId: string;
  round: number;
  role: 'pi' | 'planner' | 'worker';
  label: string;
  modelId: string;
  assignment: string;
  status: 'idle' | 'queued' | 'running' | 'waiting' | 'paused' | 'completed' | 'failed' | 'cancelled';
  waitReason: string | null;
  approvalId: string | null;
  version: number;
  updatedAt: string;
}

type NodeRecordKind = 'assignment' | 'progress' | 'feedback' | 'approval' | 'result' | 'error';

export interface NodeRecordView {
  eventId: string;
  taskId: string;
  nodeId: string;
  round: number;
  sequence: number;
  occurredAt: string;
  sender: string;
  receiver: string;
  kind: NodeRecordKind;
  summary: string;
  links: unknown[];
}

interface RunState {
  controller: AbortController;
  abortedByCommand: boolean;
}

function parseIfMatch(value: unknown): number {
  if (typeof value !== 'string' || !/^"[1-9][0-9]*"$/.test(value)) {
    throw new WebApplicationError(400, 'BAD_REQUEST', 'If-Match 必须是带双引号的十进制正整数', {
      fields: [{ field: 'If-Match', reason: '格式应为 "3"' }],
    });
  }
  return Number(value.slice(1, -1));
}

export interface TaskConfigChangeInput {
  mode: 'custom' | 'inherit';
  defaultsVersion: number;
  overrides?: {
    models?: { pi?: string; planner?: string; worker?: string };
    budget?: { workers?: number; turns?: number; calls?: number };
    parameters?: {
      pi: { temperature: number; maxTokens: number };
      planner: { temperature: number; maxTokens: number };
      worker: { temperature: number; maxTokens: number };
    };
  };
}

function nodeView(row: NodeRow): NodeView {
  return {
    taskId: row.task_id,
    nodeId: row.node_id,
    round: row.round,
    role: row.role,
    label: row.label,
    modelId: row.model_id,
    assignment: row.assignment,
    status: row.status,
    waitReason: row.wait_reason,
    approvalId: row.approval_id,
    version: row.version,
    updatedAt: row.updated_at,
  };
}

function presentRecord(row: {
  event_id: string; task_id: string; node_id: string; round: number; sequence: number;
  occurred_at: string; sender: string; receiver: string; kind: NodeRecordKind; summary: string;
  links_json: string;
}): NodeRecordView {
  let links: unknown[] = [];
  try {
    const parsed = JSON.parse(row.links_json) as unknown;
    links = Array.isArray(parsed) ? parsed : [];
  } catch {
    links = [];
  }
  return {
    eventId: row.event_id,
    taskId: row.task_id,
    nodeId: row.node_id,
    round: row.round,
    sequence: row.sequence,
    occurredAt: row.occurred_at,
    sender: row.sender,
    receiver: row.receiver,
    kind: row.kind,
    summary: row.summary,
    links,
  };
}

/**
 * Task command service + durable background supervisor + public execution
 * projection + approvals API backing service.
 */
export class WebM4Service extends Service {
  private readonly runs = new Map<string, RunState>();
  private disposed = false;

  constructor(private readonly host: Context) {
    super(host, 'screwWebM4');
  }

  async start(): Promise<void> {
    const db = this.host.screwStore.database;
    const rows = db.prepare("SELECT id, status FROM tasks WHERE status IN ('active','closing')").all() as Array<{
      id: string; status: string;
    }>;
    for (const row of rows) {
      if (this.disposed) return;
      if (row.status === 'closing') {
        setImmediate(() => {
          if (!this.disposed) this.finishEnd(row.id);
        });
      } else {
        setImmediate(() => {
          if (!this.disposed) this.schedule(row.id);
        });
      }
    }
    this.expireApprovals();
  }

  /**
   * Called after any task state transition. The Web profile must schedule
   * tasks that an Operator chat tool starts/resumes; otherwise status would be
   * active without a driver. schedule() is idempotent for already-running runs.
   */
  onTaskTransition(taskId: string, action: string): void {
    if (this.disposed) return;
    if (action !== 'start' && action !== 'resume') return;
    setImmediate(() => {
      if (!this.disposed) this.schedule(taskId);
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const state of this.runs.values()) {
      state.abortedByCommand = true;
      state.controller.abort();
    }
  }

  onPlannerStarted(taskId: string): void {
    this.ensureNodes(taskId);
    this.updateNodes(taskId, (node) =>
      node.role === 'planner' ? { status: 'running', waitReason: null } : {},
    );
    this.recordNodeEvent(taskId, 'node-planner', 'assignment', '开始规划本轮执行意图。', 'Pi', 'Planner', []);
  }

  onPlannerFinished(taskId: string, added: number, error?: string): void {
    this.updateNodes(taskId, (node) =>
      node.role === 'planner'
        ? { status: error === undefined ? 'completed' : 'failed', waitReason: null }
        : {},
    );
    this.recordNodeEvent(
      taskId,
      'node-planner',
      error === undefined ? 'feedback' : 'error',
      error === undefined ? `本轮规划完成，新增 ${added} 个意图。` : `本轮规划失败：${error}`,
      'Planner',
      'Pi',
      [],
    );
  }

  onWorkerStarted(taskId: string, workerId: string, summary: string): void {
    this.ensureNodes(taskId);
    const nodeId = `node-${workerId}`;
    this.updateNodes(taskId, (node) =>
      node.node_id === nodeId ? { status: 'running', waitReason: null } : {},
    );
    this.recordNodeEvent(taskId, nodeId, 'assignment', summary, 'Planner', nodeId, []);
  }

  onWorkerFinished(taskId: string, workerId: string, ok: boolean, summary = '执行结束'): void {
    this.ensureNodes(taskId);
    const nodeId = `node-${workerId}`;
    this.updateNodes(taskId, (node) =>
      node.node_id === nodeId ? { status: ok ? 'completed' : 'failed', waitReason: null } : {},
    );
    this.recordNodeEvent(taskId, nodeId, ok ? 'result' : 'error', summary, nodeId, 'Planner', []);
  }

  onRunFinished(taskId: string, status: TaskStatus, reason: string): void {
    if (status !== 'active') {
      const final =
        status === 'failed'
          ? 'failed'
          : status === 'cancelled'
            ? 'cancelled'
            : status === 'paused'
              ? 'paused'
              : status === 'completed'
                ? 'completed'
                : status === 'closing'
                  ? 'cancelled'
                  : 'idle';
      this.updateNodes(taskId, (node) =>
        node.status === 'running' || node.status === 'waiting' || node.status === 'queued'
          ? { status: final as NodeView['status'], waitReason: null }
          : {},
      );
    }
    this.recordNodeEvent(
      taskId,
      'node-pi',
      status === 'failed' ? 'error' : 'result',
      `执行循环结束：${status}${reason === '' ? '' : `（${reason}）`}`,
      'Pi',
      '操作员',
      [],
    );
  }

  private getTaskRow(taskId: string): TaskRow | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM tasks WHERE id = ?')
      .get(taskId) as TaskRow | undefined;
  }

  private taskView(taskId: string): TaskView {
    const row = this.getTaskRow(taskId);
    if (row === undefined) throw webNotFound(`Task not found: ${taskId}`);
    return presentTask(this.host.screwStore.database, row);
  }

  private taskConfig(taskId: string): Record<string, any> {
    const row = this.getTaskRow(taskId);
    if (row?.config_json === null || row?.config_json === undefined) return {};
    try {
      return JSON.parse(row.config_json) as Record<string, any>;
    } catch {
      return {};
    }
  }

  // -------------------------------------------------------------------------
  // Task commands (TSK-06..09)
  // -------------------------------------------------------------------------

  private idempotent<T>(
    scopeKey: string,
    requestHash: string,
    make: () => { statusCode: number; body: T },
  ): { statusCode: number; body: T } {
    const existing = this.host.screwIdempotency.lookup(scopeKey, requestHash);
    if (existing.kind === 'conflict') throw webIdempotencyConflict();
    if (existing.kind === 'replay') {
      return { statusCode: existing.record.statusCode, body: existing.record.response as unknown as T };
    }
    return this.host.screwStore.transaction(() => {
      const second = this.host.screwIdempotency.lookup(scopeKey, requestHash);
      if (second.kind === 'conflict') throw webIdempotencyConflict();
      if (second.kind === 'replay') {
        return { statusCode: second.record.statusCode, body: second.record.response as unknown as T };
      }
      const result = make();
      this.host.screwIdempotency.save({
        scopeKey,
        requestHash,
        statusCode: result.statusCode,
        response: result.body as unknown as JsonValue,
      });
      return result;
    });
  }

  private checkTaskVersion(taskId: string, expected: number): TaskRow {
    const row = this.getTaskRow(taskId);
    if (row === undefined) throw webNotFound(`Task not found: ${taskId}`);
    const current = Math.max(1, row.revision + 1);
    if (current !== expected) {
      throw new WebApplicationError(412, 'VERSION_CONFLICT', '任务版本已变化，请重新读取任务', {
        extras: { currentVersion: current },
      });
    }
    return row;
  }

  private commandError(taskId: string): WebApplicationError {
    return new WebApplicationError(409, 'STATE_CHANGED', '任务状态已变化，所选操作不再适用', {
      extras: { currentVersion: Math.max(1, (this.getTaskRow(taskId)?.revision ?? 0) + 1) },
    });
  }

  startTask(taskId: string, ifMatch: unknown, idempotencyKey: string): TaskView {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `POST /api/tasks/${taskId}/start|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected }),
      () => {
        const row = this.checkTaskVersion(taskId, expected);
        if (row.status !== 'draft') throw this.commandError(taskId);
        const engagement = this.host.screwEngagement.getEngagement(row.engagement_id);
        const business = this.host.screwStore.database
          .prepare('SELECT * FROM engagements WHERE id = ?')
          .get(row.engagement_id) as { enabled?: number; valid_from?: string; valid_to?: string; version?: number } | undefined;
        if (engagement === undefined) throw webStaleOptions('业务授权不存在', 'engagementId');
        if (business?.enabled === 1) {
          const today = calendarDateInShanghai();
          if (row.engagement_version !== undefined && row.engagement_version !== null && business.version !== row.engagement_version) {
            throw webStaleOptions('业务授权版本已变化，请重新确认', 'engagementId');
          }
          if (today < (business.valid_from ?? '') || today > (business.valid_to ?? '')) {
            throw webStaleOptions('业务授权不在有效期内', 'engagementId');
          }
        }
        this.host.screwEngagement.transitionTask(taskId, 'start', 'operator');
        this.ensureNodes(taskId);
        this.updateNodes(taskId, (node) =>
          node.role === 'pi' || node.role === 'planner'
            ? { status: 'queued', waitReason: null }
            : { status: 'queued', waitReason: null },
        );
        this.host.screwStore.afterCommit(() => this.schedule(taskId));
        return { statusCode: 200, body: this.taskView(taskId) };
      },
    );
    return result.body;
  }

  pauseTask(taskId: string, ifMatch: unknown, idempotencyKey: string): TaskView {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `POST /api/tasks/${taskId}/pause|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected }),
      () => {
        const row = this.checkTaskVersion(taskId, expected);
        if (row.status !== 'active') throw this.commandError(taskId);
        this.host.screwEngagement.transitionTask(taskId, 'pause', 'operator');
        const run = this.runs.get(taskId);
        if (run !== undefined) {
          run.abortedByCommand = true;
          run.controller.abort();
        }
        this.updateNodes(taskId, (node) =>
          node.status === 'running' || node.status === 'queued' || node.status === 'waiting'
            ? { status: 'paused', waitReason: '已暂停' }
            : {},
        );
        return { statusCode: 200, body: this.taskView(taskId) };
      },
    );
    return result.body;
  }

  resumeTask(taskId: string, ifMatch: unknown, idempotencyKey: string): TaskView {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `POST /api/tasks/${taskId}/resume|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected }),
      () => {
        const row = this.checkTaskVersion(taskId, expected);
        if (row.status !== 'paused') throw this.commandError(taskId);
        const engagement = this.host.screwEngagement.getEngagement(row.engagement_id);
        if (engagement === undefined || engagement.status !== 'active') {
          throw webStaleOptions('业务授权当前不可用', 'engagementId');
        }
        const budget = this.budgetRows(taskId);
        if ((budget.turns ?? 0) <= 0 || (budget.toolCalls ?? 0) <= 0) {
          throw new WebApplicationError(409, 'STATE_CHANGED', '任务预算已不足，无法继续');
        }
        this.host.screwEngagement.transitionTask(taskId, 'resume', 'operator');
        this.updateNodes(taskId, (node) =>
          node.status === 'paused' ? { status: 'queued', waitReason: null } : {},
        );
        this.host.screwStore.afterCommit(() => this.schedule(taskId));
        return { statusCode: 200, body: this.taskView(taskId) };
      },
    );
    return result.body;
  }

  endTask(taskId: string, ifMatch: unknown, idempotencyKey: string, reason?: string): TaskView {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `POST /api/tasks/${taskId}/end|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, reason: reason ?? null }),
      () => {
        const row = this.checkTaskVersion(taskId, expected);
        if (!['draft', 'active', 'paused'].includes(row.status)) throw this.commandError(taskId);
        const db = this.host.screwStore.database;
        const now = new Date().toISOString();
        if (row.status === 'draft') {
          this.host.screwEngagement.transitionTask(taskId, 'cancel', 'operator');
          db.prepare('UPDATE tasks SET ended_at = ?, end_reason = ? WHERE id = ?').run(
            now,
            reason ?? '操作员主动结束',
            taskId,
          );
          this.updateNodes(taskId, (node) =>
            node.status === 'idle' || node.status === 'queued'
              ? { status: 'cancelled', waitReason: '任务已结束' }
              : {},
          );
          return { statusCode: 202, body: this.taskView(taskId) };
        }
        this.host.screwEngagement.transitionTask(taskId, 'beginClosing', 'operator');
        const pending = db
          .prepare("SELECT id FROM approvals WHERE task_id = ? AND status = 'pending'")
          .all(taskId) as Array<{ id: string }>;
        for (const item of pending) {
          db.prepare(
            `UPDATE approvals
             SET status = 'cancelled', version = version + 1, decided_at = ?, decided_by = 'operator',
                 decision_reason = ?, decision_source = 'withdrawn'
             WHERE id = ? AND status = 'pending'`,
          ).run(now, reason ?? '任务已主动结束', item.id);
          this.emitApproval(item.id);
        }
        db.prepare(
          'UPDATE tasks SET end_reason = COALESCE(?, end_reason), updated_at = ? WHERE id = ?',
        ).run(reason ?? '操作员主动结束', now, taskId);
        const run = this.runs.get(taskId);
        if (run !== undefined) {
          run.abortedByCommand = true;
          run.controller.abort();
        }
        this.updateNodes(taskId, (node) =>
          node.status === 'running' || node.status === 'queued' || node.status === 'waiting' || node.status === 'idle'
            ? { status: 'cancelled', waitReason: '任务正在结束' }
            : {},
        );
        this.host.screwStore.afterCommit(() => {
          setImmediate(() => this.finishEnd(taskId));
        });
        return { statusCode: 202, body: this.taskView(taskId) };
      },
    );
    return result.body;
  }

  private finishEnd(taskId: string): void {
    try {
      this.host.screwStore.transaction((db) => {
        const row = this.getTaskRow(taskId);
        if (row === undefined || row.status !== 'closing') return;
        this.host.screwEngagement.transitionTask(taskId, 'cancel', 'operator');
        db.prepare('UPDATE tasks SET ended_at = ?, end_reason = COALESCE(end_reason, ?) WHERE id = ?')
          .run(new Date().toISOString(), '操作员主动结束', taskId);
        this.updateNodes(taskId, () => ({ status: 'cancelled', waitReason: '任务已结束' }));
      });
    } catch {
      // Task may already have been finalized; recovery will retry closing rows.
    }
  }

  private configAfterChange(
    settings: SettingsView,
    change: TaskConfigChangeInput,
  ): ResolvedConfigView {
    const defaults = this.host.screwSettings.resolvedDefaults(settings);
    if (change.mode === 'inherit') return { ...defaults, source: 'inherited' };
    const overrides = change.overrides ?? {};
    const models = { ...defaults.models, ...(overrides.models ?? {}) };
    const budget = { ...defaults.budget, ...(overrides.budget ?? {}) };
    const parameters = overrides.parameters === undefined ? defaults.parameters : overrides.parameters;
    const available = settings.providers.flatMap((provider) =>
      provider.models
        .filter((model) => model.enabled)
        .map((model) => ({
          providerId: provider.providerId,
          providerName: provider.name,
          modelId: model.modelId,
          modelName: model.name,
        })),
    );
    for (const role of ['pi', 'planner', 'worker'] as const) {
      const requested = overrides.models?.[role];
      if (requested !== undefined && !available.some((model) => model.modelId === requested)) {
        throw webValidationFailed([
          { field: `overrides.models.${role}`, reason: `模型不可用：${requested}` },
        ]);
      }
    }
    const selected = [...new Set(Object.values(models))];
    const modelSnapshots = selected.flatMap((modelId) => {
      const match = available.find((model) => model.modelId === modelId);
      return match === undefined
        ? []
        : [{
            providerId: match.providerId,
            providerName: match.providerName,
            modelId: match.modelId,
            modelName: match.modelName,
          }];
    });
    const unavailableModelIds = selected.filter(
      (modelId) => !available.some((model) => model.modelId === modelId),
    );
    return {
      ...defaults,
      source: 'custom',
      models,
      parameters,
      budget,
      modelSnapshots,
      unavailableModelIds,
    };
  }

  updateTaskConfig(
    taskId: string,
    input: TaskConfigChangeInput,
    ifMatch: unknown,
    idempotencyKey: string,
  ): ReturnType<Context['screwWebBatchB']['getTaskDetail']> {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `PUT /api/tasks/${taskId}/config|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, ...input }),
      () => {
        const row = this.checkTaskVersion(taskId, expected);
        if (row.status !== 'draft' && row.status !== 'paused') throw this.commandError(taskId);
        const settings = this.host.screwSettings.snapshot();
        if (input.defaultsVersion !== settings.defaultsVersion) {
          throw webStaleOptions('默认配置版本已变化，请重新读取任务', 'defaultsVersion');
        }
        const next = this.configAfterChange(settings, input);
        const db = this.host.screwStore.database;
        const accounts = db
          .prepare(
            "SELECT unit, used_value FROM budget_accounts WHERE scope_kind = 'task' AND scope_id = ?",
          )
          .all(taskId) as Array<{ unit: string; used_value: number }>;
        const usedTurns = accounts.find((account) => account.unit === 'turns')?.used_value ?? 0;
        const usedCalls = accounts.find((account) => account.unit === 'toolCalls')?.used_value ?? 0;
        const fields: Array<{ field: string; reason: string }> = [];
        if (next.budget.turns < usedTurns) {
          fields.push({ field: 'budget.turns', reason: '限额不能低于已用预算' });
        }
        if (next.budget.calls < usedCalls) {
          fields.push({ field: 'budget.calls', reason: '限额不能低于已用预算' });
        }
        if (fields.length > 0) throw webValidationFailed(fields);

        const sessionId = this.sessionIdForTask(taskId);
        const session = sessionId === undefined
          ? undefined
          : this.host.screwChatSessions.getSession(sessionId);
        if (sessionId === undefined || session === undefined) {
          throw webNotFound(`Task session not found: ${taskId}`);
        }
        if (next.budget.turns > session.budgetEnvelope.maxTotalTurns) {
          throw webValidationFailed([
            { field: 'overrides.budget.turns', reason: '超过当前会话每任务轮次上限' },
          ]);
        }
        if (next.budget.calls > session.budgetEnvelope.maxTotalToolCalls) {
          throw webValidationFailed([
            { field: 'overrides.budget.calls', reason: '超过当前会话每任务工具调用上限' },
          ]);
        }

        const now = new Date().toISOString();
        db.prepare(
          `UPDATE tasks
           SET config_json = ?, revision = revision + 1, budget_version = budget_version + 1, updated_at = ?
           WHERE id = ?`,
        ).run(JSON.stringify(next), now, taskId);
        const upsertAccount = db.prepare(
          `INSERT INTO budget_accounts
            (scope_kind, scope_id, unit, limit_value, used_value, reserved_value, updated_at)
           VALUES ('task', ?, ?, ?, 0, 0, ?)
           ON CONFLICT(scope_kind, scope_id, unit)
           DO UPDATE SET limit_value = excluded.limit_value, updated_at = excluded.updated_at`,
        );
        upsertAccount.run(taskId, 'turns', next.budget.turns, now);
        upsertAccount.run(taskId, 'toolCalls', next.budget.calls, now);
        this.host.screwChatSessions.setTaskBudgetAllocation(
          sessionId,
          taskId,
          next.budget.turns,
          next.budget.calls,
        );
        this.ensureNodes(taskId);
        this.host.screwStore.appendActivity({
          kind: 'task.config-changed',
          actor: 'operator',
          taskId,
          message: input.mode === 'inherit' ? '任务配置已恢复为当前默认值。' : '任务配置已调整。',
          data: {
            mode: input.mode,
            defaultsVersion: input.defaultsVersion,
            budget: next.budget,
            models: next.models,
          },
        });
        const updatedRow = this.getTaskRow(taskId) as TaskRow;
        this.host.screwEvents.append({
          type: 'task.updated',
          sessionId,
          taskId,
          payload: presentTask(db, updatedRow) as unknown as JsonValue,
        });
        this.emitBudgetUpdated(taskId);
        return { statusCode: 200, body: this.host.screwWebBatchB.getTaskDetail(taskId) };
      },
    );
    return result.body;
  }

  // -------------------------------------------------------------------------
  // Background TaskDriver
  // -------------------------------------------------------------------------

  private schedule(taskId: string): void {
    if (this.disposed) return;
    if (this.runs.has(taskId)) return;
    const row = this.getTaskRow(taskId);
    if (row === undefined || row.status !== 'active') return;
    const controller = new AbortController();
    const state: RunState = { controller, abortedByCommand: false };
    this.runs.set(taskId, state);
    const db = this.host.screwStore.database;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO task_runs (task_id, status, reason, started_at, ended_at, updated_at)
       VALUES (?, 'running', NULL, ?, NULL, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         status = 'running', reason = NULL, started_at = excluded.started_at,
         ended_at = NULL, updated_at = excluded.updated_at`,
    ).run(taskId, now, now);
    this.ensureNodes(taskId);
    this.recordNodeEvent(taskId, 'node-pi', 'assignment', '任务开始执行，准备调度。', '操作员', 'Pi', []);
    void this.runTask(taskId, state).catch(() => undefined).finally(() => {
      if (this.runs.get(taskId) === state) this.runs.delete(taskId);
    });
  }

  private async runTask(taskId: string, state: RunState): Promise<void> {
    let result: Awaited<ReturnType<Context['screwEngine']['runTask']>> | undefined;
    try {
      const config = this.taskConfig(taskId);
      const workers = Number(config.budget?.workers ?? 3);
      result = await this.host.screwEngine.runTask(taskId, {
        signal: state.controller.signal,
        maxWorkers: Math.max(1, Math.min(8, workers)),
        maxSteps: 100,
        leaseMs: 60_000,
      });
      const task = this.getTaskRow(taskId);
      if (task === undefined) return;
      if (!state.abortedByCommand && task.status === 'active') {
        if (result.reason === 'max-steps-reached') {
          this.host.screwStore.afterCommit(() => setImmediate(() => this.schedule(taskId)));
        } else {
          // Never present an unsafe active task as finished: wait for the
          // operator with an explicit reason.
          try {
            this.host.screwEngagement.transitionTask(taskId, 'pause', 'engine');
          } catch {
            // A concurrent pause/end command wins.
          }
          this.updateNodes(taskId, (node) =>
            node.status === 'running' || node.status === 'queued'
              ? { status: 'paused', waitReason: (result?.reason ?? '等待操作员').slice(0, 500) }
              : {},
          );
        }
      }
      if (['completed', 'failed', 'cancelled'].includes(task.status)) {
        const finalStatus = task.status === 'failed' ? 'failed' : task.status === 'cancelled' ? 'cancelled' : 'completed';
        this.updateNodes(taskId, (node) =>
          node.status === 'running' || node.status === 'queued' || node.status === 'waiting' || node.status === 'paused'
            ? { status: finalStatus, waitReason: null }
            : {},
        );
      }
    } catch (error) {
      if (!state.abortedByCommand) {
        const task = this.getTaskRow(taskId);
        if (task?.status === 'active') {
          try {
            this.host.screwEngagement.transitionTask(taskId, 'pause', 'engine');
          } catch {
            // ignore concurrent state change
          }
          this.updateNodes(taskId, (node) => ({ status: 'failed', waitReason: '执行驱动异常' }), 'error');
          this.recordNodeEvent(
            taskId,
            'node-pi',
            'error',
            `执行驱动异常：${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
            'Pi',
            '操作员',
            [],
          );
        }
      }
    } finally {
      try {
        const now = new Date().toISOString();
        this.host.screwStore.database
          .prepare(
            `UPDATE task_runs SET status = ?, reason = ?, ended_at = ?, updated_at = ? WHERE task_id = ?`,
          )
          .run(
            result?.status ?? 'failed',
            (result?.reason ?? (state.abortedByCommand ? 'aborted' : 'driver-error')).slice(0, 500),
            now,
            now,
            taskId,
          );
      } catch {
        // Best-effort metadata update; execution state remains readable.
      }
    }
  }

  // -------------------------------------------------------------------------
  // Execution projection (EXE-01 / EXE-02)
  // -------------------------------------------------------------------------

  private ensureNodes(taskId: string): void {
    const row = this.getTaskRow(taskId);
    if (row === undefined) return;
    const db = this.host.screwStore.database;
    const config = this.taskConfig(taskId);
    const workerModel = String(config.models?.worker ?? 'unconfigured');
    const plannerModel = String(config.models?.planner ?? 'unconfigured');
    const piModel = String(config.models?.pi ?? 'unconfigured');
    const now = new Date().toISOString();
    const insert = db.prepare(
      `INSERT OR IGNORE INTO task_nodes
        (task_id, node_id, round, role, label, model_id, assignment, status,
         wait_reason, approval_id, version, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, 'idle', NULL, NULL, 1, ?)`,
    );
    insert.run(taskId, 'node-pi', 'pi', 'Pi 调度', piModel, '会话目标与调度', now);
    insert.run(taskId, 'node-planner', 'planner', 'Planner', plannerModel, '分解目标并规划意图', now);
    const workers = Math.max(1, Math.min(8, Number(config.budget?.workers ?? 3)));
    for (let index = 1; index <= workers; index += 1) {
      insert.run(
        taskId,
        `node-worker-${index}`,
        'worker',
        `Worker ${String(index).padStart(2, '0')}`,
        workerModel,
        '执行已领取的意图',
        now,
      );
    }
  }

  private updateNodes(
    taskId: string,
    change: (node: NodeRow) => { status?: NodeView['status']; waitReason?: string | null },
    kind: NodeRecordKind = 'progress',
  ): void {
    this.ensureNodes(taskId);
    const db = this.host.screwStore.database;
    const rows = db.prepare('SELECT * FROM task_nodes WHERE task_id = ? ORDER BY node_id').all(taskId) as unknown as NodeRow[];
    for (const row of rows) {
      const patch = change(row);
      if (patch.status === undefined && patch.waitReason === undefined) continue;
      if (patch.status === undefined && patch.waitReason === row.wait_reason) continue;
      const status = patch.status ?? row.status;
      const waitReason = patch.waitReason === undefined ? row.wait_reason : patch.waitReason;
      if (status === row.status && waitReason === row.wait_reason) continue;
      db.prepare(
        `UPDATE task_nodes
         SET status = ?, wait_reason = ?, version = version + 1, updated_at = ?
         WHERE task_id = ? AND node_id = ?`,
      ).run(status, waitReason, new Date().toISOString(), taskId, row.node_id);
      const updated = db
        .prepare('SELECT * FROM task_nodes WHERE task_id = ? AND node_id = ?')
        .get(taskId, row.node_id) as unknown as NodeRow;
      this.host.screwEvents.append({
        type: 'execution.node_updated',
        sessionId: this.sessionForTask(taskId),
        taskId,
        nodeId: updated.node_id,
        payload: nodeView(updated) as unknown as JsonValue,
      });
    }
    void (kind as unknown);
  }

  private sessionForTask(taskId: string): string {
    const row = this.host.screwStore.database
      .prepare('SELECT session_id FROM chat_session_tasks WHERE task_id = ?')
      .get(taskId) as { session_id: string } | undefined;
    return row?.session_id ?? 'unknown-session';
  }

  private recordNodeEvent(
    taskId: string,
    nodeId: string,
    kind: NodeRecordKind,
    summary: string,
    sender: string,
    receiver: string,
    links: unknown[],
    round = 1,
  ): void {
    const db = this.host.screwStore.database;
    const max = db
      .prepare('SELECT COALESCE(MAX(sequence), 0) + 1 AS next FROM task_node_records WHERE task_id = ?')
      .get(taskId) as { next: number };
    const node = db
      .prepare('SELECT * FROM task_nodes WHERE task_id = ? AND node_id = ?')
      .get(taskId, nodeId) as NodeRow | undefined;
    if (node === undefined) return;
    const occurredAt = new Date().toISOString();
    const event = this.host.screwEvents.appendWithFactory({
      type: 'execution.message',
      sessionId: this.sessionForTask(taskId),
      taskId,
      nodeId,
      payload: (eventId) => {
        db.prepare(
          `INSERT INTO task_node_records
            (event_id, task_id, node_id, round, sequence, occurred_at, sender, receiver,
             kind, summary, links_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          eventId,
          taskId,
          nodeId,
          round,
          max.next,
          occurredAt,
          sender,
          receiver,
          kind,
          summary.slice(0, 500),
          JSON.stringify(links),
        );
        return {
          eventId,
          taskId,
          nodeId,
          round,
          sequence: max.next,
          occurredAt,
          sender,
          receiver,
          kind,
          summary: summary.slice(0, 500),
          links,
        } as unknown as JsonValue;
      },
    });
    void event;
  }

  private budgetRows(taskId: string): { turns: number; toolCalls: number } {
    const db = this.host.screwStore.database;
    const rows = db
      .prepare(
        "SELECT unit, limit_value, used_value, reserved_value FROM budget_accounts WHERE scope_kind = 'task' AND scope_id = ?",
      )
      .all(taskId) as Array<{ unit: string; limit_value: number; used_value: number; reserved_value: number }>;
    const turns = rows.find((row) => row.unit === 'turns');
    const toolCalls = rows.find((row) => row.unit === 'toolCalls');
    return {
      turns: (turns?.limit_value ?? 0) - (turns?.used_value ?? 0) - (turns?.reserved_value ?? 0),
      toolCalls: (toolCalls?.limit_value ?? 0) - (toolCalls?.used_value ?? 0) - (toolCalls?.reserved_value ?? 0),
    };
  }

  private budgetUsage(taskId: string): {
    limits: { workers: number; turns: number; calls: number };
    activeWorkers: number; usedTurns: number; usedCalls: number; version: number;
    allocatedTurns: number; allocatedToolCalls: number; reservedTurns: number;
    reservedCalls: number; topups: number;
  } {
    const db = this.host.screwStore.database;
    const config = this.taskConfig(taskId);
    const rows = db
      .prepare(
        "SELECT unit, limit_value, used_value, reserved_value FROM budget_accounts WHERE scope_kind = 'task' AND scope_id = ?",
      )
      .all(taskId) as Array<{ unit: string; limit_value: number; used_value: number; reserved_value: number }>;
    const turns = rows.find((row) => row.unit === 'turns');
    const calls = rows.find((row) => row.unit === 'toolCalls');
    const taskBudget = db
      .prepare('SELECT allocated_turns, allocated_tool_calls, topups FROM chat_task_budgets WHERE task_id = ?')
      .get(taskId) as { allocated_turns: number; allocated_tool_calls: number; topups: number } | undefined;
    const active = db
      .prepare("SELECT COUNT(*) AS count FROM task_nodes WHERE task_id = ? AND role = 'worker' AND status = 'running'")
      .get(taskId) as { count: number };
    const row = this.getTaskRow(taskId);
    const allocatedTurns = Math.max(turns?.limit_value ?? 0, taskBudget?.allocated_turns ?? 0);
    const allocatedCalls = Math.max(calls?.limit_value ?? 0, taskBudget?.allocated_tool_calls ?? 0);
    return {
      limits: {
        workers: Number(config.budget?.workers ?? 3),
        turns: allocatedTurns,
        calls: allocatedCalls,
      },
      activeWorkers: active.count,
      usedTurns: turns?.used_value ?? 0,
      usedCalls: calls?.used_value ?? 0,
      version: Math.max(1, row?.budget_version ?? 1),
      allocatedTurns,
      allocatedToolCalls: allocatedCalls,
      reservedTurns: turns?.reserved_value ?? 0,
      reservedCalls: calls?.reserved_value ?? 0,
      topups: taskBudget?.topups ?? 0,
    };
  }

  private currentRound(taskId: string): number {
    const row = this.host.screwStore.database
      .prepare('SELECT planner_round FROM task_runtime WHERE task_id = ?')
      .get(taskId) as { planner_round: number } | undefined;
    return Math.max(1, row?.planner_round ?? 1);
  }

  /** Session that owns this task, or undefined for a task outside chat sessions. */
  private sessionIdForTask(taskId: string): string | undefined {
    const row = this.host.screwStore.database
      .prepare('SELECT session_id FROM chat_session_tasks WHERE task_id = ? LIMIT 1')
      .get(taskId) as { session_id: string } | undefined;
    return row?.session_id;
  }

  /**
   * Web MUST event: intent.updated. The DTO is the same projection used by
   * GET /tasks/{taskId}/intents so event and list values cannot drift.
   */
  emitIntentUpdated(intentId: string, _workerId?: string): void {
    const db = this.host.screwStore.database;
    const payload = presentIntent(db, intentId);
    if (payload === undefined) return;
    const sessionId = this.sessionIdForTask(payload.taskId);
    if (sessionId === undefined) return;
    this.host.screwEvents.append({
      type: 'intent.updated',
      sessionId,
      taskId: payload.taskId,
      nodeId: payload.nodeId,
      payload: payload as unknown as JsonValue,
    });
  }

  /** Web MUST event: fact.created. Same DTO as GET /tasks/{taskId}/facts. */
  emitFactCreated(factId: string): void {
    const db = this.host.screwStore.database;
    const payload = presentFact(db, factId);
    if (payload === undefined) return;
    const sessionId = this.sessionIdForTask(payload.taskId);
    if (sessionId === undefined) return;
    this.host.screwEvents.append({
      type: 'fact.created',
      sessionId,
      taskId: payload.taskId,
      nodeId: payload.nodeId,
      payload: payload as unknown as JsonValue,
    });
  }

  /** Web MUST event: budget.updated. The version is bumped by BudgetService. */
  emitBudgetUpdated(taskId: string): void {
    const row = this.getTaskRow(taskId);
    if (row === undefined) return;
    const sessionId = this.sessionIdForTask(taskId);
    if (sessionId === undefined) return;
    this.host.screwEvents.append({
      type: 'budget.updated',
      sessionId,
      taskId,
      payload: this.budgetUsage(taskId) as unknown as JsonValue,
    });
  }

  getExecution(taskId: string): Record<string, unknown> {
    const db = this.host.screwStore.database;
    const row = this.getTaskRow(taskId);
    if (row === undefined) throw webNotFound(`Task not found: ${taskId}`);
    this.ensureNodes(taskId);
    const nodeRows = db
      .prepare(
        `SELECT * FROM task_nodes WHERE task_id = ?
         ORDER BY CASE role WHEN 'pi' THEN 0 WHEN 'planner' THEN 1 ELSE 2 END, node_id`,
      )
      .all(taskId) as unknown as NodeRow[];
    const nodes = nodeRows.map(nodeView);
    const edges = [{ from: 'node-pi', to: 'node-planner', label: '目标与反馈' }];
    for (const node of nodeRows.filter((item) => item.role === 'worker')) {
      edges.push({ from: 'node-planner', to: node.node_id, label: '分配意图' });
      edges.push({ from: node.node_id, to: 'node-planner', label: '返回结果' });
    }
    edges.push({ from: 'node-planner', to: 'node-pi', label: '进度与结论' });
    const count = (table: string): number => {
      const allowed = ['intents', 'facts', 'evidence', 'findings', 'activity'];
      if (!allowed.includes(table)) return 0;
      const result = db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE task_id = ?`).get(taskId) as { count: number };
      return result.count;
    };
    return {
      task: presentTask(db, row),
      nodes,
      edges,
      budget: this.budgetUsage(taskId),
      intents: count('intents'),
      facts: count('facts'),
      evidence: count('evidence'),
      findings: count('findings'),
      activity: count('activity'),
      version: Math.max(1, row.revision + 1),
    };
  }

  listNodeRecords(
    taskId: string,
    nodeId: string,
    query: { round?: number; query?: string; limit?: number; offset?: number } = {},
  ): { items: NodeRecordView[]; total: number } {
    const db = this.host.screwStore.database;
    if (this.getTaskRow(taskId) === undefined) throw webNotFound(`Task not found: ${taskId}`);
    const node = db
      .prepare('SELECT 1 AS found FROM task_nodes WHERE task_id = ? AND node_id = ?')
      .get(taskId, nodeId);
    if (node === undefined) throw webNotFound(`Node not found: ${nodeId}`);
    const where = ['task_id = ?', 'node_id = ?'];
    const params: Array<string | number> = [taskId, nodeId];
    if (query.round !== undefined) {
      where.push('round = ?');
      params.push(query.round);
    }
    if (query.query !== undefined && query.query.trim() !== '') {
      const term = `%${query.query.trim().replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
      where.push(
        "(lower(event_id) LIKE lower(?) ESCAPE '\\' OR lower(sender) LIKE lower(?) ESCAPE '\\' OR lower(receiver) LIKE lower(?) ESCAPE '\\' OR lower(summary) LIKE lower(?) ESCAPE '\\')",
      );
      params.push(term, term, term, term);
    }
    const sqlWhere = `WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS count FROM task_node_records ${sqlWhere}`).get(...params) as {
      count: number;
    };
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const rows = db
      .prepare(`SELECT * FROM task_node_records ${sqlWhere} ORDER BY sequence ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as Array<Parameters<typeof presentRecord>[0]>;
    return { items: rows.map(presentRecord), total: total.count };
  }

  // -------------------------------------------------------------------------
  // Approvals (APR-01..03)
  // -------------------------------------------------------------------------

  private approvalRow(id: string): WebApprovalRow | undefined {
    return this.host.screwStore.database
      .prepare('SELECT * FROM approvals WHERE id = ?')
      .get(id) as WebApprovalRow | undefined;
  }

  private emitApproval(approvalId: string, type: 'approval.requested' | 'approval.decided' = 'approval.decided'): void {
    const row = this.approvalRow(approvalId);
    if (row === undefined) return;
    const view = presentApproval(this.host.screwStore.database, row);
    if (view === undefined) return;
    this.host.screwEvents.append({
      type,
      sessionId: view.sessionId === 'unknown-session' ? null : view.sessionId,
      taskId: view.taskId,
      nodeId: view.nodeId === 'node-worker-1' ? view.nodeId : view.nodeId,
      payload: view as unknown as JsonValue,
    });
  }

  approvalView(approvalId: string, now: Date = new Date()): WebApprovalView {
    this.expireApprovals(now);
    const row = this.approvalRow(approvalId);
    if (row === undefined) throw webNotFound(`Approval not found: ${approvalId}`);
    return presentApproval(this.host.screwStore.database, row, now) as WebApprovalView;
  }

  listApprovals(
    query: {
      query?: string; taskId?: string; sessionId?: string; nodeId?: string; engagementId?: string;
      status?: string; from?: string; to?: string; limit?: number; offset?: number;
    },
  ): { items: WebApprovalView[]; total: number } {
    this.expireApprovals();
    const db = this.host.screwStore.database;
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (query.query !== undefined && query.query.trim() !== '') {
      const term = `%${query.query.trim().replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
      where.push(
        "(lower(a.id) LIKE lower(?) ESCAPE '\\' OR lower(COALESCE(a.title, a.summary)) LIKE lower(?) ESCAPE '\\' OR lower(a.summary) LIKE lower(?) ESCAPE '\\' OR lower(COALESCE(a.preview, a.summary)) LIKE lower(?) ESCAPE '\\' OR lower(a.capability) LIKE lower(?) ESCAPE '\\')",
      );
      params.push(term, term, term, term, term);
    }
    if (query.taskId !== undefined) {
      where.push('a.task_id = ?');
      params.push(query.taskId);
    }
    if (query.sessionId !== undefined) {
      where.push('cst.session_id = ?');
      params.push(query.sessionId);
    }
    if (query.nodeId !== undefined) {
      where.push('a.node_id = ?');
      params.push(query.nodeId);
    }
    if (query.engagementId !== undefined) {
      where.push('COALESCE(a.engagement_id, t.engagement_id) = ?');
      params.push(query.engagementId);
    }
    if (query.status !== undefined) {
      where.push('a.status = ?');
      params.push(query.status);
    }
    if (query.from !== undefined) {
      where.push('a.requested_at >= ?');
      params.push(new Date(`${query.from}T00:00:00.000+08:00`).toISOString());
    }
    if (query.to !== undefined) {
      where.push('a.requested_at <= ?');
      params.push(new Date(`${query.to}T23:59:59.999+08:00`).toISOString());
    }
    const sqlWhere = where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`;
    const from = `FROM approvals a
      JOIN tasks t ON t.id = a.task_id
      LEFT JOIN chat_session_tasks cst ON cst.task_id = a.task_id`;
    const total = db.prepare(`SELECT COUNT(*) AS count ${from} ${sqlWhere}`).get(...params) as { count: number };
    const limit = Math.max(1, Math.min(100, Math.trunc(query.limit ?? 20)));
    const offset = Math.max(0, Math.trunc(query.offset ?? 0));
    const rows = db
      .prepare(`SELECT a.* ${from} ${sqlWhere} ORDER BY a.requested_at DESC, a.id ASC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset) as unknown as WebApprovalRow[];
    return {
      items: rows.map((row) => presentApproval(db, row) as WebApprovalView),
      total: total.count,
    };
  }

  /** APR-04: same filters and order as the paged list, but all matching rows. */
  exportApprovals(query: {
    query?: string;
    taskId?: string;
    sessionId?: string;
    nodeId?: string;
    engagementId?: string;
    status?: string;
    from?: string;
    to?: string;
  }): WebApprovalView[] {
    const items: WebApprovalView[] = [];
    let offset = 0;
    for (;;) {
      const page = this.listApprovals({ ...query, limit: 100, offset });
      items.push(...page.items);
      if (page.items.length === 0 || items.length >= page.total) return items;
      offset += page.items.length;
    }
  }

  expireApprovals(now: Date = new Date()): number {
    const db = this.host.screwStore.database;
    const rows = db
      .prepare("SELECT id FROM approvals WHERE status = 'pending' AND expires_at <= ?")
      .all(now.toISOString()) as Array<{ id: string }>;
    let count = 0;
    for (const item of rows) {
      const result = db
        .prepare(
          `UPDATE approvals
           SET status = 'expired', version = version + 1, decided_at = ?, decided_by = 'system',
               decision_reason = '审批已过期', decision_source = 'timeout'
           WHERE id = ? AND status = 'pending'`,
        )
        .run(now.toISOString(), item.id);
      if (result.changes === 0) continue;
      count += 1;
      const row = this.approvalRow(item.id);
      if (row !== undefined) {
        this.settleNodeAfterApproval(row.task_id, item.id, now.toISOString());
        this.emitApproval(item.id);
        this.emitNodesForTask(row.task_id);
      }
    }
    return count;
  }

  private emitNodesForTask(taskId: string): void {
    const rows = this.host.screwStore.database
      .prepare('SELECT * FROM task_nodes WHERE task_id = ?')
      .all(taskId) as unknown as NodeRow[];
    for (const row of rows) {
      this.host.screwEvents.append({
        type: 'execution.node_updated',
        sessionId: this.sessionForTask(taskId),
        taskId,
        nodeId: row.node_id,
        payload: nodeView(row) as unknown as JsonValue,
      });
    }
  }

  /**
   * Move a node out of its "waiting for approval" state after one decision.
   * A Worker may issue several parallel tool calls, so if its node still has
   * another pending approval keep it waiting and point at the next request;
   * otherwise it is actively running again. Never mark a node completed here:
   * only onWorkerFinished() knows the Worker run really ended.
   */
  private settleNodeAfterApproval(taskId: string, approvalId: string, now: string): void {
    const db = this.host.screwStore.database;
    const approval = this.approvalRow(approvalId);
    if (approval === undefined) return;
    let nodeId: string | null = approval.node_id;
    if (approval.intent_id !== null) {
      const claimed = db
        .prepare('SELECT claimed_by FROM intents WHERE id = ?')
        .get(approval.intent_id) as { claimed_by: string | null } | undefined;
      if (claimed?.claimed_by !== null && claimed?.claimed_by !== undefined) {
        nodeId = `node-${claimed.claimed_by}`;
      }
    }
    if (nodeId === null || nodeId === '') return;
    const node = db
      .prepare('SELECT * FROM task_nodes WHERE task_id = ? AND node_id = ?')
      .get(taskId, nodeId) as NodeRow | undefined;
    if (node === undefined) return;
    if (node.approval_id !== null && node.approval_id !== approvalId) {
      // This node is still linked to a different pending approval.
      return;
    }
    const next = db
      .prepare(
        "SELECT id FROM approvals WHERE task_id = ? AND node_id = ? AND status = 'pending' ORDER BY requested_at ASC, id ASC LIMIT 1",
      )
      .get(taskId, nodeId) as { id: string } | undefined;
    if (next !== undefined) {
      db.prepare(
        `UPDATE task_nodes
         SET status = 'waiting', wait_reason = '等待审批', approval_id = ?,
             version = version + 1, updated_at = ?
         WHERE task_id = ? AND node_id = ?`,
      ).run(next.id, now, taskId, nodeId);
    } else {
      db.prepare(
        `UPDATE task_nodes
         SET status = 'running', wait_reason = NULL, approval_id = NULL,
             version = version + 1, updated_at = ?
         WHERE task_id = ? AND node_id = ?`,
      ).run(now, taskId, nodeId);
    }
  }

  decideApproval(
    approvalId: string,
    decision: 'approved' | 'denied',
    note: string | undefined,
    ifMatch: unknown,
    idempotencyKey: string,
  ): WebApprovalView {
    const expected = parseIfMatch(ifMatch);
    const result = this.idempotent(
      `POST /api/approvals/${approvalId}/decision|${idempotencyKey}`,
      webRequestHash({ ifMatch: expected, decision, note: note ?? null }),
      () => {
        this.expireApprovals();
        const db = this.host.screwStore.database;
        const row = this.approvalRow(approvalId);
        if (row === undefined) throw webNotFound(`Approval not found: ${approvalId}`);
        const current = presentApproval(db, row) as WebApprovalView;
        if (row.status !== 'pending') {
          throw new WebApplicationError(409, 'APPROVAL_CLOSED', '审批已处理、已过期或已撤回', {
            extras: { currentApproval: current as unknown as JsonValue },
          });
        }
        if (current.version !== expected) {
          throw new WebApplicationError(412, 'VERSION_CONFLICT', '审批版本已变化，请重新读取审批', {
            extras: { currentVersion: current.version },
          });
        }
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE approvals
           SET status = ?, decided_at = ?, decided_by = 'operator', decision_reason = ?,
               decision_source = 'operator', version = version + 1
           WHERE id = ? AND status = 'pending' AND version = ?`,
        ).run(decision, now, note ?? null, approvalId, expected);
        const updated = presentApproval(db, this.approvalRow(approvalId) as WebApprovalRow) as WebApprovalView;
        this.settleNodeAfterApproval(row.task_id, approvalId, now);
        this.emitApproval(approvalId);
        this.emitNodesForTask(row.task_id);
        return { statusCode: 200, body: updated };
      },
    );
    return result.body;
  }
}

export const WebM4Plugin: Plugin.Object<undefined> = {
  name: 'screw-web-m4',
  inject: [
    'screwStore',
    'screwChatSessions',
    'screwSettings',
    'screwEngagement',
    'screwEngine',
    'screwEvents',
    'screwIdempotency',
    'screwApprovals',
    'screwWebBatchB',
  ],
  async apply(ctx: Context): Promise<void> {
    const service = new WebM4Service(ctx);
    ctx.effect(() => () => service.dispose());
    ctx.effect(() => {
      const timer = setInterval(() => {
        try {
          service.expireApprovals();
        } catch {
          // Retried on the next sweep.
        }
      }, 5_000);
      timer.unref?.();
      return () => clearInterval(timer);
    });
    await service.start();
  },
};
