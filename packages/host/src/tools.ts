import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  inferActionTarget,
  type ActionTarget,
  type AgentBuiltinToolAfterResult,
  type AgentToolCall,
  type AgentToolSpec,
  type JsonObject,
  type JsonValue,
  type ToolExecutionResult,
  type ToolExecutor,
  type ToolGatewayErrorCode,
  type ToolGatewayResult,
} from '@screwllum/core';
import type {} from './contracts.js';

const BUILTIN_READ_TOOLS = new Set(['read', 'grep', 'find', 'ls']);
const BUILTIN_MUTATE_TOOLS = new Set(['write', 'edit', 'bash', 'powershell']);
const BUILTIN_FILE_TOOLS = new Set(['read', 'write', 'edit', 'grep', 'find', 'ls']);

export interface BuiltinToolAuthorization {
  allow: boolean;
  reason?: string;
  budgetExhausted?: boolean;
}

export interface AuthorizeBuiltinToolInput {
  taskId: string;
  intentId: string;
  call: AgentToolCall;
  cwd?: string;
  signal?: AbortSignal;
}

export interface RecordBuiltinToolResultInput {
  taskId: string;
  intentId: string;
  call: AgentToolCall;
  result: { content: string; isError?: boolean };
  cwd?: string;
}

export const HTTP_PROBE_TOOL: AgentToolSpec = {
  name: 'http_probe',
  label: 'HTTP probe',
  description:
    'Send one bounded, read-only HTTP(S) GET request and return a summary plus an evidence id. Redirects must not be followed. Observational facts must cite the evidence id returned by this tool.',
  parameters: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Absolute http:// or https:// URL.' },
    },
    required: ['url'],
    additionalProperties: false,
  },
};

interface HttpProbeAction {
  url: string;
  target: ActionTarget;
  actionDigest: string;
  summary: string;
}

function parseHttpProbe(args: JsonObject): HttpProbeAction {
  const rawUrl = args.url;
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '' || rawUrl.length > 2_048) {
    throw new Error('http_probe requires a non-empty url of at most 2048 characters');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('http_probe url is not a valid absolute URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('http_probe only permits http:// and https:// URLs');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('http_probe URLs must not contain credentials');
  }
  const port = parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : Number(parsed.port);
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const target = inferActionTarget(host, port);
  const actionDigest = createHash('sha256')
    .update(`http_probe|GET|${parsed.href}`)
    .digest('hex');
  return {
    url: parsed.href,
    target,
    actionDigest,
    summary: `HTTP GET ${parsed.href}`,
  };
}

function errorResult(
  message: string,
  errorCode: ToolGatewayErrorCode,
  extra: Record<string, unknown> = {},
): ToolGatewayResult {
  return {
    content: JSON.stringify({ ok: false, error: message, errorCode, ...extra }),
    isError: true,
    errorCode,
    ...(typeof extra.approvalId === 'string' ? { approvalId: extra.approvalId } : {}),
    ...(typeof extra.evidenceId === 'string' ? { evidenceId: extra.evidenceId } : {}),
  };
}

function boundedContent(value: unknown): string {
  const text = JSON.stringify(value);
  return text.length > 8_000 ? `${text.slice(0, 8_000)}…` : text;
}

export interface ExecuteToolInput {
  taskId: string;
  intentId: string;
  call: AgentToolCall;
  signal?: AbortSignal;
}

/**
 * The only path from an Agent tool call to an external capability. It derives
 * the canonical action, asks ScopePolicy, waits for approval when required,
 * reserves one tool-call budget unit, delegates to the configured executor and
 * stores raw output as immutable evidence.
 */
export class ToolGatewayService extends Service {
  private readonly builtinReservations = new Map<
    string,
    { reservationId: string; capability: string }
  >();

  constructor(private readonly host: Context) {
    super(host, 'screwTools');
  }

  listWorkerTools(): AgentToolSpec[] {
    return [HTTP_PROBE_TOOL];
  }

