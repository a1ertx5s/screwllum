import type {
  AgentRunResult,
  AgentToolHandler,
  AgentToolSpec,
} from './agent-runtime.js';

export type ChatRuntimeEvent =
  | { type: 'assistant.delta'; text: string }
  | { type: 'assistant.message'; text: string };

export interface ChatTurnRequest {
  sessionId: string;
  turnId: string;
  prompt: string;
  systemPrompt: string;
  tools: AgentToolSpec[];
  cwd: string;
  model?: string;
  sessionDir: string;
  piSessionFile?: string;
}

export interface ChatTurnResult extends AgentRunResult {
  piSessionFile?: string;
}

export interface ChatTurnHandle {
  readonly completed: Promise<ChatTurnResult>;
  abort(reason?: string): Promise<void>;
}

export interface ChatAgentRuntime {
  runTurn(
    request: ChatTurnRequest,
    handler: AgentToolHandler,
    options?: { signal?: AbortSignal; onEvent?: (event: ChatRuntimeEvent) => void },
  ): ChatTurnHandle;
}
