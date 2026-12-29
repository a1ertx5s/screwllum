import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Context, Service, type Plugin } from '@deepseek-ai/cordis';
import type {
  AgentRunResult,
  AgentToolHandler,
  ChatAgentRuntime,
  ChatRuntimeEvent,
  ChatTurnHandle,
  ChatTurnRequest,
  ChatTurnResult,
} from '@screwllum/core';
import {
  ApprovalPlugin,
  ArtifactPlugin,
  BudgetPlugin,
  ChatSessionsPlugin,
  EngagementPlugin,
  EnginePlugin,
  EvidencePlugin,
  EventsPlugin,
  FindingPlugin,
  IdempotencyPlugin,
  NotificationsPlugin,
  OperatorPlugin,
  PolicyPlugin,
  SettingsPlugin,
  StorePlugin,
  ToolsPlugin,
  WebBatchBPlugin,
  WebM3Plugin,
  WebM4Plugin,
  WebResultsPlugin,
  WorkspacePlugin,
} from '@screwllum/host';
import {
  FakePiPlugin,
  createTempWorkspace,
  type FakePiRunScript,
  type FakePiService,
  type TempWorkspace,
} from '@screwllum/testkit';
import { WebApiPlugin, findOpenApiContractPath, loadContract, type ContractValidator } from '../src/index.js';

export interface ScriptedChatScript {
  deltas?: string[];
  final?: string;
  delayMs?: number;
  hang?: boolean;
  fail?: boolean;
}

/**
 * Scripted ChatAgentRuntime for smoke/demo runs. No network/LLM is involved.
 */
export class ScriptedChatRuntime extends Service implements ChatAgentRuntime {
  readonly calls: ChatTurnRequest[] = [];
  private index = 0;

  constructor(
    ctx: Context,
    private readonly scripts: ScriptedChatScript[],
  ) {
    super(ctx, 'screwPiChat');
  }

  runTurn(
    request: ChatTurnRequest,
    _handler: AgentToolHandler,
    options: { signal?: AbortSignal; onEvent?: (event: ChatRuntimeEvent) => void } = {},
  ): ChatTurnHandle {
    const script = this.scripts[this.index++] ?? { final: 'scripted completed' };
    this.calls.push(request);
    const runId = `scripted:${request.turnId}`;
    const sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        let timer: NodeJS.Timeout | undefined;
        const done = (): void => {
          if (timer !== undefined) clearTimeout(timer);
          options.signal?.removeEventListener('abort', done);
          resolve();
        };
        timer = setTimeout(done, ms);
        options.signal?.addEventListener('abort', done, { once: true });
        if (options.signal?.aborted === true) done();
      });
    const completed = (async (): Promise<ChatTurnResult> => {
      if ((script.delayMs ?? 0) > 0) await sleep(script.delayMs ?? 0);
      if (script.hang === true) await sleep(10_000);
      if (options.signal?.aborted === true) return { runId, status: 'cancelled' };
      for (const text of script.deltas ?? []) {
        options.onEvent?.({ type: 'assistant.delta', text });
        await Promise.resolve();
      }
      const final = script.final ?? 'scripted completed';
      if (script.fail === true) {
        return { runId, status: 'failed', error: 'scripted runtime failure' };
      }
      options.onEvent?.({ type: 'assistant.message', text: final });
      return { runId, status: 'completed' as AgentRunResult['status'], summary: final };
    })();
    return {
      completed,
      abort: async (): Promise<void> => {
        // Cancellation is driven through the shared AbortSignal.
      },
    };
  }
}

export function scriptedChatPlugin(scripts: ScriptedChatScript[]): Plugin.Object<undefined> {
  return {
    name: 'test-scripted-chat-runtime',
    apply(ctx: Context): void {
      new ScriptedChatRuntime(ctx, scripts);
    },
  };
}

export interface Harness {
  ctx: Context;
  base: string;
  workspace: TempWorkspace;
  validator: ContractValidator;
  fakePi: FakePiService;
  close(): Promise<void>;
  api(
    path: string,
    init?: RequestInit & { json?: unknown },
  ): Promise<{ status: number; body: any; response: Response }>;
}

