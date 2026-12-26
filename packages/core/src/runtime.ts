import type { AgentToolResult, JsonObject, JsonValue } from './agent-runtime.js';

export const FACT_SOURCES = [
  'target_response',
  'tool_output',
  'third_party_intel',
  'operator_input',
  'inference',
] as const;
export type FactSource = (typeof FACT_SOURCES)[number];

export const FACT_CONFIDENCES = ['observed', 'inferred'] as const;
export type FactConfidence = (typeof FACT_CONFIDENCES)[number];

export interface FactRecord {
  id: string;
  taskId: string;
  intentId: string | null;
  source: FactSource;
  confidence: FactConfidence;
  summary: string;
  detail: string | null;
  evidenceRefs: string[];
  createdAt: string;
}

export interface EvidenceRecord {
  id: string;
  taskId: string;
  sha256: string;
  mediaType: string;
  size: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export const WRAPUP_PHASES = [
  'exploring',
  'wrapup_pending',
  'wrapup_done',
  'stop_without_wrapup',
] as const;
export type WrapUpPhase = (typeof WRAPUP_PHASES)[number];

export const CHECKPOINT_ORIGINS = ['planner', 'host_fallback'] as const;
export type CheckpointOrigin = (typeof CHECKPOINT_ORIGINS)[number];

export interface TaskCheckpoint {
  id: string;
  taskId: string;
  summary: string;
  nextSteps: string[];
  openQuestions: string[];
  origin: CheckpointOrigin;
  createdAt: string;
}

export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'denied',
  'expired',
  'cancelled',
] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface ApprovalRecord {
  id: string;
  taskId: string;
  intentId: string | null;
  capability: string;
  actionDigest: string;
  risk: string;
  summary: string;
  details: JsonObject;
  status: ApprovalStatus;
  requestedAt: string;
  expiresAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionReason: string | null;
}

export interface ToolExecutionRequest {
  taskId: string;
  intentId: string;
  capability: string;
  actionDigest: string;
  params: JsonObject;
}

export interface ToolExecutionResult {
  ok: boolean;
  data?: JsonValue;
  error?: string;
}

/** Implemented by an execution plugin (built-in bounded http_probe executor). */
export interface ToolExecutor {
  readonly name: string;
  execute(
    request: ToolExecutionRequest,
    options?: { signal?: AbortSignal },
  ): Promise<ToolExecutionResult>;
}

export const TOOL_GATEWAY_ERROR_CODES = [
  'unknown_tool',
  'invalid_arguments',
  'task_not_found',
  'policy_denied',
  'policy_wait',
  'executor_unavailable',
  'approval_aborted',
  'approval_not_approved',
  'budget_exhausted',
  'execution_failed',
] as const;
export type ToolGatewayErrorCode = (typeof TOOL_GATEWAY_ERROR_CODES)[number];

/** The result returned to a Worker plus the evidence reference it may cite. */
export type ToolGatewayResult = AgentToolResult & {
  evidenceId?: string;
  approvalId?: string;
  /** Structured host-side failure, if any; safe to branch on in the Engine. */
  errorCode?: ToolGatewayErrorCode;
};
