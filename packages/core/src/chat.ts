import type { AgentToolResult, JsonObject, JsonValue } from './agent-runtime.js';

export const CHAT_SESSION_STATUSES = ['open', 'archived'] as const;
export type ChatSessionStatus = (typeof CHAT_SESSION_STATUSES)[number];
export type ChatApprovalMode = 'human' | 'self-approve';
export type ChatLoopMode = 'single' | 'autonomous';

export interface ChatBudgetEnvelope {
  maxTotalTurns: number;
  maxTotalToolCalls: number;
  maxTopups: number;
}

export interface ChatBudgetState {
  allocatedTurns: number;
  allocatedToolCalls: number;
  topups: number;
}

export interface ChatSessionRecord {
  id: string;
  title: string | null;
  status: ChatSessionStatus;
  pinned: boolean;
  version: number;
  engagementId: string | null;
  taskId: string | null;
  activeTaskId: string | null;
  piSessionFile: string | null;
  model: string | null;
  approvalMode: ChatApprovalMode;
  loopMode: ChatLoopMode;
  maxLoopIterations: number;
  /** Session-level automatic Operator continuation. */
  autoContinue: boolean;
  /** A task event or an enabling action is waiting for the current turn/task to settle. */
  autoContinuePending: boolean;
  /** Monotonic trigger generation used to coalesce events without a turn limit. */
  autoContinueGeneration: number;
  budgetEnvelope: ChatBudgetEnvelope;
  budgetState: ChatBudgetState;
  activeTurnId: string | null;
  turnLeaseExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
  archivedAt: string | null;
}

export interface ChatMessageRecord {
  id: number;
  sessionId: string;
  turnId: string;
  seq: number;
  role: 'user' | 'assistant' | 'tool' | 'status';
  content: JsonValue;
  createdAt: string;
}

export interface ChatToolCallRecord {
  id: string;
  sessionId: string;
  turnId: string;
  callId: string;
  toolName: string;
  arguments: JsonObject;
  result: JsonValue | null;
  isError: boolean | null;
  status: 'running' | 'completed' | 'error' | 'aborted';
  startedAt: string;
  finishedAt: string | null;
}

export type ChatTurnEvent =
  | { type: 'turn.started'; sessionId: string; turnId: string }
  | { type: 'user.message'; content: string }
  | { type: 'assistant.delta'; text: string }
  | { type: 'assistant.message'; text: string }
  | { type: 'tool.started'; callId: string; name: string; arguments: JsonObject }
  | { type: 'tool.finished'; callId: string; name: string; result: AgentToolResult }
  | { type: 'session.task_bound'; sessionId: string; taskId: string; engagementId: string }
  | { type: 'turn.finished'; status: 'completed' | 'aborted' | 'failed'; error?: string }
  | {
      type: 'loop.finished';
      status:
        | 'completed'
        | 'failed'
        | 'cancelled'
        | 'blocked'
        | 'max-iterations'
        | 'aborted';
      iterations: number;
      reason?: string;
    };