  async executeTool(input: ExecuteToolInput): Promise<ToolGatewayResult> {
    if (input.call.name !== HTTP_PROBE_TOOL.name) {
      return errorResult(`Unknown tool "${input.call.name}"`, 'unknown_tool');
    }
    let action: HttpProbeAction;
    try {
      action = parseHttpProbe(input.call.arguments);
    } catch (error) {
      return errorResult(
        error instanceof Error ? error.message : String(error),
        'invalid_arguments',
      );
    }

    const task = this.host.screwEngagement.getTask(input.taskId);
    if (task === undefined) return errorResult(`Task not found: ${input.taskId}`, 'task_not_found');

    this.host.screwStore.appendActivity({
      kind: 'tool.requested',
      actor: 'agent',
      taskId: task.id,
      message: action.summary,
      data: { capability: 'http_probe', target: `${action.target.value}:${action.target.port ?? ''}` },
    });

    const decision = this.host.screwPolicy.checkAction({
      engagementId: task.engagementId,
      capability: 'http_probe',
      risk: 'passive',
      targets: [action.target],
    });
    if (decision.outcome === 'deny' || decision.outcome === 'wait') {
      this.host.screwStore.appendActivity({
        kind: 'tool.rejected',
        actor: 'policy',
        taskId: task.id,
        message: `http_probe rejected: ${decision.reasons.map((reason) => reason.code).join(', ')}`,
        data: { capability: 'http_probe', outcome: decision.outcome },
      });
      return errorResult(
        'Action rejected by scope policy',
        decision.outcome === 'wait' ? 'policy_wait' : 'policy_denied',
        { outcome: decision.outcome, reasons: decision.reasons },
      );
    }

    const executor = this.host.get('screwExecutor') as ToolExecutor | undefined;
    if (executor === undefined) {
      return errorResult(
        'No tool executor is configured.',
        'executor_unavailable',
      );
    }

    let approvalId: string | undefined;
    if (decision.outcome === 'needs_approval') {
      const approval = this.host.screwApprovals.request({
        taskId: task.id,
        intentId: input.intentId,
        capability: 'http_probe',
        actionDigest: action.actionDigest,
        risk: 'passive',
        summary: action.summary,
        details: {
          capability: 'http_probe',
          url: action.url,
          target: `${action.target.value}:${action.target.port ?? ''}`,
          actionDigest: action.actionDigest,
        },
      });
      approvalId = approval.id;
      let decided;
      try {
        decided = await this.host.screwApprovals.awaitDecision(approval.id, {
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error),
          'approval_aborted',
          { approvalId },
        );
      }
      if (decided.status !== 'approved') {
        this.host.screwStore.appendActivity({
          kind: 'tool.approval-blocked',
          actor: 'policy',
          taskId: task.id,
          message: `http_probe not executed: approval ${decided.status}.`,
          data: { approvalId, status: decided.status },
        });
        return errorResult(
          `Approval ${decided.status}`,
          'approval_not_approved',
          { approvalId, status: decided.status },
        );
      }
    }

    const reservation = this.host.screwBudget.reserve(
      { kind: 'task', id: task.id },
      { toolCalls: 1 },
    );
    if (!reservation.ok) {
      this.host.screwStore.appendActivity({
        kind: 'tool.budget-blocked',
        actor: 'budget',
        taskId: task.id,
        message: 'http_probe not executed because tool-call budget is insufficient.',
        data: { shortages: reservation.shortages as unknown as JsonValue },
      });
      return errorResult(
        'Insufficient toolCalls budget',
        'budget_exhausted',
        {
          shortages: reservation.shortages as unknown as JsonValue,
          ...(approvalId === undefined ? {} : { approvalId }),
        },
      );
    }

    let execution: ToolExecutionResult;
    try {
      execution = await executor.execute(
        {
          taskId: task.id,
          intentId: input.intentId,
          capability: 'http_probe',
          actionDigest: action.actionDigest,
          params: { url: action.url },
        },
        { ...(input.signal === undefined ? {} : { signal: input.signal }) },
      );
    } catch (error) {
      execution = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    this.host.screwBudget.settle(reservation.reservation.id, { toolCalls: 1 });

    if (!execution.ok) {
      this.host.screwStore.appendActivity({
        kind: 'tool.failed',
        actor: 'executor',
        taskId: task.id,
        message: execution.error ?? 'Tool execution failed.',
        data: {
          capability: 'http_probe',
          ...(approvalId === undefined ? {} : { approvalId }),
        },
      });
      return errorResult(
        execution.error ?? 'Tool execution failed',
        'execution_failed',
        { ...(approvalId === undefined ? {} : { approvalId }) },
      );
    }

    const evidence = this.host.screwEvidence.store({
      taskId: task.id,
      content: JSON.stringify({
        capability: 'http_probe',
        url: action.url,
        result: execution.data ?? null,
      }),
      mediaType: 'application/json',
      metadata: {
        taskId: task.id,
        intentId: input.intentId,
        capability: 'http_probe',
        actionDigest: action.actionDigest,
        ...(approvalId === undefined ? {} : { approvalId }),
      },
    });

    this.host.screwStore.appendActivity({
      kind: 'tool.executed',
      actor: 'executor',
      taskId: task.id,
      message: `http_probe executed; evidence ${evidence.id}.`,
      data: {
        capability: 'http_probe',
        url: action.url,
        evidenceId: evidence.id,
        ...(approvalId === undefined ? {} : { approvalId }),
      },
    });

    return {
      content: boundedContent({
        ok: true,
        evidenceId: evidence.id,
        data: execution.data ?? null,
        ...(approvalId === undefined ? {} : { approvalId }),
      }),
      evidenceId: evidence.id,
      ...(approvalId === undefined ? {} : { approvalId }),
    };
  }

  private builtinKey(taskId: string, callId: string): string {
    return `${taskId}:${callId}`;
  }

  private builtinRisk(toolName: string): 'passive' | 'active' | undefined {
    if (BUILTIN_READ_TOOLS.has(toolName)) return 'passive';
    if (BUILTIN_MUTATE_TOOLS.has(toolName)) return 'active';
    return undefined;
  }

  private builtinPathError(call: AgentToolCall, cwd: string | undefined): string | undefined {
    if (!BUILTIN_FILE_TOOLS.has(call.name)) return undefined;
    if (cwd === undefined || cwd === '') return 'Builtin file tools require the Worker workspace cwd';
    const rawPath = call.arguments.path;
    if (rawPath !== undefined && typeof rawPath !== 'string') return 'path must be a string';
    let candidate: string;
    try {
      candidate = resolve(cwd, rawPath ?? '.');
    } catch {
      return 'Invalid file path';
    }
    const rel = relative(cwd, candidate);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      return `Path escapes the Worker workspace: ${candidate}`;
    }
    try {
      const realCwd = realpathSync(cwd);
      let probe = candidate;
      while (!existsSync(probe)) {
        const parent = dirname(probe);
        if (parent === probe) break;
        probe = parent;
      }
      const realProbe = realpathSync(probe);
      const realRel = relative(realCwd, realProbe);
      if (realRel.startsWith('..') || isAbsolute(realRel)) {
        return `Path resolves outside the Worker workspace: ${candidate}`;
      }
    } catch {
      return 'Invalid file path';
    }
    return undefined;
  }

