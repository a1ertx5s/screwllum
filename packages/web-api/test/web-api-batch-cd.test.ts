import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { Service, type Plugin } from '@deepseek-ai/cordis';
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
import { WebApiPlugin, findOpenApiContractPath, loadContract, type ContractValidator, type ProblemBody } from '../src/index.js';

interface ScriptedChatScript {
  deltas?: string[];
  final?: string;
  delayMs?: number;
  hang?: boolean;
  fail?: boolean;
  /** Emit these deltas when the signal aborts, to test late-runtime-event fencing. */
  afterAbortDeltas?: string[];
}

/**
 * A small scripted ChatAgentRuntime used for Turn tests. It emits optional
 * assistant.delta chunks before the full assistant.message.
 */
class ScriptedChatRuntime extends Service implements ChatAgentRuntime {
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
    if (script.afterAbortDeltas !== undefined) {
      options.signal?.addEventListener(
        'abort',
        () => {
          for (const text of script.afterAbortDeltas ?? []) {
            options.onEvent?.({ type: 'assistant.delta', text });
          }
        },
        { once: true },
      );
    }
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
        // The shared AbortSignal passed by the caller is the cancellation path.
      },
    };
  }
}

function scriptedChatPlugin(scripts: ScriptedChatScript[]): Plugin.Object<undefined> {
  return {
    name: 'test-scripted-chat-runtime',
    apply(ctx: Context): void {
      new ScriptedChatRuntime(ctx, scripts);
    },
  };
}

