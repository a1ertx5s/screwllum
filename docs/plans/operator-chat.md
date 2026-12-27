# Screwllum Chat Operator 架构设计

状态：已实现（2026-12-26），实施记录见 [operator-chat-implementation.md](operator-chat-implementation.md)；自治循环与自批准改造见 [autonomous-operator.md](autonomous-operator.md)
范围：`screwllum chat`、会话级 Operator Agent、CLI 接入、为后续 WebUI 复用提供边界

## 1. 结论

新增一个会话优先的 Agent 层，用户只用：

```bash
screwllum chat
```

即可自动创建 Session 并进入对话。Session 启动时没有 Task；Operator Agent 在对话中用受控工具
创建 Engagement、Task，再驱动现有 Screwllum Host。用户不输入 Session ID、Task ID 或任何
内部 ID。所有内部 ID 仍由宿主生成并保存在 SQLite。

保留两种 CLI 入口：

```text
screwllum chat                 自然语言 Operator 入口
screwllum task|budget|finding|report ...
                               直接、确定性的控制入口
```

不新增用户可见的 `operator` 命令；`operator` 只作为内部角色名称。

## 2. 分层

```text
┌──────────────────────────────┐
│ 用户                           │
└──────────────┬───────────────┘
               │ 自然语言
┌──────────────▼───────────────┐
│ CLI chat adapter              │  apps/cli/src/chat.ts
│ 创建/恢复 Session、显示事件    │
└──────────────┬───────────────┘
               │ ChatSessionId（宿主内部生成）
┌──────────────▼───────────────┐
│ OperatorService               │  packages/host/src/operator.ts
│ 一轮对话、工具分派、会话绑定    │
├───────────────────────────────┤
│ ChatSessionService            │  packages/host/src/chat-sessions.ts
│ Session / 消息 / Task 绑定     │
└───────┬───────────────┬───────┘
        │               │ tool call
        │               ▼
        │       OperatorToolRegistry
        │       ┌───────────────────────────────┐
        │       │ engagement_create             │
        │       │ task_create / task_start      │
        │       │ task_show / task_run          │
        │       │ budget_top_up / task_resume   │
        │       │ finding_list / finding_verify │
        │       │ finding_reject / report_generate
        │       └──────────────┬────────────────┘
        │                      │ host service calls
        │                      ▼
        │       Screwllum Host services
        │       Engagement / Engine / Budget / Findings / Evidence / Report
        │                      │
        │                      ▼
        │       Planner Pi + Worker Pi × N + ToolGateway
        │
        ▼
┌──────────────────────────────┐
│ PiChatRuntime                 │  packages/plugin-pi/src/chat.ts
│ 专用 Operator Pi 子进程/会话   │
└──────────────────────────────┘
```

注意两个 Pi 层：

- **Operator Pi**：外层对话 Agent，不探测目标，不拿 Bash/HTTP 等目标工具，只调用 Screwllum
  控制面工具；
- **Planner Pi / Worker Pi**：现有 Screwllum 内部角色，由 Engine 启动，真正执行目标动作。

Operator Pi 仍然由 `packages/plugin-pi` 承载，SDK 依赖仍只存在于该包。

## 3. 关键对象和归属

| 对象 | 归属 | 说明 |
|---|---|---|
| Session | ChatSessionService / SQLite | 用户会话，ID 自动生成 |
| Session 的 Pi 对话上下文 | PiChatRuntime / `$SCREWLLUM_HOME/chat/<sessionId>/...` | 只保存模型对话上下文 |
| Session 消息/工具记录 | ChatSessionService / SQLite | 用于 CLI 重放、WebUI 展示、审计 |
| Engagement / Task / Goal / Intent / Fact / Finding / Evidence / Report | 现有 Host / SQLite | 业务真值；不因聊天层而改变 |
| Operator Agent | OperatorService + PiChatRuntime | 每会话一个逻辑 Agent；每轮临时子进程 |
| Planner / Worker | Engine + plugin-pi | 现有内部执行角色 |

