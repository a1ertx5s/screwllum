# Chat Operator 可执行开发计划

状态：Implemented（2026-12-26）
设计依据：[operator-chat.md](operator-chat.md)
基线：commit `0e3dfe3`，现有 49 个测试全部通过
本轮交付终点：`screwllum chat` 在真实 Pi SDK 下完成“自然语言 → Operator Agent → 受控工具 → Screwllum Task → Finding/Report”的 CLI 闭环。Web 服务/WebUI 不在本轮范围，但接口必须可复用。

## 实施记录

- WP-1 Core 契约：`329a7e1`
- WP-2 SQLite v7 + ChatSessionService：`276bab6`
- WP-3 Operator 工具/服务 + FakeChatRuntime：`1011291`
- WP-4 PiChatRuntime 持久化多轮对话：`48072eb`
- WP-5 `screwllum chat` CLI：`d7f6e98`
- 当前自动化测试共 63 个，全部通过；包含真实 Pi Operator 工具循环 E2E 与真实 Pi
  多轮持久化/并发/取消测试。
- 真实授权 CTF lab smoke（2026-12-26，隔离 `SCREWLLUM_HOME=/tmp/screwllum-chat-lab-20261226`，
  session `session_5695327cbd4b4273`，task `task_1dc75c6ad41440dc`）：
  - 自然语言输入经 Operator Pi 创建 Engagement 与 Task，默认跑完 4 个 turns / 36 个
    toolCalls，记录 11 条 Facts；
  - Operator 尝试的较大 top-up 被 Session 包络拒绝（`budget_envelope_exceeded`），随后
    在包络内成功 top-up 并 resume/run；记录 1 次成功 top-up、Session 预算状态
    `allocatedTurns=8, allocatedToolCalls=54, topups=1`；
  - Finding 经 `operator-agent` 核验为 verified，并生成 Markdown 报告
    `/tmp/screwllum-chat-lab-20261226/reports/session_5695327cbd4b4273/report_e742a8c2f57749fc.md`；
  - `chat --continue --json` 恢复同一 session（resumed=true）；Task 最终 paused，
    两次 `task_run` 均返回 `reason=wrapup-complete`，wrapup phase 为 `wrapup_done`，
    两个 goal 仍未完成。
  - 该靶场本次所有路径返回一致的 openresty 404，未取得 Flag；Operator 如实报告阻塞而非
    编造成功。这验证了工具闭环和包络，不是一次题目求解。
  - 运行数据、报告、Flag/密钥和真实 lab 输出不提交进 Git。

## 0. 已拍板决策

实现时不再重新讨论：

1. 用户命令只有 `screwllum chat`；不增加公开的 `operator` 命令。
2. `screwllum chat` 无参数创建新 Session；`--continue` 恢复最近 open Session；`--resume <session-id>` 仅调试/高级用途；`--json` 输出 NDJSON 事件。
3. Session 创建时 `taskId = null`；用户不输入任何内部 ID。
4. 一个 Session 最多绑定一个 Engagement、一个 Task；绑定后不可改。一个 Task 只能属于一个 Session。
5. Operator 可调用 `finding_verify`/`finding_reject`，写入 `verifiedBy: "operator-agent"`；不能冒用人类 operator 身份。它不是独立 AI verifier 角色。
6. 默认 Session 预算包络：`maxTotalTurns = 45`、`maxTotalToolCalls = 240`、`maxTopups = 2`。无参数 chat 使用默认值，高级 CLI 选项可覆盖。`tokens`/`wallClockMs` 尚未真实计量，不纳入本版 Session 包络强制校验。
7. `engagement_create` 省略 turns/toolCalls 预算时默认 `turns: 15, toolCalls: 70`；初始预算和每次 top-up 都校验 Session 包络。
8. 第一版每轮 Operator 对话使用临时子进程，从 Pi 原生持久化 session 文件恢复；不常驻 Operator 子进程。Operator 只使用 `noTools: 'builtin'` + 受控 custom tools。
9. Operator 不使用 `screwPi.run` 的 Planner/Worker 角色语义；在 plugin-pi 内复用底层子进程生命周期，提供独立 `ChatAgentRuntime` / `screwPiChat` 边界。
10. 不在本版按会话配置模型；沿用 `SCREWLLUM_MODEL`/Pi 默认模型，解析后的模型名存入 Session 备查。
11. Operator playbook 打包在 host 内，不读取仓库相对路径。
12. 不引入 AI verifier、不改变现有 CLI 命令、不做完整 TUI、不做 Agent Wall。

