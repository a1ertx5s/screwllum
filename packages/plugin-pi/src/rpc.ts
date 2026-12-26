import type {
  AgentRunEvent,
  AgentRunRequest,
  AgentRunResult,
  AgentToolResult,
  ChatRuntimeEvent,
  JsonObject,
} from '@screwllum/core';

export const AGENT_RPC_PROTOCOL_VERSION = 1 as const;
type ProtocolVersion = typeof AGENT_RPC_PROTOCOL_VERSION;

export type PiThinkingLevel = 'off' | 'low' | 'medium' | 'high';

export interface WorkerReady {
  type: 'ready';
  protocolVersion: ProtocolVersion;
  runtime: 'pi';
  version: string;
  pid: number;
}

export interface WorkerToolCall {
  type: 'tool.call';
  protocolVersion: ProtocolVersion;
  requestId: string;
  callId: string;
  name: string;
  arguments: JsonObject;
}

export interface WorkerEvent {
  type: 'event';
  protocolVersion: ProtocolVersion;
  event: AgentRunEvent;
}

export interface WorkerBuiltinBefore {
  type: 'builtin.before';
  protocolVersion: ProtocolVersion;
  requestId: string;
  callId: string;
  toolName: string;
  input: JsonObject;
  cwd: string;
}

export interface WorkerBuiltinAfter {
  type: 'builtin.after';
  protocolVersion: ProtocolVersion;
  requestId: string;
  callId: string;
  toolName: string;
  input: JsonObject;
  result: AgentToolResult;
  cwd: string;
}

export interface WorkerResult {
  type: 'result';
  protocolVersion: ProtocolVersion;
  result: AgentRunResult & { piSessionFile?: string };
}

export interface WorkerChatEvent {
  type: 'chat.event';
  protocolVersion: ProtocolVersion;
  event: ChatRuntimeEvent;
}

export type WorkerToParent =
  | WorkerReady
  | WorkerToolCall
  | WorkerBuiltinBefore
  | WorkerBuiltinAfter
  | WorkerEvent
  | WorkerChatEvent
  | WorkerResult;

export interface ChatRpcConfig {
  sessionId: string;
  sessionDir: string;
  piSessionFile?: string;
}

export interface ParentRunStart {
  type: 'run.start';
  protocolVersion: ProtocolVersion;
  request: AgentRunRequest;
  chat?: ChatRpcConfig;
  runtime: {
    agentDir: string;
    provider: string;
    model: string;
    thinkingLevel: PiThinkingLevel;
  };
}

export interface ParentToolResult {
  type: 'tool.result';
  protocolVersion: ProtocolVersion;
  requestId: string;
  callId: string;
  result: AgentToolResult;
}

export interface ParentBuiltinDecision {
  type: 'builtin.decision';
  protocolVersion: ProtocolVersion;
  requestId: string;
  allow: boolean;
  reason?: string;
}

export interface ParentBuiltinResult {
  type: 'builtin.result';
  protocolVersion: ProtocolVersion;
  requestId: string;
  appendText?: string;
}

export interface ParentCancel {
  type: 'run.cancel';
  protocolVersion: ProtocolVersion;
  reason?: string;
}

export interface ParentShutdown {
  type: 'shutdown';
  protocolVersion: ProtocolVersion;
}

export type ParentToWorker =
  | ParentRunStart
  | ParentToolResult
  | ParentBuiltinDecision
  | ParentBuiltinResult
  | ParentCancel
  | ParentShutdown;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJsonObject(value: unknown): value is JsonObject {
  return isRecord(value);
}

function isProtocolMessage(
  value: unknown,
): value is Record<string, unknown> & { protocolVersion: number; type: string } {
  return (
    isRecord(value) &&
    value.protocolVersion === AGENT_RPC_PROTOCOL_VERSION &&
    typeof value.type === 'string'
  );
}