### 3.1 一个会话和一个 Task

- `screwllum chat` 创建 Session 时 `task_id = NULL`；
- 用户在对话中指定授权目标后，Operator 调用 `engagement_create`，
  Session 记录 `engagement_id`；
- Operator 调用 `task_create(engagementId, title, goals)`，宿主将新 Task 绑定到该 Session；
- 绑定后不可更换：一个 Session 最多绑定一个 Task；一个 Task 只能被一个 Session 绑定
  （`chat_sessions.task_id UNIQUE`）；
- Task 终态后 Session 仍可聊天、查 Evidence、生成报告；开始新测试请新 Session；
- 直接 CLI 命令仍可以不经过 Session 操作 Task。

### 3.2 所有 ID 对用户隐藏

现有 ID 已经存在，不需要新增一套：

```text
eng_xxx, task_xxx, goal_xxx, intent_xxx,
ev_xxx, fact_xxx, finding_xxx, claim_xxx
```

新增：

```text
session_xxx   ChatSession 自动 ID
turn_xxx      Operator 一次用户消息/turn 的 ID
```

用户只输入自然语言。Operator Pi 从工具返回值中得到 `engagementId`、
`taskId`、`goalId`、`findingId`、`evidenceId` 等，并在后续工具调用中自己传递。
工具处理函数再校验这些 ID 属于当前 Session，不能靠模型随意跨会话操作。

## 4. 数据模型（建议 SQLite migration v7）

```sql
CREATE TABLE chat_sessions (
  id TEXT PRIMARY KEY,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'open',       -- open | archived
  engagement_id TEXT REFERENCES engagements(id),
  task_id TEXT UNIQUE REFERENCES tasks(id),
  pi_session_file TEXT,
  model TEXT,
  budget_envelope_json TEXT NOT NULL,
  budget_state_json TEXT NOT NULL,
  active_turn_id TEXT,
  turn_lease_expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_activity_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL,                         -- user | assistant | tool | status
  content_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(session_id, turn_id, seq)
);

CREATE TABLE chat_tool_calls (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  turn_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  result_json TEXT,
  is_error INTEGER,
  status TEXT NOT NULL,                       -- running | completed | error | aborted
  started_at TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE(session_id, turn_id, call_id)
);
```

设计约束：

- `chat_sessions` 是会话真值；消息和工具记录用于 CLI 重放/WebUI/审计；
- `pi_session_file` 是 Operator Pi 自己的模型上下文文件；初始可不落地，只保留小对话在内存，
  但为了 `--continue`，推荐从第一版就使用 Pi 原生持久化 session 文件；
- `budget_envelope_json` 是宿主强制的总预算包络（例如最大 turns/toolCalls/top-ups）；
  `screwllum chat` 无参数使用默认包络，高级调用才需要覆盖；
- `active_turn_id`/`turn_lease_expires_at` 用于同一 Session 同时只允许一个 Operator turn；
  代码可以先用进程内锁，但字段为未来 CLI + Web 同库并发预留；
- Evidence 原始大文件不复制进消息表，只保存 ID/摘要；
- 一个 Session 绑定 Task 后不可改绑；需要新任务就新 Session。

## 5. 代码契约

### 5.1 Core 类型（`packages/core/src/chat.ts`）