## 1. Git 与提交约束

实现前确认工作树干净，并从当前 `main` 新建分支：

```bash
cd /path/to/screwllum
git status --short
git switch -c feat/chat-operator
```

每个 WP 独立提交。提交前必须执行：

```bash
pnpm build
pnpm test
git diff --check
git status --short
```

提交信息示例：

```text
feat(chat): add chat session persistence
feat(chat): add operator tools and service
feat(pi): add persistent chat turn runtime
feat(cli): add screwllum chat
test(chat): cover envelope approvals and cancellation
docs(chat): update README and implementation status
```

不提交 `$SCREWLLUM_HOME` 数据、模型密钥、构建产物或临时验证文件。

## 2. 文件级目标

新增：

```text
packages/core/src/chat.ts
packages/core/src/chat-runtime.ts
packages/host/src/chat-repository.ts
packages/host/src/chat-sessions.ts
packages/host/src/operator-tools.ts
packages/host/src/operator.ts
packages/host/src/operator-playbook.ts
packages/plugin-pi/src/chat.ts
apps/cli/src/chat.ts
packages/testkit/src/fake-chat-runtime.ts
packages/host/test/chat-sessions.test.ts
packages/host/test/operator.test.ts
packages/plugin-pi/test/pi-chat.test.ts
apps/cli/test/chat.test.ts
```

修改：

```text
packages/core/src/index.ts          导出 chat / chat-runtime
packages/host/src/store.ts          migration v7
packages/host/src/contracts.ts      screwChatSessions / screwOperator
packages/host/src/index.ts          导出新服务
packages/plugin-pi/src/index.ts     PiPlugin 注册 screwPiChat
packages/plugin-pi/src/rpc.ts       chat turn 请求/事件/sessionFile
packages/plugin-pi/src/worker.ts    chat 模式持久化 SessionManager + transcript 事件
packages/testkit/src/index.ts       导出 FakeChatRuntime
apps/cli/src/index.ts               help + command === 'chat'
apps/cli/src/runtime.ts             挂载 ChatSessionsPlugin / OperatorPlugin
README.md                            chat 用法与计划状态
```

## 3. WP-1：Core Chat 契约

### 实现

`packages/core/src/chat.ts` 定义并导出：

- `ChatSessionStatus = 'open' | 'archived'`；
- `ChatBudgetEnvelope { maxTotalTurns; maxTotalToolCalls; maxTopups }`；
- `ChatBudgetState { allocatedTurns; allocatedToolCalls; topups }`；
- `ChatSessionRecord { id; title; status; engagementId; taskId; piSessionFile; model; budgetEnvelope; budgetState; activeTurnId; turnLeaseExpiresAt; createdAt; updatedAt; lastActivityAt; archivedAt }`；
- `ChatMessageRecord { id; sessionId; turnId; seq; role: 'user'|'assistant'|'tool'|'status'; content; createdAt }`；
- `ChatToolCallRecord { id; sessionId; turnId; callId; toolName; arguments; result; isError; status; startedAt; finishedAt }`；
- `ChatTurnEvent`：`turn.started` / `user.message` / `assistant.delta` / `assistant.message` / `tool.started` / `tool.finished` / `session.task_bound` / `turn.finished`。

`packages/core/src/chat-runtime.ts` 定义：

```ts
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

export interface ChatAgentRuntime {
  runTurn(
    request: ChatTurnRequest,
    handler: AgentToolHandler,
    options?: { signal?: AbortSignal; onEvent?: (event: ChatRuntimeEvent) => void },
  ): { completed: Promise<ChatTurnResult>; abort(): Promise<void> };
}
```

不得在 core 中引入 Pi SDK 类型。

### 验收

- `pnpm build` 通过；
- 后续包只通过 core 类型调用聊天运行时。