export async function createHarness(options: {
  freshSetup?: boolean;
  chatScripts?: ScriptedChatScript[];
  piScripts?: FakePiRunScript[];
}): Promise<Harness> {
  const workspace = createTempWorkspace('screwllum-web-cd-');
  // Fresh installs start with no pi directory. Keep the open SQLite DB outside it.
  const modelsPath = options.freshSetup ? workspace.path('pi', 'models.json') : workspace.path('models.json');
  if (!options.freshSetup) {
    writeFileSync(
      modelsPath,
      JSON.stringify({
        providers: {
          'local-gateway': {
            baseUrl: 'http://127.0.0.1:3425/v1',
            api: 'openai-completions',
            apiKey: 'sk-cd-secret',
            models: [{ id: 'auto/deepseek-v4.1-flash', name: 'DeepSeek Local' }],
          },
        },
      }),
    );
  }
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: workspace.path('screwllum.db') });
  await ctx.plugin(BudgetPlugin);
  await ctx.plugin(EngagementPlugin);
  await ctx.plugin(FindingPlugin);
  await ctx.plugin(PolicyPlugin);
  await ctx.plugin(EvidencePlugin, { dir: workspace.path('evidence') });
  await ctx.plugin(ApprovalPlugin, { ttlMs: 120_000, pollIntervalMs: 20 });
  await ctx.plugin(ToolsPlugin);
  await ctx.plugin(ChatSessionsPlugin);
  await ctx.plugin(ArtifactPlugin, { dir: workspace.path('artifacts') });
  await ctx.plugin(FakePiPlugin, { scripts: options.piScripts ?? [] });
  await ctx.plugin(EnginePlugin);
  await ctx.plugin(scriptedChatPlugin(options.chatScripts ?? []));
  await ctx.plugin(OperatorPlugin, {
    sessionDir: workspace.path('chat'),
    reportDir: workspace.path('reports'),
    webProfile: true,
    defaultApprovalMode: 'human',
    defaultLoopMode: 'single',
  });
  await ctx.plugin(EventsPlugin, {});
  await ctx.plugin(IdempotencyPlugin, {});
  await ctx.plugin(SettingsPlugin, { modelsJsonPath: modelsPath });
  await ctx.plugin(WorkspacePlugin);
  await ctx.plugin(NotificationsPlugin);
  await ctx.plugin(WebBatchBPlugin);
  await ctx.plugin(WebM3Plugin);
  await ctx.plugin(WebM4Plugin);
  await ctx.plugin(WebResultsPlugin);
  await ctx.plugin(WebApiPlugin, { host: '127.0.0.1', port: 0, heartbeatMs: 100 });
  const base = ctx.screwWebApi.url;
  const { validator } = loadContract(join(dirname(findOpenApiContractPath()), 'openapi.ops.yaml'));
  const api: Harness['api'] = async (path, init) => {
    const { json, ...rest } = init ?? {};
    const response = await fetch(base + path, {
      ...rest,
      ...(json === undefined
        ? {}
        : { body: JSON.stringify(json), headers: { 'content-type': 'application/json', ...(rest.headers ?? {}) } }),
    });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // leave as text
    }
    return { status: response.status, body, response };
  };
  return {
    ctx,
    base,
    workspace,
    validator,
    fakePi: ctx.get('screwPi') as unknown as FakePiService,
    api,
    close: async () => {
      await ctx.fiber.dispose();
      workspace.cleanup();
    },
  };
}

export function dayOffset(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = new Date(`${map.year}-${map.month}-${map.day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  check: () => Promise<T | undefined | false>,
  timeoutMs = 6_000,
  stepMs = 20,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await check();
    if (result !== undefined && result !== false) return result;
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await sleep(stepMs);
  }
}

export function assertSchema(validator: ContractValidator, name: string, value: unknown): void {
  const result = validator.validateSchema(name, value);
  if (!result.valid) {
    throw new Error(`${name}: ${JSON.stringify(result.errors.slice(0, 6))}`);
  }
}

export async function createSession(h: Harness, key: string): Promise<string> {
  const response = await h.api('/api/sessions', {
    method: 'POST',
    headers: { 'idempotency-key': key },
    json: {},
  });
  if (response.status !== 201) throw new Error(`createSession failed: ${JSON.stringify(response.body)}`);
  return response.body.sessionId as string;
}

export async function createTask(h: Harness, sessionId: string, keySuffix: string): Promise<{
  taskId: string;
  engagementId: string;
  defaultsVersion: number;
}> {
  const engagement = await h.api('/api/engagements', {
    method: 'POST',
    headers: { 'idempotency-key': `eng-${keySuffix}` },
    json: {
      name: 'M3M4 复核',
      owner: '文档组',
      scope: '已归档文档集合',
      exclusions: ['未发布资料'],
      validFrom: dayOffset(-5),
      validTo: dayOffset(5),
      policy: 'confirm_write',
      target: 'https://docs.example.test/archive',
    },
  });
  if (engagement.status !== 201) throw new Error(`createEngagement failed: ${JSON.stringify(engagement.body)}`);
  const options = await h.api('/api/tasks/create-options');
  const created = await h.api('/api/tasks', {
    method: 'POST',
    json: {
      clientRequestId: `create-${keySuffix}`,
      sessionId,
      attachmentIds: [],
      name: '文档站基线复核',
      objective: '核对文档清单并记录差异。',
      kind: 'general',
      engagementId: engagement.body.engagementId,
      engagementVersion: engagement.body.version,
      defaultsVersion: options.body.defaults.defaultsVersion,
    },
  });
  if (created.status !== 201) throw new Error(`createTask failed: ${JSON.stringify(created.body)}`);
  return {
    taskId: created.body.task.taskId,
    engagementId: engagement.body.engagementId,
    defaultsVersion: options.body.defaults.defaultsVersion,
  };
}