```ts
export type ChatSessionStatus = 'open' | 'archived';

export interface ChatSessionRecord {
  id: string;
  title: string | null;
  status: ChatSessionStatus;
  engagementId: string | null;
  taskId: string | null;
  piSessionFile: string | null;
  model: string | null;
  budgetEnvelope: Record<string, number>;
  budgetState: { allocatedTurns: number; allocatedToolCalls: number; topups: number };
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
  archivedAt: string | null;
}

export type ChatTurnEvent =
  | { type: 'turn.started'; sessionId: string; turnId: string }
  | { type: 'user.message'; text: string }
  | { type: 'assistant.delta'; text: string }
  | { type: 'assistant.message'; text: string }
  | { type: 'tool.started'; callId: string; name: string; arguments: JsonObject }
  | { type: 'tool.finished'; callId: string; name: string; result: AgentToolResult }
  | { type: 'session.task_bound'; taskId: string; engagementId: string }
  | { type: 'turn.finished'; status: 'completed' | 'aborted' | 'failed'; error?: string };

export interface ChatTurnHandle {
  events: AsyncIterable<ChatTurnEvent>; // or AsyncIterable<ChatRuntimeEvent>
  completed: Promise<AgentRunResult>;
}
```

实际落地时可以复用 `AgentToolResult` / `AgentToolSpec`，但外部界面不应依赖 Pi SDK 内部类型。

### 5.2 Operator 工具注册（`packages/host/src/operator-tools.ts`）

工具以普通 `AgentToolSpec` 交给 PiChatRuntime，事件由 OperatorService 统一转成
`ChatTurnEvent`。工具清单第一版：

| 工具 | 作用 | 主要参数 |
|---|---|---|
| `engagement_create` | 创建授权 Engagement 并绑定会话 | name、authorizationRef、scope/ports、risks、autoApproveRisks、time window、budget |
| `engagement_show` | 查看当前会话 Engagement | engagementId |
| `task_create` | 在当前会话创建并绑定 Task；会返回 Task ID | engagementId、title、description、goals |
| `task_start` | draft → active | taskId |
| `task_show` | 读取 Task/goals/intents/facts/budget/wrapup/checkpoint/findings 摘要 | taskId |
| `task_run` | 调用现有 Engine.runTask 一次，返回 `status/reason/steps` | taskId、maxSteps?、maxWorkers? |
| `budget_top_up` | 增加预算并返回 balances；受包络上限限制 | taskId、turns?、toolCalls? 等 |
| `task_resume` | 将 paused Task 恢复 active | taskId |
| `finding_list` / `finding_show` | 查看候选/已验证 Finding | taskId/status 或 findingId |
| `finding_verify` / `finding_reject` | 记录 operator-agent 的验证决定 | findingId、note、evidenceRefs? |
| `report_generate` | 用现有报告生成器输出 Markdown/JSON | taskId、format、verifiedOnly? |
| `task_close` | 可选：达到结论后关闭 Task | taskId、result |

第一版 Operator 不提供：

- 任意 shell、文件系统、HTTP 工具；
- `approvals_approve` / `approvals_deny`（审批由用户/UI 通道操作）；
- 直接 SQL、直接 Evidence 写权限、任意 Scope 修改；
- 新开 Session、改绑 Task。

Operator Pi 的工具调用处理：

```ts
// packages/host/src/operator.ts（示意）
async function dispatchOperatorTool(
  self: OperatorService,
  session: ChatSessionRecord,
  turnId: string,
  call: AgentToolCall,
  signal?: AbortSignal,
): Promise<AgentToolResult> {
  const impl = OPERATOR_HANDLERS[call.name];
  if (!impl) return toolError('unsupported_operator_tool');
  try {
    return await impl(self, session, call.arguments, turnId, signal);
  } catch (error) {
    return toolError(error instanceof Error ? error.message : String(error));
  }
}
```

其中 `task_*` 处理器都先执行：

```ts
function requireBoundTask(session: ChatSessionRecord, taskId: string): string {
  if (session.taskId === null) throw new Error('No Task is bound to this session yet');
  if (session.taskId !== taskId) throw new Error('Task does not belong to this session');
  return session.taskId;
}
```

`engagement_create` 在 Session 尚未绑定 Engagement 时绑定；`task_create` 的
`engagementId` 必须等于 `session.engagementId`，成功后调用 ChatSessionService 的
`bindTask`，并返回 `{ taskId, engagementId, goalIds }` 给 Operator Pi。