## 4. WP-2：SQLite v7 + ChatSessionService

### 4.1 Migration v7

`packages/host/src/store.ts` 增加版本 7：

```sql
CREATE TABLE chat_sessions (
  id TEXT PRIMARY KEY,
  title TEXT,
  status TEXT NOT NULL DEFAULT 'open',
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
  role TEXT NOT NULL,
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
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE(session_id, turn_id, call_id)
);

CREATE INDEX chat_messages_session_turn_idx ON chat_messages (session_id, turn_id, seq);
CREATE INDEX chat_tool_calls_session_turn_idx ON chat_tool_calls (session_id, turn_id);
```

不修改已有表；不把聊天记录塞进 `activity`。

### 4.2 `chat-repository.ts` / `chat-sessions.ts`

仓储负责 session insert/get/list/latestOpen/update（archive、绑定、预算、pi 文件、turn lease）、message append/list、tool call begin/finish/list。

`ChatSessionService`（服务名 `screwChatSessions`）方法：

```ts
createSession(input: { budgetEnvelope: ChatBudgetEnvelope; model?: string | null; title?: string | null }): ChatSessionRecord
getSession(id): ChatSessionRecord | undefined
listSessions(): ChatSessionRecord[]
latestOpenSession(): ChatSessionRecord | undefined
archiveSession(id): ChatSessionRecord | undefined

appendMessage(sessionId, turnId, role, content): ChatMessageRecord
listMessages(sessionId): ChatMessageRecord[]
beginToolCall(sessionId, turnId, call: AgentToolCall): string
finishToolCall(sessionId, turnId, callId, result: AgentToolResult): void
listToolCalls(sessionId, turnId?): ChatToolCallRecord[]

bindEngagement(sessionId, engagementId): ChatSessionRecord
bindTask(sessionId, engagementId, taskId, title?): ChatSessionRecord
setPiSessionFile(sessionId, path): void
setModel(sessionId, model): void
recordBudgetAllocation(sessionId, delta: { turns?: number; toolCalls?: number; topup?: boolean }): ChatSessionRecord

acquireTurn(sessionId, turnId, leaseMs): boolean
releaseTurn(sessionId, turnId): void
touch(sessionId): void
```

关键约束：

- `createSession`：`id = newId('session')`，初始 `engagementId/taskId/piSessionFile/activeTurnId = null`，`budgetState = {0,0,0}`，时间戳齐全。
- `bindEngagement`：只在 open、engagementId null、taskId null 时成功；重复绑定抛错。
- `bindTask`：事务内检查 session.engagementId 等于传入 engagementId、taskId null、Task 存在且未被其他 Session 占用；写 task_id；如果 title 参数给出且会话无标题则写 title；唯一约束冲突转明确错误。
- `acquireTurn`：条件更新 `active_turn_id IS NULL OR turn_lease_expires_at <= now`；返回是否获取；lease 过期只用于崩溃解锁，不自动恢复模型上下文。release 只允许当前 turnId 释放。
- `archiveSession`：不删除消息/Task/Evidence；仅 open → archived。
- 所有状态更新写 `updated_at`/`last_activity_at`。

### 4.3 测试 `packages/host/test/chat-sessions.test.ts`

覆盖：v6→v7 重开；自动 ID/初始字段；bindEngagement/bindTask 成功与重复/跨 session/跨 engagement 失败；archive 与 latestOpen；消息/工具调用顺序与重启读取；turn lease 并发/释放/过期接管；预算分配持久化。

验收：`pnpm build && node --test packages/host/dist/test/chat-sessions.test.js && pnpm test`
提交：`feat(chat): add chat session persistence`

## 5. WP-3：Operator 工具层 + FakeChatRuntime

### 5.1 Operator 工具（`operator-tools.ts`）

所有工具均为严格 schema、`additionalProperties: false`：