function dayOffset(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = new Date(`${map.year}-${map.month}-${map.day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor<T>(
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

interface Harness {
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

async function createHarness(options: {
  chatScripts?: ScriptedChatScript[];
  piScripts?: FakePiRunScript[];
  storePath?: string;
  workspace?: TempWorkspace;
}): Promise<Harness> {
  const workspace = options.workspace ?? createTempWorkspace('screwllum-web-cd-');
  const storePath = options.storePath ?? workspace.path('screwllum.db');
  const modelsPath = workspace.path('models.json');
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
  const ctx = new Context();
  await ctx.plugin(StorePlugin, { path: storePath });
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
    },
  };
}

function assertSchema(validator: ContractValidator, name: string, value: unknown): void {
  const result = validator.validateSchema(name, value);
  assert.equal(result.valid, true, `${name}: ${JSON.stringify(result.errors.slice(0, 6))}`);
}

async function createSession(h: Harness, key: string): Promise<string> {
  const response = await h.api('/api/sessions', {
    method: 'POST',
    headers: { 'idempotency-key': key },
    json: {},
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.sessionId as string;
}

async function createTask(h: Harness, sessionId: string, keySuffix: string): Promise<{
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
  assert.equal(engagement.status, 201, JSON.stringify(engagement.body));
  const options = await h.api('/api/tasks/create-options');
  assert.equal(options.status, 200);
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
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return {
    taskId: created.body.task.taskId,
    engagementId: engagement.body.engagementId,
    defaultsVersion: options.body.defaults.defaultsVersion,
  };
}

test('M3 persistent Web Turns stream, stop, retry and recover', async (t) => {
  const harness = await createHarness({
    chatScripts: [
      { deltas: ['你好，', '这是完整回复。'], final: '你好，这是完整回复。' },
      { hang: true, afterAbortDeltas: ['迟到的增量'] },
      { deltas: ['重试成功'], final: '重试成功' },
      { final: '第三轮回复' },
    ],
  });
  const { ctx, api, validator } = harness;
  try {
    const sessionId = await createSession(harness, 'cd-session-1');

    await t.test('POST message returns 202 queued, streams events and persists messages', async () => {
      const before = ctx.screwEvents.headSeq();
      const sent = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-1' },
        json: { taskId: null, text: '你好，请回复' },
      });
      assert.equal(sent.status, 202, JSON.stringify(sent.body));
      assertSchema(validator, 'Turn', sent.body);
      assert.equal(sent.body.status, 'queued');
      assert.equal(sent.body.attempt, 1);
      assert.equal(sent.body.taskId, null);
      assert.equal(sent.body.userMessageId.includes('msg_'), true);
      assert.equal(sent.body.assistantMessageId.includes('msg_'), true);
      const turnId = sent.body.turnId as string;

      const completed = await waitFor(async () => {
        const current = await api(`/api/sessions/${sessionId}/turns/${turnId}`);
        return current.body.status === 'completed' ? current.body : undefined;
      });
      assertSchema(validator, 'Turn', completed);
      assert.equal(completed.retryable, false);
      assert.equal(completed.version >= 3, true);
      assert.equal(completed.userMessageId, sent.body.userMessageId);
      assert.equal(completed.assistantMessageId, sent.body.assistantMessageId);

      const page = await api(`/api/sessions/${sessionId}/messages`);
      assert.equal(page.status, 200);
      assertSchema(validator, 'MessagePage', page.body);
      assert.equal(page.body.total, 2);
      const [userMessage, assistantMessage] = page.body.items;
      assertSchema(validator, 'Message', userMessage);
      assertSchema(validator, 'Message', assistantMessage);
      assert.equal(userMessage.role, 'user');
      assert.equal(userMessage.text, '你好，请回复');
      assert.equal(userMessage.state, 'complete');
      assert.equal(userMessage.turnId, turnId);
      assert.equal(assistantMessage.role, 'assistant');
      assert.equal(assistantMessage.text, '你好，这是完整回复。');
      assert.equal(assistantMessage.state, 'complete');
      assert.ok(userMessage.sequence < assistantMessage.sequence);
      assert.equal(assistantMessage.lastIndex, 2);

      const events = ctx.screwEvents.readAfter(before).filter((event) => event.turnId === turnId);
      for (const event of events) assertSchema(validator, 'EventEnvelope', event);
      const types = events.map((event) => event.type);
      assert.ok(types.includes('turn.started'));
      assert.ok(types.includes('user.message'));
      assert.ok(types.includes('assistant.delta'));
      assert.ok(types.includes('assistant.message'));
      const deltas = events.filter((event) => event.type === 'assistant.delta');
      assert.deepEqual(
        deltas.map((event) => (event.payload as { index: number }).index),
        [1, 2],
      );
      assert.deepEqual(
        deltas.map((event) => (event.payload as { text: string }).text),
        ['你好，', '这是完整回复。'],
      );
      const full = events.find((event) => event.type === 'assistant.message');
      assert.equal((full?.payload as { text: string }).text, '你好，这是完整回复。');
      const finished = events.find((event) => event.type === 'turn.finished');
      assert.equal((finished?.payload as { status: string }).status, 'completed');

      const detail = await api(`/api/sessions/${sessionId}`);
      assert.equal(detail.status, 200);
      assertSchema(validator, 'SessionDetail', detail.body);
      assert.equal(detail.body.activeTurn, null);
    });

    await t.test('idempotency replay and TURN_BUSY', async () => {
      const replay = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-1' },
        json: { taskId: null, text: '你好，请回复' },
      });
      assert.equal(replay.status, 202);
      assert.equal(replay.body.turnId.includes('turn_'), true);

      const conflict = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-1' },
        json: { taskId: null, text: '不同内容' },
      });
      assert.equal(conflict.status, 409);
      assert.equal(conflict.body.code, 'IDEMPOTENCY_CONFLICT');

      const missingKey = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        json: { taskId: null, text: 'missing key' },
      });
      assert.equal(missingKey.status, 400);

      const invalid = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-invalid' },
        json: { taskId: null, text: '   ' },
      });
      assert.equal(invalid.status, 422);
      assert.equal(invalid.body.code, 'VALIDATION_FAILED');

      const busyOne = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-2' },
        json: { taskId: null, text: '正在回复的消息' },
      });
      assert.equal(busyOne.status, 202);
      const busyTwo = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-3' },
        json: { taskId: null, text: '第二条消息' },
      });
      assert.equal(busyTwo.status, 409);
      assert.equal(busyTwo.body.code, 'TURN_BUSY');
      assert.equal(busyTwo.body.activeTurnId, busyOne.body.turnId);
      assertSchema(validator, 'Problem', busyTwo.body);
    });

    await t.test('stop aborts only the matching Turn and retry creates a new attempt', async () => {
      const page = await api(`/api/sessions/${sessionId}/messages?scope=session`);
      const busyMessage = (page.body.items as Array<{ turnId: string; role: string; text: string }>).find(
        (item) => item.role === 'user' && item.text === '正在回复的消息',
      );
      assert.ok(busyMessage !== undefined);
      const activeTurnId = busyMessage.turnId;
      const streaming = await api(`/api/sessions/${sessionId}/turns/${activeTurnId}`);
      assert.equal(streaming.body.status, 'streaming');

      const stopped = await api(`/api/sessions/${sessionId}/turns/${activeTurnId}/stop`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-stop-2' },
      });
      assert.equal(stopped.status, 200);
      assertSchema(validator, 'Turn', stopped.body);
      assert.equal(stopped.body.status, 'stopped');
      assert.equal(stopped.body.retryable, true);
      assert.equal(stopped.body.reason, '已手动停止');
      assert.equal(stopped.body.version, streaming.body.version + 1);
      const afterStop = await api(
        `/api/sessions/${sessionId}/messages?scope=session&limit=100`,
      );
      const stoppedAssistant = (afterStop.body.items as Array<Record<string, any>>).find(
        (item) => item.messageId === streaming.body.assistantMessageId,
      );
      assert.equal(stoppedAssistant?.state, 'stopped');
      assert.equal(String(stoppedAssistant?.text).includes('迟到的增量'), false);

      const retried = await api(`/api/sessions/${sessionId}/turns/${activeTurnId}/retry`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-retry-1' },
      });
      assert.equal(retried.status, 202);
      assertSchema(validator, 'Turn', retried.body);
      assert.notEqual(retried.body.turnId, activeTurnId);
      assert.equal(retried.body.userMessageId, streaming.body.userMessageId);
      assert.notEqual(retried.body.assistantMessageId, streaming.body.assistantMessageId);
      assert.equal(retried.body.attempt, 2);
      assert.equal(retried.body.status, 'queued');

      const completed = await waitFor(async () => {
        const current = await api(`/api/sessions/${sessionId}/turns/${retried.body.turnId}`);
        return current.body.status === 'completed' ? current.body : undefined;
      });
      assert.equal(completed.status, 'completed');

      const retryOfCompleted = await api(`/api/sessions/${sessionId}/turns/${retried.body.turnId}/retry`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-retry-completed' },
      });
      assert.equal(retryOfCompleted.status, 409);
      assert.equal(retryOfCompleted.body.code, 'STATE_CHANGED');

      const messages = await api(`/api/sessions/${sessionId}/messages?scope=session&limit=100`);
      const byTurn = (messages.body.items as Array<Record<string, unknown>>).filter(
        (item) => item.turnId === activeTurnId || item.turnId === retried.body.turnId,
      );
      assert.ok(byTurn.some((item) => item.turnId === activeTurnId && item.state === 'stopped'));
      assert.ok(byTurn.some((item) => item.turnId === retried.body.turnId && item.state === 'complete'));
    });

    await t.test('message scopes, task targeting and replyTo validation', async () => {
      const task = await createTask(harness, sessionId, 'scope-task');
      const scoped = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-task' },
        json: { taskId: task.taskId, text: '请针对这个任务回复' },
      });
      assert.equal(scoped.status, 202, JSON.stringify(scoped.body));
      assert.equal(scoped.body.taskId, task.taskId);
      await waitFor(async () => {
        const current = await api(`/api/sessions/${sessionId}/turns/${scoped.body.turnId}`);
        return current.body.status === 'completed' ? current.body : undefined;
      });
      const taskPage = await api(
        `/api/sessions/${sessionId}/messages?scope=task&taskId=${task.taskId}`,
      );
      assert.equal(taskPage.status, 200);
      assertSchema(validator, 'MessagePage', taskPage.body);
      assert.equal(taskPage.body.total, 2);
      assert.ok((taskPage.body.items as Array<{ taskId: string }>).every((item) => item.taskId === task.taskId));
      const scopedPage = await api(`/api/sessions/${sessionId}/messages?scope=session&limit=100`);
      assert.ok((scopedPage.body.items as Array<{ taskId: string | null }>).every((item) => item.taskId === null));
      const badScope = await api(`/api/sessions/${sessionId}/messages?scope=task`);
      assert.equal(badScope.status, 400);
      const extraTask = await api(`/api/sessions/${sessionId}/messages?scope=all&taskId=${task.taskId}`);
      assert.equal(extraTask.status, 400);

      const missingTask = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-nope-task' },
        json: { taskId: 'task_missing', text: '目标不存在' },
      });
      assert.equal(missingTask.status, 422);
      assert.equal(missingTask.body.code, 'REFERENCE_INVALID');

      const badReply = await api(`/api/sessions/${sessionId}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-bad-reply' },
        json: { taskId: null, text: '回复不存在', replyTo: 'msg_missing' },
      });
      assert.equal(badReply.status, 422);
      assert.equal(badReply.body.code, 'REFERENCE_INVALID');

      const noSession = await api('/api/sessions/session_missing/messages');
      assert.equal(noSession.status, 404);
      const noSessionSend = await api('/api/sessions/session_missing/messages', {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-missing-session' },
        json: { taskId: null, text: 'hello' },
      });
      assert.equal(noSessionSend.status, 404);
    });

    await t.test('restart marks pending Turns interrupted and allows retry', async () => {
      const before = await createSession(harness, 'cd-session-recovery');
      const sent = await api(`/api/sessions/${before}/messages`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-msg-recovery' },
        json: { taskId: null, text: '重启前请求' },
      });
      assert.equal(sent.status, 202);
      // Simulate a crash: force the rows to look like an in-flight turn at startup.
      ctx.screwStore.database
        .prepare("UPDATE chat_turns SET status = 'streaming' WHERE turn_id = ?")
        .run(sent.body.turnId);
      await harness.close();
      const second = await createHarness({
        chatScripts: [{ final: '恢复后的回复' }],
        storePath: harness.workspace.path('screwllum.db'),
        workspace: harness.workspace,
      });
      try {
        const recovered = await second.api(`/api/sessions/${before}/turns/${sent.body.turnId}`);
        assert.equal(recovered.status, 200);
        assert.equal(recovered.body.status, 'interrupted');
        assert.equal(recovered.body.retryable, true);
        const retried = await second.api(`/api/sessions/${before}/turns/${sent.body.turnId}/retry`, {
          method: 'POST',
          headers: { 'idempotency-key': 'cd-msg-recovery-retry' },
        });
        assert.equal(retried.status, 202);
        assert.equal(retried.body.attempt, 2);
        await waitFor(async () => {
          const current = await second.api(`/api/sessions/${before}/turns/${retried.body.turnId}`);
          return current.body.status === 'completed' ? current.body : undefined;
        });
      } finally {
        await second.close();
      }
      // Harness was already closed above; avoid double dispose.
      (harness as unknown as { close: () => Promise<void> }).close = async () => undefined;
    });
  } finally {
    await harness.close().catch(() => undefined);
    harness.workspace.cleanup();
  }
});