### 5.3 ChatSessionService（`packages/host/src/chat-sessions.ts`）

```ts
export class ChatSessionService extends Service {
  create(input?: { title?: string; model?: string }): ChatSessionRecord
  get(id: string): ChatSessionRecord | undefined
  list(): ChatSessionRecord[]
  latestOpen(): ChatSessionRecord | undefined
  archive(id: string): ChatSessionRecord | undefined

  appendMessage(sessionId: string, turnId: string, message: ChatMessageInput): void
  beginToolCall(sessionId: string, turnId: string, call: AgentToolCall): string
  finishToolCall(sessionId: string, turnId: string, callId: string, result: AgentToolResult): void

  bindEngagement(sessionId: string, engagementId: string): ChatSessionRecord
  bindTask(sessionId: string, engagementId: string, taskId: string): ChatSessionRecord

  /** Atomic turn lease; returns undefined if another Operator turn is active. */
  acquireTurn(sessionId: string, turnId: string): boolean
  releaseTurn(sessionId: string, turnId: string): void
}
```

`bindTask` 必须在一个事务内检查：

- Session 存在且 `status === 'open'`；
- `session.taskId === null`；
- `session.engagementId === engagementId`；
- Task 尚未绑定其他 Session（唯一索引）；
- 通过则更新 `task_id`，失败则抛明确错误。

### 5.4 PiChatRuntime（`packages/plugin-pi/src/chat.ts`）

新增一个独立于 `screwPi` 的内部运行时接口，不把聊天模式塞进 Engine 的
`AgentRunRequest` 语义里：

```ts
// packages/core/src/chat-runtime.ts（示意）
export interface ChatTurnRequest {
  sessionId: string;
  turnId: string;
  prompt: string;
  systemPrompt: string;
  tools: AgentToolSpec[];
  cwd: string;
  model?: string;
  piSessionFile?: string; // 存在则恢复，否则新建持久化 session
}

export interface ChatAgentRuntime {
  runTurn(
    request: ChatTurnRequest,
    handler: AgentToolHandler,
    options?: { signal?: AbortSignal },
  ): AgentRunHandle;
}
```

`@screwllum/plugin-pi` 新增 Cordis 服务 `screwPiChat`（或由 plugin 导出的
`PiChatRuntime`）：

```ts
// packages/plugin-pi/src/chat.ts（示意）
export class PiChatRuntime extends Service implements ChatAgentRuntime {
  constructor(ctx: Context, config: PiPluginConfig) {
    super(ctx, 'screwPiChat');
  }

  runTurn(request, handler, options) {
    // 每轮启动一个受控 Pi child for operator; 无 builtin tools；
    // customTools = request.tools；
    // sessionManager = 打开/创建 request.piSessionFile 对应的 Pi SessionManager；
    // 将 assistant/tool 事件经 RPC 回传；把 tool.call 交给 host handler。
  }
}
```

实现要点：

- Operator child 使用 `noTools: 'builtin'`，只注册 `request.tools` 对应的
  `customTools`；不加载 Worker gateway extension，不获得 Bash/read/write 等能力；
- 每轮可以从持久化 Pi `SessionManager` 恢复上下文；用 Pi 原生 session 文件保存对话历史，
  但产品层的消息/工具摘要仍存 SQLite；
- `AgentSession` 的 assistant 文本、tool call、tool result 应转成 `ChatTurnEvent` 流；
  不向 UI 暴露隐藏推理；
- Operator 的 tool handler 不在 child 内直接访问数据库，所有调用通过 RPC 回 Host；
- 取消当前 turn：取消对应 child 的 AbortSignal；正在进行的工具调用由工具处理器转发
  signal 给宿主服务；
- 是否常驻子进程是性能优化，不改变逻辑模型。第一版用“每个用户 turn 一个子进程并从
  Pi session 文件恢复”即可复用现有 worker 隔离模式。