| 工具 | 参数 | 行为 |
|---|---|---|
| `engagement_create` | name、authorizationRef、allow/deny/ports、allowedRisks、autoApproveRisks?、allowedCapabilities?、notBefore/notAfter?、budget{turns?,toolCalls?} | 创建 Engagement，绑定 Session；校验预算不超过包络 |
| `engagement_show` | engagementId | 只允许当前会话绑定值 |
| `task_create` | engagementId、title、description?、goals[] | 创建 Task，绑定 Session，返回 taskId/goalIds |
| `task_start` | taskId | `transitionTask(taskId,'start')` |
| `task_show` | taskId | `{task,goals,intents,facts,budget,wrapup,lastCheckpoint,findings}` |
| `task_run` | taskId、maxSteps?（默认12）、maxWorkers?（默认3） | `screwEngine.runTask`，返回 result |
| `budget_top_up` | taskId、turns?、toolCalls?（至少一个） | 校验包络；`screwBudget.topUp`；记录 budgetState |
| `task_resume` | taskId | `transitionTask(taskId,'resume')` |
| `finding_list` | taskId、status? | `screwFindings.listFindings` |
| `finding_show` | findingId | 返回 finding + verifications |
| `finding_verify` | findingId、note、evidenceRefs? | `verifiedBy: 'operator-agent'` |
| `finding_reject` | findingId、note、evidenceRefs? | `verifiedBy: 'operator-agent'` |
| `report_generate` | taskId、format?（markdown/json，默认 markdown）、verifiedOnly? | 写 `reportDir/<sessionId>/<timestamp>.<ext>`，返回 path/format |

不提供 approval 决策、shell/fs/http、Scope 修改、Session 新建/改绑。

### 5.2 `operator.ts` 与处理规则

`OperatorService`（服务名 `screwOperator`），插件注入：

```text
screwStore, screwChatSessions, screwPiChat, screwEngagement,
screwBudget, screwEngine, screwFindings, screwEvidence
```

配置：

```ts
interface OperatorServiceConfig {
  sessionDir: string;
  reportDir: string;
  defaultBudgetEnvelope: { maxTotalTurns: 45; maxTotalToolCalls: 240; maxTopups: 2 };
  defaultEngagementBudget: { turns: 15; toolCalls: 70 };
  defaultMaxSteps: 12;
  defaultMaxWorkers: 3;
}
```

公开方法：

```ts
createSession(input?: { model?: string; maxTotalTurns?: number; maxTotalToolCalls?: number; maxTopups?: number }): ChatSessionRecord
resumeLatest(): ChatSessionRecord | undefined
getSession(id): ChatSessionRecord | undefined
listSessions(): ChatSessionRecord[]
archiveSession(id): ChatSessionRecord | undefined
send(sessionId, text, options?: { signal?: AbortSignal }): AsyncIterable<ChatTurnEvent>
abort(sessionId): Promise<void>
```

`send` 固定流程：

1. session 存在且 open；文本 trim 非空；
2. `turnId = newId('turn')`；`acquireTurn(sessionId, turnId, leaseMs)` 失败抛 `session_busy`；
3. 写 user message；yield `turn.started`、`user.message`；
4. 组装 `systemPrompt = OPERATOR_SYSTEM_PROMPT + '\n' + OPERATOR_PLAYBOOK`；tools = 上述 13 个；
   `cwd = sessionDir`（启动时确保存在）；`piSessionFile = session.piSessionFile`；
5. 调用 `screwPiChat.runTurn(request, handler, { signal, onEvent })`；
   `onEvent` 的 delta/message 转成 `ChatTurnEvent`；最终 assistant.message 写 DB；
6. handler 开始/结束写 tool call 记录并 yield tool.started/tool.finished；
7. completed 后：若结果含 `piSessionFile` 调 `setPiSessionFile`；记录 model（若可得）；
   yield `turn.finished`；finally 必须 `releaseTurn`；
8. runtime 抛错/取消：message 记 error/aborted，yield failed/aborted 的 `turn.finished`，仍释放 lease。

工具 handler 规则：

- 所有 task/finding 工具先 `requireBoundTask(session, taskId)`；`finding_show` 必须检查
  `finding.taskId === session.taskId`。