  private builtinSummary(call: AgentToolCall): string {
    if (call.name === 'bash' || call.name === 'powershell') {
      const command = typeof call.arguments.command === 'string' ? call.arguments.command : '';
      return `${call.name} command: ${command.slice(0, 500)}`;
    }
    if (typeof call.arguments.path === 'string') {
      return `${call.name} ${call.arguments.path}`;
    }
    const brief = JSON.stringify(call.arguments);
    return `${call.name} ${brief.slice(0, 300)}`;
  }

  /**
   * Host authority check for a Worker-executed Pi builtin tool. The worker
   * extension calls this before Pi is allowed to run the tool. This first
   * version uses per-tool risk mapping, workspace containment for file tools,
   * engagement risk acceptance, human approval and the same toolCalls ledger.
   */
  async authorizeBuiltinTool(input: AuthorizeBuiltinToolInput): Promise<BuiltinToolAuthorization> {
    const task = this.host.screwEngagement.getTask(input.taskId);
    if (task === undefined) return { allow: false, reason: `Task not found: ${input.taskId}` };
    const risk = this.builtinRisk(input.call.name);
    if (risk === undefined) {
      return {
        allow: false,
        reason: `No gateway policy adapter for builtin tool "${input.call.name}".`,
      };
    }
    const pathError = this.builtinPathError(input.call, input.cwd);
    if (pathError !== undefined) return { allow: false, reason: pathError };
    const engagement = this.host.screwEngagement.getEngagement(task.engagementId);
    if (engagement === undefined) return { allow: false, reason: 'Engagement not found' };
    if (!engagement.allowedRisks.includes(risk)) {
      return { allow: false, reason: `Risk "${risk}" is not allowed by the engagement.` };
    }

    const key = this.builtinKey(task.id, input.call.callId);
    if (this.builtinReservations.has(key)) {
      return { allow: false, reason: 'This builtin tool call was already authorized.' };
    }
    const capability = `builtin:${input.call.name}`;
    this.host.screwStore.appendActivity({
      kind: 'tool.requested',
      actor: 'agent',
      taskId: task.id,
      message: this.builtinSummary(input.call),
      data: { capability, toolName: input.call.name, risk },
    });

    if (!engagement.autoApproveRisks.includes(risk)) {
      const approval = this.host.screwApprovals.request({
        taskId: task.id,
        intentId: input.intentId,
        capability,
        actionDigest: createHash('sha256')
          .update(`builtin|${input.call.name}|${JSON.stringify(input.call.arguments)}`)
          .digest('hex'),
        risk,
        summary: this.builtinSummary(input.call),
        details: {
          toolName: input.call.name,
          input: input.call.arguments,
          ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
        },
      });
      let decided;
      try {
        decided = await this.host.screwApprovals.awaitDecision(approval.id, {
          ...(input.signal === undefined ? {} : { signal: input.signal }),
        });
      } catch (error) {
        return {
          allow: false,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
      if (decided.status !== 'approved') {
        this.host.screwStore.appendActivity({
          kind: 'tool.approval-blocked',
          actor: 'policy',
          taskId: task.id,
          message: `Builtin ${input.call.name} not executed: approval ${decided.status}.`,
          data: { approvalId: approval.id, status: decided.status, toolName: input.call.name },
        });
        return { allow: false, reason: `Approval ${decided.status}` };
      }
    }

    const reservation = this.host.screwBudget.reserve(
      { kind: 'task', id: task.id },
      { toolCalls: 1 },
    );
    if (!reservation.ok) {
      this.host.screwStore.appendActivity({
        kind: 'tool.budget-blocked',
        actor: 'budget',
        taskId: task.id,
        message: `Builtin ${input.call.name} not executed: toolCalls budget insufficient.`,
        data: {
          toolName: input.call.name,
          shortages: reservation.shortages as unknown as JsonValue,
        },
      });
      return { allow: false, reason: 'Insufficient toolCalls budget', budgetExhausted: true };
    }
    this.builtinReservations.set(key, {
      reservationId: reservation.reservation.id,
      capability,
    });
    this.host.screwStore.appendActivity({
      kind: 'tool.builtin-authorized',
      actor: 'toolgateway',
      taskId: task.id,
      message: `Builtin ${input.call.name} authorized for execution.`,
      data: { capability, toolName: input.call.name, risk },
    });
    return { allow: true };
  }

  /**
   * Capture a Worker-executed builtin result as Evidence and settle its budget
   * reservation. Returns a short evidence annotation that the Pi tool_result
   * hook appends to the model-visible tool output.
   */
  recordBuiltinToolResult(input: RecordBuiltinToolResultInput): AgentBuiltinToolAfterResult | undefined {
    const key = this.builtinKey(input.taskId, input.call.callId);
    const reservation = this.builtinReservations.get(key);
    if (reservation === undefined) return undefined;
    this.builtinReservations.delete(key);
    this.host.screwBudget.settle(reservation.reservationId, { toolCalls: 1 });

    const raw = typeof input.result.content === 'string' ? input.result.content : String(input.result.content);
    const truncated = raw.length > 100_000;
    const content = JSON.stringify({
      toolName: input.call.name,
      input: input.call.arguments,
      isError: input.result.isError === true,
      result: truncated ? raw.slice(0, 100_000) : raw,
      truncated,
    });
    const actionDigest = createHash('sha256')
      .update(`builtin|${input.call.name}|${JSON.stringify(input.call.arguments)}`)
      .digest('hex');
    try {
      const evidence = this.host.screwEvidence.store({
        taskId: input.taskId,
        content,
        mediaType: 'application/json',
        metadata: {
          taskId: input.taskId,
          intentId: input.intentId,
          capability: `builtin:${input.call.name}`,
          toolName: input.call.name,
          actionDigest,
          toolCallId: input.call.callId,
          ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
        },
      });
      this.host.screwStore.appendActivity({
        kind: 'tool.executed',
        actor: 'toolgateway',
        taskId: input.taskId,
        message: `Builtin ${input.call.name} executed; evidence ${evidence.id}.`,
        data: { capability: reservation.capability, toolName: input.call.name, evidenceId: evidence.id },
      });
      return { appendText: `\n[screwllum evidenceId=${evidence.id}]` };
    } catch (error) {
      this.host.screwStore.appendActivity({
        kind: 'tool.evidence-failed',
        actor: 'toolgateway',
        taskId: input.taskId,
        message: `Builtin ${input.call.name} evidence could not be stored: ${
          error instanceof Error ? error.message : String(error)
        }`,
        data: { toolName: input.call.name },
      });
      return undefined;
    }
  }
}

export const ToolsPlugin: Plugin.Object<undefined> = {
  name: 'screw-tools',
  inject: [
    'screwStore',
    'screwEngagement',
    'screwPolicy',
    'screwBudget',
    'screwApprovals',
    'screwEvidence',
  ],
  apply(ctx: Context): void {
    new ToolGatewayService(ctx);
  },
};
