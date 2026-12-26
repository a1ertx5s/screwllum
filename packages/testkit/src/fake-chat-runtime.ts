import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import type {
  AgentRunResult,
  AgentToolHandler,
  AgentToolResult,
  ChatAgentRuntime,
  ChatRuntimeEvent,
  ChatTurnHandle,
  ChatTurnRequest,
  JsonObject,
} from '@screwllum/core';

export interface FakeChatToolCall {
  name: string;
  arguments?: JsonObject;
  /** Optional per-turn dynamic arguments, e.g. IDs returned by an earlier tool call. */
  resolveArguments?: (previous: FakeChatToolResultRecord[]) => JsonObject;
}

export interface FakeChatScript {
  toolCalls?: FakeChatToolCall[];
  assistantText?: string;
  delayMs?: number;
  status?: AgentRunResult['status'];
  error?: string;
}

export interface FakeChatRuntimeConfig {
  scripts?: FakeChatScript[];
  assistantText?: string;
  status?: AgentRunResult['status'];
}

export interface FakeChatToolResultRecord {
  callId: string;
  name: string;
  arguments: JsonObject;
  result: AgentToolResult;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export class FakeChatRuntimeService extends Service implements ChatAgentRuntime {
  private readonly config: FakeChatRuntimeConfig;
  private scriptIndex = 0;
  activeTurns = 0;
  maxConcurrentTurns = 0;
  readonly requests: ChatTurnRequest[] = [];
  readonly toolResults: FakeChatToolResultRecord[] = [];

  constructor(ctx: Context, config: FakeChatRuntimeConfig) {
    super(ctx, 'screwPiChat');
    this.config = config;
  }

  runTurn(
    request: ChatTurnRequest,
    handler: AgentToolHandler,
    options: { signal?: AbortSignal; onEvent?: (event: ChatRuntimeEvent) => void } = {},
  ): ChatTurnHandle {
    this.requests.push(request);
    const script = this.config.scripts?.[this.scriptIndex] ?? {};
    this.scriptIndex += 1;
    const controller = new AbortController();
    let aborted = false;
    const onExternalAbort = (): void => {
      aborted = true;
      controller.abort();
    };
    if (options.signal?.aborted === true) onExternalAbort();
    else options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    this.activeTurns += 1;
    this.maxConcurrentTurns = Math.max(this.maxConcurrentTurns, this.activeTurns);
    const runId = `fake-chat:${request.sessionId}:${request.turnId}`;
    let callIndex = 0;
    const completed = (async (): Promise<{
      runId: string;
      status: AgentRunResult['status'];
      summary?: string;
      error?: string;
      piSessionFile?: string;
    }> => {
      try {
        await Promise.resolve();
        await wait(script.delayMs ?? 0, controller.signal);
        if (aborted || controller.signal.aborted || script.status === 'cancelled') {
          return { runId, status: 'cancelled' };
        }
        if (script.status === 'failed' || script.status === 'exhausted') {
          return {
            runId,
            status: script.status,
            error: script.error ?? 'fake chat runtime failed',
          };
        }
        if (script.error !== undefined) {
          return { runId, status: 'failed', error: script.error };
        }
        const turnResults: FakeChatToolResultRecord[] = [];
        for (const toolCall of script.toolCalls ?? []) {
          if (aborted || controller.signal.aborted) return { runId, status: 'cancelled' };
          callIndex += 1;
          const call = {
            callId: `fake-chat-call-${callIndex}`,
            name: toolCall.name,
            arguments:
              toolCall.resolveArguments?.(turnResults) ?? toolCall.arguments ?? {},
          };
          const result = await handler(call, controller.signal);
          const record: FakeChatToolResultRecord = {
            callId: call.callId,
            name: call.name,
            arguments: call.arguments,
            result,
          };
          turnResults.push(record);
          this.toolResults.push(record);
          if (aborted || controller.signal.aborted) return { runId, status: 'cancelled' };
        }
        const text = script.assistantText ?? this.config.assistantText ?? 'fake chat completed';
        options.onEvent?.({ type: 'assistant.message', text });
        return {
          runId,
          status: script.status ?? this.config.status ?? 'completed',
          summary: text,
          piSessionFile:
            request.piSessionFile ?? `${request.sessionDir}/${request.sessionId}.pi.jsonl`,
        };
      } catch (error) {
        return {
          runId,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        };
      } finally {
        options.signal?.removeEventListener('abort', onExternalAbort);
        this.activeTurns -= 1;
      }
    })();

    return {
      completed,
      abort: async (): Promise<void> => {
        aborted = true;
        controller.abort();
        await completed.catch(() => {});
      },
    };
  }
}

export const FakeChatRuntimePlugin: Plugin.Object<FakeChatRuntimeConfig | undefined> = {
  name: 'screw-test-fake-chat-runtime',
  apply(ctx: Context, config?: FakeChatRuntimeConfig): void {
    new FakeChatRuntimeService(ctx, config ?? {});
  },
};