- `engagement_create`：仅当 session.engagementId/taskId 都为 null；调
  `screwEngagement.createEngagement`；预算校验：
  - 缺省 aa=turns15/toolCalls70；
  - 如提供 turns/toolCalls，均为正整数且 ≤ envelope maxTotal；写入 budgetState allocated；
  - 成功后 `bindEngagement`；
  - `tokens`/`wallClockMs` 可透传给 Engagement，但不计入包络上限。
- `task_create`：session.engagementId === args.engagementId 且 taskId null；
  `createTask` 后 `bindTask`；bind 失败时取消/关闭刚建 Task（或同一事务回滚）并返回错误；
  handler 成功时发出 `session.task_bound` 事件（可 push 到事件队列，由 send 转发给 UI）。
- `task_show`：组合 `getTaskDetails`、`getBalances`、`listFindings`，不返回原始 Evidence 内容。
- `task_run`：校验 maxSteps 正整数（默认12）、maxWorkers 1..8（默认3）；传 `signal` 调
  `screwEngine.runTask(taskId,{maxSteps,maxWorkers,signal})`；**不要在工具里自动循环 topup**。
- `budget_top_up`：turns/toolCalls 至少一个、非负整数；`budgetState.topups >= maxTopups`
  或累计 allocated 超过 envelope 时返回 `budget_envelope_exceeded`；否则调用
  `screwBudget.topUp` 并 `recordBudgetAllocation(...,{topup:true})`；两者顺序按现有
  store.transaction 能力保证不会只成功一半，并测试失败路径。
- `finding_verify/reject`：只接受候选并调 `FindingService.verifyFinding`；证据/事实校验沿用服务。
- `report_generate`：服务端决定路径；不接收模型提供任意路径。
- 未知工具返回 `unsupported_operator_tool`；工具抛错必须转 `isError:true` 的 JSON 结果。

### 5.3 FakeChatRuntime 与测试

`packages/testkit/src/fake-chat-runtime.ts`：

- 顺序脚本：`{toolCalls?: [{name,arguments}], assistantText?, status?, error?, delayMs?}`；
- 每次 `runTurn` 调 handler 并捕获工具返回值；记录 requests/sessionFiles/active/maxConcurrent；
- 支持延迟/手动释放以测试并发 turn lease、取消；
- 提供 `FakeChatRuntimePlugin` 注册 `screwPiChat`。

`packages/host/test/operator.test.ts` 至少覆盖：

1. createSession 初始无 Task；send 后 FakeChatRuntime 收到正确 prompt/systemPrompt/tools；
2. 完整 fake 流程：engagement_create → task_create → task_start → task_run →
   finding_list → report_generate，后续调用使用工具返回值中的 ID，用户未输入 ID；
3. 跨 Session 的 taskId、findingId、evidenceRefs 被拒绝；未知工具/非法参数/未绑定调用返回错误；
4. `engagement_create` 重复调用被拒；`task_create` 后改绑被拒；
5. 默认预算 15/70 与包络 45/240/2；top-up 在包络内成功；超 maxTopups/累计 turns/toolCalls
   返回 `budget_envelope_exceeded`；budgetState 持久化；verify/reject 写 `operator-agent`；
6. turn lease：并发 send 仅一个进入 runtime，另一个得到 `session_busy`；完成后可再次进入；
7. signal abort 调 runtime.abort、释放 lease、写 aborted turn；archive 后 send 失败；
8. 报告写入 `reportDir/<sessionId>` 且内容来自真实 Task。
9. 工具清单不含 approvals/bash 等越权工具。

验收：`pnpm build && node --test packages/host/dist/test/operator.test.js && pnpm test`
提交：`feat(chat): add operator tools and service`

## 6. WP-4：PiChatRuntime

### 6.1 实现

新增 `packages/plugin-pi/src/chat.ts`：

- `PiChatRuntimeService`（服务名 `screwPiChat`）实现 `ChatAgentRuntime`；
- `PiPlugin.apply` 创建 `PiRuntimeService` 后创建它；两者共用配置；
- `runTurn(request, handler, options)` 调 `PiRuntimeService.runChatTurn(...)`；**不复制** spawn/JSONL/超时/清理逻辑。

扩展 `PiRuntimeService`（`packages/plugin-pi/src/index.ts`）：

