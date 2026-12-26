import { Service, type Context, type Plugin } from '@deepseek-ai/cordis';
import {
  createPushStream,
  type AgentRunEvent,
  type AgentRunHandle,
  type AgentRunOptions,
  type AgentRunRequest,
  type AgentRunResult,
  type AgentRuntime,
  type AgentRuntimeProbe,
  type AgentToolHandler,
  type AgentToolResult,
  type JsonObject,
} from '@screwllum/core';

const LAST_EVIDENCE_PLACEHOLDER = '{{lastEvidenceId}}';

export interface FakeToolCall {
  name: string;
  arguments?: JsonObject;
}

export interface FakePiConfig {
  toolCalls?: FakeToolCall[];
  summary?: string;
  status?: AgentRunResult['status'];
  /** Sequential per-run scripts. The first run consumes entry 0, then 1, ... */
  scripts?: FakePiRunScript[];
}

export interface FakePiRunScript {
  /** If set, the run fails when the requested role does not match. */
  role?: string;
  toolCalls?: FakeToolCall[];
  summary?: string;
  status?: AgentRunResult['status'];
  /** Optional delay before tool calls, used to observe overlapping Workers. */
  delayMs?: number;
}

/**
 * A scripted AgentRuntime for testing host orchestration without a model.
 * It is a real Cordis Service registered under the same name as the Pi plugin.
 */
export class FakePiService extends Service implements AgentRuntime {
  private readonly config: FakePiConfig;
  private scriptIndex = 0;
  activeRuns = 0;
  maxConcurrentRuns = 0;
  /** Requests observed by tests; useful for asserting snapshots passed to roles. */
  readonly requests: AgentRunRequest[] = [];

  constructor(ctx: Context, config: FakePiConfig) {
    super(ctx, 'screwPi');
    this.config = config;
  }

  async probe(): Promise<AgentRuntimeProbe> {
    return { runtime: 'fake-pi', available: true, version: '0.0.0-m0' };
  }

  run(
    request: AgentRunRequest,
    handler: AgentToolHandler,
    options?: AgentRunOptions,
  ): AgentRunHandle {
    const events = createPushStream<AgentRunEvent>();
    let cancelled = false;
    this.requests.push(request);
    const script = this.config.scripts?.[this.scriptIndex];
    this.scriptIndex += 1;
    const roleMismatch =
      script?.role !== undefined && script.role !== request.role
        ? `fake script expected role "${script.role}" but got "${request.role}"`
        : undefined;
    const toolCalls = script?.toolCalls ?? this.config.toolCalls ?? [];
    const summary = script?.summary ?? this.config.summary ?? 'fake runtime completed';
    const status = script?.status ?? this.config.status ?? 'completed';
    const delayMs = script?.delayMs ?? 0;

    this.activeRuns += 1;
    this.maxConcurrentRuns = Math.max(this.maxConcurrentRuns, this.activeRuns);

    const completed = (async (): Promise<AgentRunResult> => {
      const at = () => new Date().toISOString();
      let lastEvidenceId: string | undefined;
      try {
        events.push({ type: 'activity', at: at(), message: `fake:${request.role}:start` });
        if (roleMismatch !== undefined) {
          return { runId: request.runId, status: 'failed', error: roleMismatch };
        }
        if (delayMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(resolve, delayMs);
          });
        }

        for (let index = 0; index < toolCalls.length; index += 1) {
          if (cancelled) break;
          const call = toolCalls[index];
          if (call === undefined) continue;
          const args = resolveFakeToolArguments(call.arguments ?? {}, lastEvidenceId);
          const result = await handler(
            { callId: `fake-call-${index + 1}`, name: call.name, arguments: args },
            options?.signal,
          );
          const evidenceId = (result as AgentToolResult & { evidenceId?: unknown }).evidenceId;
          if (typeof evidenceId === 'string') lastEvidenceId = evidenceId;
          events.push({
            type: 'activity',
            at: at(),
            message: `fake:tool:${call.name}:${result.isError === true ? 'error' : 'ok'}`,
          });
        }

        if (cancelled) {
          return { runId: request.runId, status: 'cancelled', error: 'cancelled' };
        }
        return {
          runId: request.runId,
          status,
          summary,
        };
      } catch (error) {
        return {
          runId: request.runId,
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        };
      } finally {
        this.activeRuns -= 1;
        events.close();
      }
    })();

    options?.signal?.addEventListener(
      'abort',
      () => {
        cancelled = true;
      },
      { once: true },
    );

    return {
      runId: request.runId,
      events,
      completed,
      async cancel(): Promise<void> {
        cancelled = true;
      },
    };
  }
}

function resolveFakeToolArguments(value: unknown, lastEvidenceId: string | undefined): JsonObject {
  const replace = (item: unknown): unknown => {
    if (typeof item === 'string') {
      return lastEvidenceId === undefined
        ? item
        : item.split(LAST_EVIDENCE_PLACEHOLDER).join(lastEvidenceId);
    }
    if (Array.isArray(item)) return item.map(replace);
    if (typeof item === 'object' && item !== null) {
      const result: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(item)) result[key] = replace(nested);
      return result;
    }
    return item;
  };
  return replace(value) as JsonObject;
}

export const FakePiPlugin: Plugin.Object<FakePiConfig | undefined> = {
  name: 'screw-fake-pi',
  apply(ctx: Context, config: FakePiConfig = {}): void {
    new FakePiService(ctx, config);
  },
};