### 5.5 OperatorService（`packages/host/src/operator.ts`）

```ts
export interface OperatorServiceConfig {
  sessionDir: string;                 // $SCREWLLUM_HOME/chat
  defaultBudgetEnvelope: BudgetEnvelope;
}

export class OperatorService extends Service {
  constructor(
    ctx: Context,
    private readonly chatRuntime: ChatAgentRuntime,
    private readonly sessions: ChatSessionService,
    private readonly config: OperatorServiceConfig,
  )

  async createSession(input?: { model?: string }): Promise<ChatSessionRecord> {
    const session = this.sessions.create(input);
    // piSessionFile = `${sessionDir}/${session.id}.jsonl`，first run 时创建
    return session;
  }

  async resumeLatest(): Promise<ChatSessionRecord | undefined> {
    return this.sessions.latestOpen();
  }

  send(sessionId: string, text: string, options?: { signal?: AbortSignal }):
    AsyncIterable<ChatTurnEvent> {
    // 1. session 验证、获取 turn lease
    // 2. 保存 user message；turn = newId('turn')
    // 3. systemPrompt = OPERATOR_SYSTEM_PROMPT + packagedOperatorPlaybook
    // 4. runTurn({ prompt: text, tools: OPERATOR_TOOL_SPECS, piSessionFile: session.piSessionFile, ... },
    //            (call, signal) => dispatchOperatorTool(this, session, turn, call, signal),
    //            { signal })
    // 5. 将 runtime events / tool events 持久化并 yield ChatTurnEvent
    // 6. finally 释放 turn lease
  }

  async abort(sessionId: string): Promise<void> { /* abort current turn */ }
}
```

工具处理函数统一使用 `AgentToolResult`：

```ts
function ok(value: unknown): AgentToolResult {
  return { content: JSON.stringify({ ok: true, ...value as object }) };
}

function error(code: string, message: string): AgentToolResult {
  return { content: JSON.stringify({ ok: false, errorCode: code, error: message }), isError: true };
}
```

`OperatorService` 只调用现有服务来执行业务，不复制 Engine/预算/证据/报告逻辑：

```ts
case 'task_run': {
  const taskId = requireBoundTask(session, stringArg(args, 'taskId'));
  const result = await ctx.screwEngine.runTask(taskId, {
    ...(args.maxSteps === undefined ? {} : { maxSteps: intArg(args, 'maxSteps') }),
    ...(args.maxWorkers === undefined ? {} : { maxWorkers: intArg(args, 'maxWorkers') }),
    signal,
  });
  return ok({ taskId, ...result });
}

case 'budget_top_up': {
  const taskId = requireBoundTask(session, stringArg(args, 'taskId'));
  assertWithinSessionBudgetEnvelope(session, args);
  const balances = ctx.screwBudget.topUp(
    { kind: 'task', id: taskId },
    budgetAmountsFrom(args),
  );
  return ok({ taskId, balances });
}
```

## 6. CLI 接入

### 6.1 用户命令

```bash
screwllum chat
```

- 无参数：创建新的 Session（`session_...` 自动生成）并打开对话输入；
- `--continue`：恢复最近一个 open Session；
- `--resume <session-id>`：高级/调试用途，普通用户不需要；
- `--json`：把 `ChatTurnEvent` 以 NDJSON 输出，供脚本/外部 Agent 消费；
- 可选高级上限参数如 `--max-total-turns`、`--max-total-tool-calls`、`--max-topups`；
  普通用户不传，使用默认 Session 预算包络。

`screwllum operator` 不作为公开命令。内部类、日志和数据库仍可使用 `Operator` 命名。

### 6.2 `apps/cli/src/index.ts`

```ts
if (command === 'chat') {
  return runChat(rest);
}
```

`runChat` 自己创建 `createCliHost`，这样不需要把无状态的 task 命令逻辑混在一起：