- 抽取现有 child 管理的公共部分（或抽出私有 helper）供 role run 与 chat turn 复用；
- 增加 `runChatTurn(request, handler, options)`：
  - 启动与现有 worker 同型的 child，role=`operator`；
  - custom tools = request.tools，`tools` allowlist 只包含这些名字，`noTools:'builtin'`；
  - 不加载 Worker gateway extension，不提供 builtinToolGate；
  - session：
    - `request.piSessionFile` 存在：`SessionManager.open(file, request.sessionDir, request.cwd)`；
    - 否则 `SessionManager.create(request.cwd, request.sessionDir, { id: request.sessionId })`；
  - 完成后取 `sessionManager.getSessionFile()` 填入 `ChatTurnResult.piSessionFile`；
  - 转发 `ChatRuntimeEvent`（assistant.delta/message）到 `options.onEvent`；
  - tool.call 仍走现有 `AgentToolHandler` handler（child→host RPC），不回传直连 DB；
  - 中止/退出/超时清理与现有 `PiRuntimeService.run` 一致；不留下 child。
- 扩展 `rpc.ts` / `worker.ts`（优先复用 worker 入口，不复制一整份 worker）：
  - chat 请求携带 sessionId/sessionDir/piSessionFile?；
  - chat 模式 worker 用持久化 SessionManager，非 chat 继续 `inMemory`；
  - worker 将 assistant 文本增量/最终文本按新的 RPC 事件发回；仅 chat 模式发；
  - run result 可携带 sessionFile；不影响 Planner/Worker 现有消息；
  - 如果 RPC 类型变复杂，新增独立 `chat.start`/`chat.event` 消息变体，不要改乱现有 RPC 测试期望。
- core `AgentRunEvent` 与普通 AgentRuntime 行为不因 chat 字段改变（除非是可选兼容扩展，并补现有测试）。

### 6.2 测试 `packages/plugin-pi/test/pi-chat.test.ts`

1. 同一 file 两轮：第一轮创建 session 文件，第二轮恢复后 mock OpenAI 请求包含前一轮消息；返回值 sessionFile 一致；
2. mock 请求 tools 只有提供的 custom tools，无 builtin；不加载 gateway extension；
3. Pi 模型发起 tool call（如 `task_show`），host handler 收到参数并返回结果，模型接着完成；
4. onEvent 收到 assistant delta/message；完成后 activeCount=0；
5. 两个 session 并发 `runTurn`：activeCount=2，上下文互不串；
6. abort 时 completed 为 cancelled、无残留 child；session 文件不损坏；
7. 现有 Planner/Worker real Pi/rpc 测试全部通过。

验收：`pnpm build && node --test packages/plugin-pi/dist/test/pi-chat.test.js packages/plugin-pi/dist/test/pi-plugin.test.js packages/plugin-pi/dist/test/rpc.test.js && pnpm test`
提交：`feat(pi): add persistent chat turn runtime`

## 7. WP-5：CLI `screwllum chat`

### 7.1 CLI 适配器

`apps/cli/src/chat.ts`：

```ts
export interface ChatCliOptions {
  continue: boolean;
  resume?: string;
  json: boolean;
  budgetEnvelope?: Partial<ChatBudgetEnvelope>;
}
export function parseChatArgs(argv: string[]): ChatCliOptions
export async function runChatCommand(argv: string[]): Promise<number>
```

- `apps/cli/src/index.ts` 增加 `chat` 到 help；`if (command === 'chat') return runChatCommand(rest);`
  其他命令分发保持原样。
- `runChatCommand` 根据 `SCREWLLUM_HOME` / `SCREWLLUM_MODEL` 创建 `createCliHost`；
  - `--resume <id>`：`getSession` 且 open；
  - `--continue`：`resumeLatest()`，无则新建；
  - 默认：`createSession`；
  - 可选高级参数 `--max-total-turns` / `--max-total-tool-calls` / `--max-topups`
    传给 createSession；非法值报错。
- `createCliHost`（`apps/cli/src/runtime.ts`）挂载 `ChatSessionsPlugin`、`OperatorPlugin`：
  - sessionDir = `join(dirname(storePath), 'chat')`；
  - reportDir = `join(dirname(storePath), 'reports')`；
  - 创建目录，不影响现有 CLI/M3 测试。