test('M4 task lifecycle, execution projection and approvals', async (t) => {
  const piScripts: FakePiRunScript[] = [
    {
      role: 'planner',
      toolCalls: [
        {
          name: 'screw_add_intents',
          arguments: {
            intents: [{ summary: '检查文档入口', priority: 1, dedupeKey: 'docs-entry' }],
          },
        },
      ],
      summary: 'planned one intent',
    },
    {
      role: 'worker',
      toolCalls: [
        {
          name: 'record_fact',
          arguments: {
            summary: '仅根据已有信息推断：入口可能存在差异',
            source: 'inference',
            confidence: 'inferred',
          },
        },
      ],
      summary: 'worker done',
    },
    { role: 'planner', summary: 'nothing new', toolCalls: [] },
    { role: 'planner', summary: 'nothing new again', toolCalls: [] },
  ];
  const harness = await createHarness({ piScripts });
  const { ctx, api, validator } = harness;
  try {
    const sessionId = await createSession(harness, 'cd-m4-session');
    const created = await createTask(harness, sessionId, 'cd-m4-task');
    const taskId = created.taskId;

    let version = 1;
    await t.test('execution starts as a sketch with a node topology and independent budget', async () => {
      const detail = await api(`/api/tasks/${taskId}`);
      assert.equal(detail.status, 200);
      assertSchema(validator, 'TaskDetail', detail.body);
      assert.equal(detail.body.task.version, 1);
      assert.deepEqual(detail.body.task.actions, ['start', 'configure']);

      const execution = await api(`/api/tasks/${taskId}/execution`);
      assert.equal(execution.status, 200);
      assertSchema(validator, 'Execution', execution.body);
      const nodeIds = execution.body.nodes.map((node: { nodeId: string }) => node.nodeId);
      assert.ok(nodeIds.includes('node-pi'));
      assert.ok(nodeIds.includes('node-planner'));
      assert.ok(nodeIds.includes('node-worker-1'));
      assert.equal(execution.body.budget.allocatedTurns, 15);
      assert.equal(execution.body.budget.allocatedToolCalls, 70);
      assert.equal(execution.body.budget.limits.turns, execution.body.budget.allocatedTurns);
      assert.equal(execution.body.budget.limits.calls, execution.body.budget.allocatedToolCalls);
      assert.equal(execution.body.budget.topups, 0);
      assert.equal(execution.body.version, 1);
    });

    await t.test('start validates If-Match, version, idempotency and activates the driver', async () => {
      const noHeader = await api(`/api/tasks/${taskId}/start`, { method: 'POST' });
      assert.equal(noHeader.status, 400);
      assert.equal(noHeader.body.code, 'BAD_REQUEST');
      const wrongVersion = await api(`/api/tasks/${taskId}/start`, {
        method: 'POST',
        headers: { 'if-match': '"9"', 'idempotency-key': 'cd-start-wrong' },
      });
      assert.equal(wrongVersion.status, 412);
      assert.equal(wrongVersion.body.code, 'VERSION_CONFLICT');
      assert.equal(wrongVersion.body.currentVersion, 1);
      assertSchema(validator, 'Problem', wrongVersion.body);

      const started = await api(`/api/tasks/${taskId}/start`, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'cd-start-1' },
      });
      assert.equal(started.status, 200, JSON.stringify(started.body));
      assertSchema(validator, 'Task', started.body);
      assert.equal(started.body.status, 'active');
      assert.deepEqual(started.body.actions, ['pause', 'end']);
      assert.equal(started.body.version, 2);
      version = started.body.version;

      const replay = await api(`/api/tasks/${taskId}/start`, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'cd-start-1' },
      });
      assert.equal(replay.status, 200);
      assert.equal(replay.body.version, 2);

      const paused = await waitFor(async () => {
        const current = await api(`/api/tasks/${taskId}`);
        return current.body.task.status === 'paused' ? current.body : undefined;
      });
      assert.equal(paused.task.status, 'paused');
      assert.deepEqual(paused.task.actions, ['resume', 'end', 'configure']);
      version = paused.task.version;
      assert.ok(version > 2);
    });

    await t.test('execution reflects nodes, message records and budget usage', async () => {
      const execution = await api(`/api/tasks/${taskId}/execution`);
      assert.equal(execution.status, 200);
      assertSchema(validator, 'Execution', execution.body);
      assert.equal(execution.body.task.status, 'paused');
      const nodes = execution.body.nodes as Array<Record<string, any>>;
      assert.equal(nodes.some((node) => node.role === 'planner'), true);
      assert.equal(execution.body.edges.length > 0, true);
      assert.equal(execution.body.intents, 1);
      assert.equal(execution.body.facts, 1);
      assert.equal(execution.body.budget.usedTurns >= 1, true);
      assert.equal(execution.body.budget.activeWorkers, 0);
      assert.equal(execution.body.budget.version >= 1, true);

      const page = await api(`/api/tasks/${taskId}/nodes/node-planner/events`);
      assert.equal(page.status, 200);
      assertSchema(validator, 'NodeRecordPage', page.body);
      assert.ok(page.body.total >= 2);
      assert.ok(page.body.items.every((item: Record<string, unknown>) => item.nodeId === 'node-planner'));
      const sequences = page.body.items.map((item: { sequence: number }) => item.sequence);
      assert.deepEqual(sequences, [...sequences].sort((a, b) => a - b));
      const byRound = await api(`/api/tasks/${taskId}/nodes/node-planner/events?round=1`);
      assert.equal(byRound.status, 200);
      assert.equal(byRound.body.total, page.body.total);
      const mismatchRound = await api(`/api/tasks/${taskId}/nodes/node-planner/events?round=2`);
      assert.equal(mismatchRound.status, 200);
      assert.ok(mismatchRound.body.total >= 0);
      const unknownNode = await api(`/api/tasks/${taskId}/nodes/node-unknown/events`);
      assert.equal(unknownNode.status, 404);
      const missingTask = await api('/api/tasks/task_missing/execution');
      assert.equal(missingTask.status, 404);

      const events = ctx.screwEvents.readAfter(0).filter((event) => event.taskId === taskId);
      const nodeUpdated = events.filter((event) => event.type === 'execution.node_updated');
      assert.ok(nodeUpdated.length > 0);
      assertSchema(validator, 'EventEnvelope', nodeUpdated[0]);
      const messageEvents = events.filter((event) => event.type === 'execution.message');
      assert.ok(messageEvents.length > 0);
      for (const event of [...nodeUpdated.slice(0, 5), ...messageEvents.slice(0, 5)]) {
        assertSchema(validator, 'EventEnvelope', event);
      }
      const recordEventIds = new Set(page.body.items.map((item: { eventId: string }) => item.eventId));
      assert.equal(messageEvents.some((event) => recordEventIds.has(event.eventId)), true);
      const taskUpdated = events.filter((event) => event.type === 'task.updated');
      assert.ok(taskUpdated.length > 0);
      for (const event of taskUpdated.slice(0, 3)) {
        const validation = validator.validateSchema('EventEnvelope', event);
        if (!validation.valid) {
          throw new Error(
            `task.updated invalid: ${JSON.stringify(event).slice(0, 1500)} errors=${JSON.stringify(validation.errors.slice(0, 12))}`,
          );
        }
      }
      const intentEvents = events.filter((event) => event.type === 'intent.updated');
      assert.ok(intentEvents.length >= 3);
      for (const event of intentEvents) assertSchema(validator, 'EventEnvelope', event);
      assert.deepEqual(
        intentEvents.map((event) => (event.payload as { version: number }).version),
        [1, 2, 3],
      );
      assert.equal((intentEvents.at(-1)?.payload as { status: string }).status, 'done');
      assert.equal(intentEvents[0]?.nodeId, 'node-planner');
      assert.equal(intentEvents[1]?.nodeId, 'node-worker-1');
      assert.ok(
        intentEvents.every(
          (event) => event.nodeId === (event.payload as { nodeId: string }).nodeId,
        ),
      );
      const factEvents = events.filter((event) => event.type === 'fact.created');
      assert.equal(factEvents.length, 1);
      assertSchema(validator, 'EventEnvelope', factEvents[0]);
      assert.equal(factEvents[0]?.nodeId, 'node-worker-1');
      assert.equal((factEvents[0]?.payload as { taskId: string }).taskId, taskId);
      assert.equal((factEvents[0]?.payload as { confidence: string }).confidence, 'inferred');
      const budgetEvents = events.filter((event) => event.type === 'budget.updated');
      assert.ok(budgetEvents.length > 0);
      for (const event of budgetEvents) assertSchema(validator, 'EventEnvelope', event);
      const budgetVersions = budgetEvents.map(
        (event) => (event.payload as { version: number }).version,
      );
      assert.equal(
        budgetVersions.every((value, index) => index === 0 || value > budgetVersions[index - 1]),
        true,
      );
      const activityEvents = events.filter((event) => event.type === 'activity.created');
      assert.ok(activityEvents.length > 0);
      for (const event of activityEvents) assertSchema(validator, 'EventEnvelope', event);
      assert.equal(activityEvents[0]?.eventId, (activityEvents[0]?.payload as { eventId: string }).eventId);
      assert.equal((activityEvents[0]?.payload as { taskId: string }).taskId, taskId);
    });

    await t.test('resume continues, pause stops scheduling, end reaches cancelled with a 202', async () => {
      const wrong = await api(`/api/tasks/${taskId}/resume`, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'cd-resume-wrong' },
      });
      assert.equal(wrong.status, 412);

      const resumed = await api(`/api/tasks/${taskId}/resume`, {
        method: 'POST',
        headers: { 'if-match': `"${version}"`, 'idempotency-key': 'cd-resume-1' },
      });
      assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
      assert.equal(resumed.body.status, 'active');
      version = resumed.body.version;

      const pausedAgain = await waitFor(async () => {
        const current = await api(`/api/tasks/${taskId}`);
        return current.body.task.status === 'paused' ? current.body : undefined;
      });
      version = pausedAgain.task.version;

      const ended = await api(`/api/tasks/${taskId}/end`, {
        method: 'POST',
        headers: { 'if-match': `"${version}"`, 'idempotency-key': 'cd-end-1' },
        json: {},
      });
      assert.equal(ended.status, 202, JSON.stringify(ended.body));
      assertSchema(validator, 'Task', ended.body);
      assert.equal(ended.body.status, 'closing');
      assert.deepEqual(ended.body.actions, []);

      const cancelled = await waitFor(async () => {
        const current = await api(`/api/tasks/${taskId}`);
        return current.body.task.status === 'cancelled' ? current.body : undefined;
      });
      assert.equal(cancelled.task.status, 'cancelled');
      assert.equal(cancelled.task.actions.length, 0);
      assert.notEqual(cancelled.endedAt, null);
      assert.equal(typeof cancelled.endReason, 'string');

      const secondEnd = await api(`/api/tasks/${taskId}/end`, {
        method: 'POST',
        headers: { 'if-match': `"${cancelled.task.version}"`, 'idempotency-key': 'cd-end-2' },
        json: {},
      });
      assert.equal(secondEnd.status, 409);
      assert.equal(secondEnd.body.code, 'STATE_CHANGED');

      const staleStart = await api(`/api/tasks/${taskId}/start`, {
        method: 'POST',
        headers: { 'if-match': `"${cancelled.task.version}"`, 'idempotency-key': 'cd-start-after-end' },
      });
      assert.equal(staleStart.status, 409);
      assert.equal(staleStart.body.code, 'STATE_CHANGED');
    });

    await t.test('approval list/detail/decision enforce version and closed conflicts', async () => {
      const approvalSessionId = await createSession(harness, 'cd-m4-session-2');
      const taskWithSession = await createTask(harness, approvalSessionId, 'cd-m4-approval-task');
      await api(`/api/tasks/${taskWithSession.taskId}/execution`);
      const approvalRecord = ctx.screwApprovals.request({
        taskId: taskWithSession.taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'digest-cd-1',
        risk: 'passive',
        summary: '检查文档入口',
        details: {
          title: '发起入口检查',
          initiator: 'Worker 01',
          scope: 'https://docs.example.test/archive',
          preview: 'GET /archive，仅被动检查。',
        },
      });
      assert.equal(approvalRecord.status, 'pending');

      const list = await api(`/api/approvals?taskId=${taskWithSession.taskId}&status=pending`);
      assert.equal(list.status, 200);
      assertSchema(validator, 'ApprovalPage', list.body);
      assert.equal(list.body.total, 1);
      const approval = list.body.items[0];
      assertSchema(validator, 'Approval', approval);
      assert.equal(approval.approvalId, approvalRecord.id);
      assert.equal(approval.title, '发起入口检查');
      assert.equal(approval.initiator, 'Worker 01');
      assert.equal(approval.status, 'pending');
      assert.equal(approval.version, 1);
      assert.equal(approval.nodeId, 'node-worker-1');
      assert.equal(approval.result, null);
      assert.equal(typeof approval.serverTime, 'string');
      assert.equal(approval.sessionId, approvalSessionId);
      const waitingExecution = await api(`/api/tasks/${taskWithSession.taskId}/execution`);
      const waitingNode = waitingExecution.body.nodes.find(
        (node: { nodeId: string }) => node.nodeId === 'node-worker-1',
      );
      assert.equal(waitingNode?.status, 'waiting');
      assert.equal(waitingNode?.approvalId, approval.approvalId);

      const detail = await api(`/api/approvals/${approval.approvalId}`);
      assert.equal(detail.status, 200);
      assertSchema(validator, 'Approval', detail.body);
      const unknown = await api('/api/approvals/apr_missing');
      assert.equal(unknown.status, 404);

      const noMatch = await api(`/api/approvals/${approval.approvalId}/decision`, {
        method: 'POST',
        headers: { 'idempotency-key': 'cd-decision-missing' },
        json: { decision: 'approved' },
      });
      assert.equal(noMatch.status, 400);
      const wrong = await api(`/api/approvals/${approval.approvalId}/decision`, {
        method: 'POST',
        headers: { 'if-match': '"7"', 'idempotency-key': 'cd-decision-wrong' },
        json: { decision: 'approved' },
      });
      assert.equal(wrong.status, 412);
      assert.equal(wrong.body.code, 'VERSION_CONFLICT');
      assert.equal(wrong.body.currentVersion, 1);

      const decided = await api(`/api/approvals/${approval.approvalId}/decision`, {
        method: 'POST',
        headers: { 'if-match': '"1"', 'idempotency-key': 'cd-decision-1' },
        json: { decision: 'approved', note: '核对完成' },
      });
      assert.equal(decided.status, 200, JSON.stringify(decided.body));
      assertSchema(validator, 'Approval', decided.body);
      assert.equal(decided.body.status, 'approved');
      assert.equal(decided.body.version, 2);
      assert.equal(decided.body.result.source, 'operator');
      assert.equal(decided.body.result.actor, 'operator');
      assert.equal(decided.body.result.note, '核对完成');
      const runningExecution = await api(`/api/tasks/${taskWithSession.taskId}/execution`);
      const runningNode = runningExecution.body.nodes.find(
        (node: { nodeId: string }) => node.nodeId === 'node-worker-1',
      );
      assert.equal(runningNode?.status, 'running');
      assert.equal(runningNode?.approvalId, null);

      const closed = await api(`/api/approvals/${approval.approvalId}/decision`, {
        method: 'POST',
        headers: { 'if-match': '"2"', 'idempotency-key': 'cd-decision-2' },
        json: { decision: 'denied' },
      });
      assert.equal(closed.status, 409);
      assert.equal(closed.body.code, 'APPROVAL_CLOSED');
      assert.equal(closed.body.currentApproval.approvalId, approval.approvalId);
      assertSchema(validator, 'Approval', closed.body.currentApproval);

      const approvalEvents = ctx.screwEvents
        .readAfter(0)
        .filter((event) => event.taskId === taskWithSession.taskId && event.type.startsWith('approval.'));
      assert.ok(approvalEvents.some((event) => event.type === 'approval.requested'));
      assert.ok(approvalEvents.some((event) => event.type === 'approval.decided'));
      for (const event of approvalEvents) assertSchema(validator, 'EventEnvelope', event);
    });

    await t.test('expired approvals project as timeout results', async () => {
      const task = await createTask(harness, await createSession(harness, 'cd-m4-session-3'), 'cd-m4-expiry-task');
      await api(`/api/tasks/${task.taskId}/execution`);
      const record = ctx.screwApprovals.request({
        taskId: task.taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'digest-expiry',
        risk: 'passive',
        summary: '超时审批',
        details: {},
      });
      harness.ctx.screwStore.database
        .prepare('UPDATE approvals SET expires_at = ? WHERE id = ?')
        .run(new Date(Date.now() - 1000).toISOString(), record.id);
      const view = await api(`/api/approvals/${record.id}`);
      assert.equal(view.status, 200);
      assertSchema(validator, 'Approval', view.body);
      assert.equal(view.body.status, 'expired');
      assert.equal(view.body.result.source, 'timeout');
      assert.equal(view.body.result.actor, null);
      const expiredList = await api(`/api/approvals?taskId=${task.taskId}&status=expired`);
      assert.equal(expiredList.body.total, 1);
    });

    await t.test('session.focus_changed reflects task binding and focus switches', async () => {
      const focusSession = await createSession(harness, 'cd-m4-focus-session');
      const before = await api(`/api/sessions/${focusSession}`);
      const beforeVersion = before.body.session.version;
      const beforeSeq = ctx.screwEvents.headSeq();
      const first = await createTask(harness, focusSession, 'cd-m4-focus-task-1');
      const afterFirst = await api(`/api/sessions/${focusSession}`);
      assert.equal(afterFirst.body.session.activeTaskId, first.taskId);
      assert.equal(afterFirst.body.session.version, beforeVersion + 1);
      const bound = ctx.screwEvents
        .readAfter(beforeSeq)
        .filter((event) => event.type === 'session.focus_changed');
      assert.equal(bound.length, 1);
      assertSchema(validator, 'EventEnvelope', bound[0]);
      assert.deepEqual(bound[0]?.payload, {
        activeTaskId: first.taskId,
        version: afterFirst.body.session.version,
      });

      const second = await createTask(harness, focusSession, 'cd-m4-focus-task-2');
      const afterSecond = await api(`/api/sessions/${focusSession}`);
      const secondSeq = ctx.screwEvents.headSeq();
      const switched = ctx.screwChatSessions.setActiveTask(focusSession, first.taskId);
      assert.equal(switched.activeTaskId, first.taskId);
      assert.equal(switched.version, afterSecond.body.session.version + 1);
      const switchEvent = ctx.screwEvents
        .readAfter(secondSeq)
        .find((event) => event.type === 'session.focus_changed');
      assertSchema(validator, 'EventEnvelope', switchEvent as never);
      assert.deepEqual(switchEvent?.payload, {
        activeTaskId: first.taskId,
        version: switched.version,
      });
      // Setting the same active task is a no-op: no extra version/event.
      const seqBeforeNoop = ctx.screwEvents.headSeq();
      const same = ctx.screwChatSessions.setActiveTask(focusSession, first.taskId);
      assert.equal(same.version, switched.version);
      assert.equal(
        ctx.screwEvents.readAfter(seqBeforeNoop).filter((event) => event.type === 'session.focus_changed')
          .length,
        0,
      );
      assert.equal(second.taskId === first.taskId, false);
    });
  } finally {
    await harness.close();
    harness.workspace.cleanup();
  }
});