```ts
// apps/cli/src/chat.ts（示意）
export async function runChat(argv: string[]): Promise<number> {
  const opts = parseChatFlags(argv); // continue / resume / json / optional envelope overrides
  const ctx = await createCliHost({ storePath, agentDir, model });
  try {
    const session =
      opts.resume !== undefined
        ? ctx.screwOperator.getSession(opts.resume)
        : opts.continue === true
          ? await ctx.screwOperator.resumeLatest() ?? await ctx.screwOperator.createSession()
          : await ctx.screwOperator.createSession();
    if (session === undefined) throw new Error('No resumable chat session');
    return await runChatRepl(ctx, session.id, opts);
  } finally {
    await ctx.fiber.dispose();
  }
}
```

REPL 负责终端显示和输入，不做业务判断：

```text
session_8f1c... · Operator Pi ready

You> 帮我测试 https://...
Operator> ...
  [tool] engagement_create ...
  [tool result] engagementId=eng_xxx
  [tool] task_create ...
  [tool result] taskId=task_xxx
  ...
```

`runChatRepl` 按行读取用户输入；每条消息 `for await (const event of screwOperator.send(...))`
渲染 `ChatTurnEvent`。`/exit`、`/help` 等是本地控制，不交给模型。Ctrl+C 取消当前 turn，
并向当前工具传递 AbortSignal；不删除已有 Evidence 或 Task。

本阶段不做全屏 TUI，也不做 Agent Wall；只做可用的普通命令行对话。

### 6.3 命令与工具映射

| 直接 CLI | Operator 工具 | 实现服务 |
|---|---|---|
| `engagement create/show` | `engagement_create` / `engagement_show` | EngagementService |
| `task create/start/show` | `task_create` / `task_start` / `task_show` | EngagementService + ChatSessionService |
| `task run` | `task_run` | EngineService.runTask |
| `budget top-up` | `budget_top_up` | BudgetService |
| `task resume` | `task_resume` | EngagementService.transitionTask |
| `finding list/show` | `finding_list` / `finding_show` | FindingService |
| `finding verify/reject` | `finding_verify` / `finding_reject` | FindingService |
| `report` | `report_generate` | reports.ts / report service |
| 直接 CLI 的其他命令 | 不应全部暴露给 Operator；只暴露受控子集 | — |

直接 CLI 仍然独立可用，不要求先创建 Session；Operator 只能访问当前 Session 绑定的 Task。

## 7. Operator 的提示词和 skill

Operator Pi 的系统提示词由两部分组成：

```text
固定系统约束
  + 打包进 Host 的 screwllum-chat/operator playbook
```

现有 `screwllum-lab-run` skill 需要改写成 Chat Operator 版（或新增
`screwllum-chat` playbook；外部 CLI Agent 仍可用原 skill）：

1. 用自然语言了解目标、授权引用、范围和用户要求的预算/审批策略；
2. 调用 `engagement_create`，取得 `engagementId`；
3. 调用 `task_create`，取得 `taskId` 和 `goalIds`；会话自动绑定；
4. 调用 `task_start`、`task_run`；在预算耗尽时按用户授权决定 `budget_top_up` + `task_resume` + `task_run`；
5. 从 `task_show` 读取 Facts、Intents、Checkpoint 和预算；
6. 根据证据处理 Finding；验证操作使用 `operator-agent` 身份；
7. 调用 `report_generate`；用自然语言向用户解释结论、未验证候选和阻塞。

playbook 应明确要求：

- 用户不需要提供任何内部 ID；Agent 从工具返回值获取并传回；
- 不要要求用户输入 `engagementId`、`taskId`、`findingId`；
- 不要编造已验证结论；
- 不要调用不存在的工具，不要声称自己能直接执行目标动作；
- 需要新 Task 时，告知用户一个会话只管理一个 Task；建议新开 `screwllum chat`。