- REPL：
  - 启动显示 `session_xxx · Operator Pi ready`；`--json` 先输出 `{type:'session.created',sessionId,...}`；
  - 读 stdin 行；空行忽略；`/exit`、`/quit`、`/help` 纯本地命令；
  - 普通输入：`for await (const event of ctx.screwOperator.send(session.id, line)) render(event)`；
  - 普通渲染：assistant 文本/delta、tool started/finished 摘要、task_bound、turn finished；
    不打印隐藏推理/大 Evidence；
  - `--json`：每条 ChatTurnEvent 一行 JSON（NDJSON）；stdin EOF 自动退出；
  - SIGINT：调用 `ctx.screwOperator.abort(session.id)`，打印 cancelled，回到 REPL/或退出；
  - finally `ctx.fiber.dispose()`。
- 审批提示（第一版足够）：
  - turn 运行中如 `ctx.screwApprovals.list(taskId,'pending')` 出现新项，CLI 输出
    `[approval needed] <id> <summary>` 以及
    `run in another terminal: screwllum approvals approve <id> --note "..."`；
  - CLI 不自动 approve/deny；无 taskId 时无审批。
- 注意：独立 CLI 命令 `task.run` 的审批仍由现有 CLI 处理；chat 的审批由用户/前端调用宿主。

### 7.2 Playbook 与 README

`packages/host/src/operator-playbook.ts` 导出中文/英文皆可的操作手册字符串（建议中文，模型可理解）：

- 你是 Screwllum Chat Operator；自然对话；不要直接探测目标；只用给定受控工具；
- 用户未给出授权目标/范围时先询问；建立 Engagement 需 User 明确授权信息；
- 调用顺序：engagement_create → 保存 engagementId → task_create → 保存 taskId/goalIds →
  task_start → task_run；后续 task 工具传 taskId；
- 处理 task_run 结果：active/max-steps-reached 直接再 run；paused/wrapup-complete 且目标未
  完成且预算包络允许 → budget_top_up → task_resume → task_run；不要无限追加；
- 用 task_show 查看 facts/budget/checkpoint；不要凭记忆编造事实；
- Finding：读取列表与详情；证据充分才 verify，重复/不可复现才 reject；说明 candidate 未验证；
- 结束 report_generate，并向用户说明 verified/candidate/阻塞；新测试需新 chat session；
- 工具失败时解释并重试一次或停止，不绕过权限/预算。

`OperatorService` 系统提示词固定段 + playbook；`.agents/skills/screwllum-lab-run` 保持给外部 CLI
用户，不改为 chat 专用。

README 增加：

```bash
export SCREWLLUM_HOME=/tmp/screwllum-chat-lab
export SCREWLLUM_MODEL='local-gateway/auto/deepseek-v4.1-flash'
screwllum chat
screwllum chat --continue
```

以及默认预算包络与 `turns/toolCalls` 才真实强制的说明。

### 7.3 测试 `apps/cli/test/chat.test.ts`

- help 含 `chat`；参数解析默认/--continue/--resume/--json/非法值；
- 非交互 stdin `/exit\n` + 临时 `SCREWLLUM_HOME`：进程成功退出、DB 中有 `chat_sessions` 行
  （taskId null）；不调用模型；
- `--json` 首条 `session.created`；
- 若不能轻松注入 fake chat runtime 到子进程，则让 CLI 测试只覆盖命令/JSON/空会话，完整工具
  流程由 host operator.test/pi-chat.test/手动 smoke 覆盖。不要为此引入生产专用环境后门。

验收：`pnpm build && node --test apps/cli/dist/test/chat.test.js apps/cli/dist/test/cli.test.js && pnpm test`
提交：`feat(cli): add screwllum chat`

## 8. WP-6：端到端、手工验证、文档

### 8.1 代码级 E2E

新增 `packages/host/test/chat-e2e.test.ts`（或合并到 operator.test）：