export function parseParentToWorker(line: string): ParentToWorker | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isProtocolMessage(value)) return undefined;
  switch (value.type) {
    case 'run.start': {
      const request = value.request;
      const runtime = value.runtime;
      if (!isRecord(request) || !isRecord(runtime)) return undefined;
      if (
        typeof request.runId !== 'string' ||
        typeof request.role !== 'string' ||
        typeof request.prompt !== 'string' ||
        !Array.isArray(request.tools)
      ) {
        return undefined;
      }
      if (
        typeof runtime.agentDir !== 'string' ||
        typeof runtime.provider !== 'string' ||
        typeof runtime.model !== 'string' ||
        typeof runtime.thinkingLevel !== 'string'
      ) {
        return undefined;
      }
      if (value.chat !== undefined) {
        const chat = value.chat;
        if (
          !isRecord(chat) ||
          typeof chat.sessionId !== 'string' ||
          typeof chat.sessionDir !== 'string' ||
          (chat.piSessionFile !== undefined && typeof chat.piSessionFile !== 'string')
        ) {
          return undefined;
        }
      }
      return value as unknown as ParentRunStart;
    }
    case 'tool.result': {
      if (
        typeof value.requestId !== 'string' ||
        typeof value.callId !== 'string' ||
        !isRecord(value.result) ||
        typeof value.result.content !== 'string'
      ) {
        return undefined;
      }
      return value as unknown as ParentToolResult;
    }
    case 'builtin.decision': {
      if (
        typeof value.requestId !== 'string' ||
        typeof value.allow !== 'boolean' ||
        (value.reason !== undefined && typeof value.reason !== 'string')
      ) {
        return undefined;
      }
      return value as unknown as ParentBuiltinDecision;
    }
    case 'builtin.result': {
      if (
        typeof value.requestId !== 'string' ||
        (value.appendText !== undefined && typeof value.appendText !== 'string')
      ) {
        return undefined;
      }
      return value as unknown as ParentBuiltinResult;
    }
    case 'run.cancel': {
      if (value.reason !== undefined && typeof value.reason !== 'string') return undefined;
      return value as unknown as ParentCancel;
    }
    case 'shutdown':
      return value as unknown as ParentShutdown;
    default:
      return undefined;
  }
}

export function parseWorkerToParent(line: string): WorkerToParent | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isProtocolMessage(value)) return undefined;
  switch (value.type) {
    case 'ready':
      if (typeof value.version !== 'string' || typeof value.pid !== 'number') return undefined;
      return value as unknown as WorkerReady;
    case 'tool.call':
      if (
        typeof value.requestId !== 'string' ||
        typeof value.callId !== 'string' ||
        typeof value.name !== 'string' ||
        !isJsonObject(value.arguments)
      ) {
        return undefined;
      }
      return value as unknown as WorkerToolCall;
    case 'event':
      if (!isRecord(value.event) || typeof value.event.type !== 'string') return undefined;
      return value as unknown as WorkerEvent;
    case 'chat.event': {
      if (!isRecord(value.event)) return undefined;
      const event = value.event;
      if (
        (event.type !== 'assistant.delta' && event.type !== 'assistant.message') ||
        typeof event.text !== 'string'
      ) {
        return undefined;
      }
      return value as unknown as WorkerChatEvent;
    }
    case 'builtin.before': {
      if (
        typeof value.requestId !== 'string' ||
        typeof value.callId !== 'string' ||
        typeof value.toolName !== 'string' ||
        typeof value.cwd !== 'string' ||
        !isJsonObject(value.input)
      ) {
        return undefined;
      }
      return value as unknown as WorkerBuiltinBefore;
    }
    case 'builtin.after': {
      if (
        typeof value.requestId !== 'string' ||
        typeof value.callId !== 'string' ||
        typeof value.toolName !== 'string' ||
        typeof value.cwd !== 'string' ||
        !isJsonObject(value.input) ||
        !isRecord(value.result) ||
        typeof value.result.content !== 'string'
      ) {
        return undefined;
      }
      return value as unknown as WorkerBuiltinAfter;
    }
    case 'result':
      if (!isRecord(value.result) || typeof value.result.runId !== 'string') return undefined;
      return value as unknown as WorkerResult;
    default:
      return undefined;
  }
}