打包方式：Operator playbook 必须随 `packages/host` 发布，不能依赖 repo 工作目录中的相对路径；
建议作为 TS 字符串常量或资产随包发布，并在测试中与 `.agents/skills` 版本做一致性检查。

## 8. 安全、预算和会话约束

### 8.1 会话工具边界

- Operator tool registry 是白名单；未注册工具直接返回 `unsupported_operator_tool`；
- Operator Pi 没有 `builtinTools`，没有 Bash；Worker 才拥有（经 gateway 的）原生工具。当前实现另外
  提供 Host 侧的受控只读工具 `web_fetch`（仅会话已绑定 Engagement 的 host/port 范围内的 GET/HEAD）
  和 `file_read`（仅会话附件或用户明确给出的本地路径），它们不是 Pi 内置的文件/HTTP 工具；
- 所有任务/证据/验证权限仍由 Host 服务校验；模型只提出调用；
- `engagement_create` 正常走现有 Engagement 校验；没有“跳过授权”的新路径；
- `task_id` 必须与 Session 绑定一致；`finding_id`/`evidence_id` 必须属于该 Task。
- Scope 修改不暴露给 Operator；想变更范围时新建 Session/Engagement。

### 8.2 预算包络

- Session 创建时存入默认总预算包络（例如最大 total turns、total toolCalls、top-up 次数）；
- `engagement_create`、`budget_top_up`、`task_run`/`task_resume` 的处理器都要检查包络；
- Operator 可以在包络内自行决定何时 top-up；不能自己无限追加；
- 当前 `tokens`/`wallClockMs` 尚未真实计量，不将它们作为已实现硬限制；
- 建议默认值：`maxTotalTurns=45`、`maxTotalToolCalls=240`、`maxTopups=2`，可由高级 CLI 参数
  或后续 WebUI 设置覆盖；具体默认值在实现时写入配置并测试。

### 8.3 审批

- `approvals_approve` / `approvals_deny` 不在 Operator 工具列表中；
- `autoApproveRisks` 由 Engagement 配置决定；未自动批准时 `task_run` 内的审批由宿主
  `screwApprovals.awaitDecision` 挂起；
- CLI chat 的 UI 层显示 pending approval 的摘要/ID，用户通过宿主审批通道操作
  （第一版可使用另一个终端执行 `screwllum approvals approve`；WebUI 后由页面按钮直接调用）；
- Operator Pi 收到的是工具继续执行后的结果，不是自己批准的授权。

### 8.4 同一会话单 turn

- 每个 Session 同一时刻只允许一个运行中的 Operator turn；
- `acquireTurn` 用数据库条件更新/Local lease；重复发送进入排队或返回 `session_busy`；
- CLI 简单 REPL 正常顺序发送即可；WebUI/外部调用需要遵循同一契约；
- 同一 Task 的 Engine run 仍受现有 `runningTasks` 保护；CLI/Web 多进程并发驱动同一 Task 的
  跨进程锁属于后续可靠性工作，但 Session 层先用 `task_id UNIQUE` 防重复绑定。

### 8.5 取消和退出

- `Ctrl+C`/`abort` 取消当前 Operator turn，并将 AbortSignal 传给当前工具；
  正在进行的 `task_run` 按 Engine 的现有语义取消/返回；
- 退出 REPL 不删除 Session、消息、Pi session 文件或 Task/Evidence；
- `--continue` 重新附着一个 Session，不需要用户输入 Session ID；
- `/exit` 是本地命令；不会提交给模型。

## 9. WebUI 如何复用

后续 `screwllum web` 只增加一个传输/API 适配器：

```text
Web 浏览器 → HTTP/WS 或 SSE → OperatorService / ChatSessionService / Host Query
```

同一套 `ChatTurnEvent` 可以同时被：

- CLI REPL 渲染为文本；
- WebUI 渲染为会话消息、工具卡片和状态面板；
- 外部 Agent 以 `--json`/WebSocket 消费。