1. FakeChatRuntime + FakePiPlugin + 真实 Engine/ChatSession/Operator：
   - 用户文本触发脚本工具序列：engagement_create → task_create → task_start → task_run（Planner/Worker fake 脚本）→ task_show → report_generate；
   - 断言 session 自动 ID、无用户 ID 输入、taskId 绑定、facts/findings/report 落盘、Operator 后续调用使用正确 ID；
   - 覆盖一次 task_run 返回 wrapup-complete 后 top-up/resume/run 的脚本（使用预算耗尽场景或简化 result 脚本），验证包络。
2. 真实 PiChatRuntime + scripted mock provider：
   - Operator Pi 真实子进程调用至少一个宿主工具（如 engagement_show/task_show），获得结果并最终文本；
   - 断言上下文持久化文件与无残留 child。
3. 现有 `real-pi-*` 与 49 个基线测试全部通过。

### 8.2 真实 lab 手工 smoke

准备独立 `$SCREWLLUM_HOME` 和 `pi/models.json`（参考 README），执行：

```bash
node apps/cli/dist/src/index.js chat
```

在授权 CTF/lab 中验证：

- 输入自然语言目标/授权后，无用户手输的 ID 出现；
- Operator 创建 Engagement/Task，默认 3 并发内部 Worker 任务可运行；
- task_run 暂停时 Operator 根据包络 top-up/resume；不会超过默认 2 次 topup；
- 读取 Facts，Finding candidate 经适当 verify/reject，生成 Markdown/JSON 报告；
- `/exit` 后 `chat --continue` 恢复同一 Session；旧 Session/Task/Evidence/Report 仍在；
- 现有直接 CLI `task show`/`finding list`/`report` 能操作同一 Task。

将 smoke 结果（session/task ID、耗时、预算、Flag/Finding、报告路径）记录到方案文档“实施记录”，
不把 Flag 或密钥写进 Git。

### 8.3 文档

- 更新 README chat 用法；
- 更新 `operator-chat.md` 状态为“已实现（日期）”，同步实现偏差；
- 更新本计划状态与各 WP 完成记录；
- 最终 `git diff --check`、`pnpm test`、提交、合并 `feat/chat-operator` 到 `main`。

## 9. 整体完成定义

- `screwllum chat` 无参数自动创建 Session，`--continue` 恢复最近 open Session；
- 用户只输入自然语言，不输入任何内部 ID；Agent 从工具返回中复用 ID；
- 一个 Session 最多绑定一个 Engagement/Task，Task 绑定唯一且不可改；
- Chat Session/消息/工具记录持久化；Pi 原生对话 session 可恢复；
- Operator 工具白名单严格，无 builtin/approval 等越权工具，所有调用受 Session 绑定校验；
- 默认预算包络（45/240/2）和 top-up 次数真实阻止超限；
- 真实 PiChatRuntime、FakeChatRuntime 集成测试通过；现有 49 个测试全过；
- 至少一次真实授权 lab 的手工 smoke 完成并记录；
- 每个 WP 有独立 commit，最终工作树干净；
- Web 服务/WebUI 不在本轮，但 OperatorService/ChatAgentRuntime/ChatTurnEvent 可作为其直接后端。

## 10. 风险与处理

- **嵌套事务**：先确认 `screwStore.transaction` 是否可嵌套；`createTask`/`topUp` 内部已有
  事务。不要假设保存点。需要原子“创建+绑定”或“topUp+记录预算”时，用单层 repository 操作或
  明确补偿并在测试覆盖失败路径。
- **Pi session 文件首轮**：first turn 前 `piSessionFile` 为 null；完成后写 DB。首轮失败但已生成
  文件时记录路径供排查；不静默删除。
- **长 handler**：`task_run` 必须在 handler 内 await，把 signal 传入 Engine；abort 后 child/
  tool/lease 都要清理。
- **审批 UX**：第一版 CLI 只提示 pending approval ID 与外部命令，不把 approve 工具给 Operator；
  WebUI 以后直接调用宿主审批 API。
- **上下文膨胀**：第一版不做强制 compaction；记录限制，Web 前再评估摘要/上下文管理。
- **错误泄露**：不把 API key、完整环境、原始大 Evidence 写入聊天库或标准输出；工具错误只返回安全摘要。
