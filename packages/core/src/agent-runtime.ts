/**
 * Framework-independent contracts between Screwllum's host and an agent runtime.
 * Pi and the test fake both implement `AgentRuntime`; nothing here imports Pi or Cordis.
 */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export interface AgentToolSpec {
  name: string;
  label?: string;
  description: string;
  /** A JSON Schema object describing the tool arguments. */
  parameters: JsonObject;
}

export interface AgentToolCall {
  callId: string;
  name: string;
  arguments: JsonObject;
}

export interface AgentToolResult {
  content: string;
  isError?: boolean;
  details?: JsonValue;
}

export type AgentToolHandler = (
  call: AgentToolCall,
  signal?: AbortSignal,
) => Promise<AgentToolResult> | AgentToolResult;

export interface AgentBuiltinToolDecision {
  allow: boolean;
  reason?: string;
}

export interface AgentBuiltinToolAfterResult {
  /** Optional text appended to the builtin tool's output, e.g. an evidence id. */
  appendText?: string;
}

export interface AgentBuiltinToolContext {
  cwd?: string;
}

/**
 * Host-side pre/post hooks for Pi builtin tools. Builtin tools execute inside
 * the Pi worker; the runtime must consult this gate before execution and may
 * return an evidence annotation after execution.
 */
export interface AgentBuiltinToolGate {
  before(
    call: AgentToolCall,
    context?: AgentBuiltinToolContext,
    signal?: AbortSignal,
  ): Promise<AgentBuiltinToolDecision> | AgentBuiltinToolDecision;
  after(
    call: AgentToolCall,
    result: AgentToolResult,
    context?: AgentBuiltinToolContext,
    signal?: AbortSignal,
  ): Promise<AgentBuiltinToolAfterResult | void> | AgentBuiltinToolAfterResult | void;
}

export interface AgentRunOptions {
  signal?: AbortSignal;
  /** Present only when the caller allows Pi builtin tools for this run. */
  builtinToolGate?: AgentBuiltinToolGate;
}

export interface AgentUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface AgentRunRequest {
  runId: string;
  /** Role name such as planner, worker, verifier, or reporter. */
  role: string;
  prompt: string;
  systemPrompt?: string;
  tools: AgentToolSpec[];
  /** Worker-only: expose Pi's built-in tools in addition to custom tools. */
  builtinTools?: boolean;
  /** Optional model selector, for example "provider/model-id". */
  model?: string;
  /** Host files copied into the Worker's temporary scratch directory before spawn. */
  inputFiles?: AgentInputFile[];
}

export interface AgentInputFile {
  /** Relative file name inside the Worker scratch workspace. */
  name: string;
  /** Host-side source path; copied only for this run and never exposed as a tool. */
  path: string;
}

export interface AgentRunEvent {
  type: 'activity' | 'usage' | 'state';
  at: string;
  message?: string;
  usage?: AgentUsage;
  data?: JsonValue;
}

export type AgentRunStatus = 'completed' | 'failed' | 'cancelled' | 'exhausted';

export interface AgentRunResult {
  runId: string;
  status: AgentRunStatus;
  summary?: string;
  error?: string;
  usage?: AgentUsage;
}

export interface AgentRunHandle {
  readonly runId: string;
  /** Informational events from the agent runtime. The stream ends when the run settles. */
  readonly events: AsyncIterable<AgentRunEvent>;
  readonly completed: Promise<AgentRunResult>;
  cancel(reason?: string): Promise<void>;
}

export interface AgentRuntimeProbe {
  runtime: string;
  available: boolean;
  version?: string;
  detail?: string;
}

export interface AgentRuntime {
  probe(): Promise<AgentRuntimeProbe>;
  run(
    request: AgentRunRequest,
    handler: AgentToolHandler,
    options?: AgentRunOptions,
  ): AgentRunHandle;
}