WebUI 的 Task Inspector 直接查询 Host 的 Query/服务 API，不从聊天文本解析状态；
Agent Wall 需要另加 Planner/Worker transcript 事件流，但不应改变 OperatorService 的任务语义。

## 10. 测试计划

1. **ChatSessionService**
   - `createSession()` 自动生成 `session_...`，初始 `taskId === null`；
   - `bindTask` 只允许一次；重复绑定、跨 Session Task 绑定抛错；
   - `archive` 后不参与 `latestOpen`；消息顺序/工具日志持久化并可重开恢复。
2. **OperatorService + FakeChatRuntime**
   - 假聊天运行时按脚本发出 `engagement_create` → `task_create` → `task_start` →
     `task_run` → `report_generate`；
   - 断言工具返回的 ID 被后续调用使用；整个测试没有用户提供 Task ID；
   - 断言 Session 绑定正确；
   - `task_run` 返回 wrapup 后，Operator 按包络调用 top-up/resume 并停止；
   - 对越权 `taskId`、未知工具、预算包络超限返回工具错误。
3. **PiChatRuntime**
   - 创建 Pi 对话 session 文件，多轮 `send` 能恢复上下文；
   - 请求中没有 builtin tools；只出现提供给 Operator 的 Screwllum 工具；
   - 两轮之间重启 Runtime 后继续同一 Session；
   - 真实 Pi SDK + scripted OpenAI 完成一轮工具调用（先不接真实目标）。
4. **CLI**
   - `screwllum chat` 无参数创建 Session 并进入 REPL（可用 mock runtime/测试入口）；
   - `--continue` 恢复最新 Session；`--json` 输出事件序列；
   - 现有 `task/budget/finding/report` 命令测试保持通过。
5. **安全回归**
   - Operator 无法调用 approval approve 或 builtin bash；
   - 未授权 Session 不能调用另一 Session 的 Task；
   - 现有 `autoApproveRisks` 未包含 active 时，运行仍挂起等待审批。

## 11. 实现顺序

### Phase 1：CLI Chat 核心

- migration v7：`chat_sessions` / `chat_messages` / `chat_tool_calls`；
- `ChatSessionService` 和仓储；
- core `ChatAgentRuntime`/`ChatTurnEvent` 类型；
- `OperatorService` + 受控工具白名单；
- CLI `screwllum chat`（新建会话/基本 REPL）以及 `--continue` 可后置一小步；
- FakeChatRuntime 集成测试、现有 49 个测试保持通过。

### Phase 2：Operator Pi 接入与 skill

- plugin-pi 的 `PiChatRuntime`/持久化 Pi session；
- 打包版 Operator playbook（由 `screwllum-lab-run` 改写而来）；
- 真实 Pi + scripted model 工具调用测试；
- 用授权靶场跑通：聊天 → Operator 自动创建 Engagement/Task → 并行 Worker →
  wrap-up/top-up → Finding → Report。

### Phase 3：Web-ready API 和 WebUI

- 把 `OperatorService`/`ChatSessionService` 包到本地 HTTP/SSE/WS API；
- WebUI 的 Sessions、对话、Inspector、审批、Finding/Report；
- Agent Wall 只读 transcript 事件（同时扩展 plugin-pi 的运行轨迹流）。

## 12. 尚未决定/后续项

- Operator 对 Finding 的 verify/reject 默认权限：建议允许并在记录中写 `verifiedBy:
  operator-agent`；如果要求人确认，可增加 session 级开关或 UI 二次确认。
- Session 默认预算包络的具体数值；
- `--model` 是否支持 per-session override（可先沿用 `SCREWLLUM_MODEL`）；
- 常驻 Operator 子进程还是每 turn 临时子进程（不影响接口）；
- 多 Session 并发上限、跨进程 turn/task 锁和 daemon 化；
- WebUI 的 Agent Wall 实时轨迹目前要先补 plugin-pi transcript 事件，不在 CLI Phase 1 范围。
