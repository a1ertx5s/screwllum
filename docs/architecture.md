# Screwllum 当前实现架构

> 状态：As-built（2026-12-26 基础架构；2026-12-27 增补 Web 工作区）
> 目的：给后续开发者的**主入口文档**，以当前代码行为为准。历史设计讨论见
> [design.md](design.md)，专题方案见 [docs/plans](plans/)。
>
> 当前实现已包含：确定性 CLI、会话级自治 Operator（`screwllum chat`）、Pi 原生工具
> gateway、并行 Worker、审批/自批准、预算、Evidence/Facts、Finding 验证和报告，以及
> Web 工作区（Fastify API 与 React 前端，当前契约 `0.10.0-auto-continue.1`，95 个操作）。
> 本文件主要记录 CLI 与共享运行时；Web 部署见 [deployment.md](deployment.md)，联调与验收见
> [第六阶段记录](plans/frontend/phase-6.md)。仍未包含后台 daemon、真实 token/wall-clock 计量
> 和 Bash 沙箱。

## 1. 先理解这五条原则

1. **SQLite 是唯一业务真值。** Task/Goal/Intent/Fact/Finding/Evidence 元数据、审批、预算、
   聊天 Session、附件元数据都在 SQLite；Pi 会话文件只保存模型上下文，附件内容在内容寻址目录，
   Cordis 事件只是通知。
2. **模型只提议，Host 决定。** Planner/Worker/Operator 都调用工具表达意图；状态转换、范围、
   风险、预算、Evidence 存证、Finding 验证由 Host 服务校验并落库。
3. **两种模型运行时，权限不同。**
   - 外层 Operator Pi：会话级编排者，只能调用 19 个受控 Screwllum 工具；
   - 内层 Planner/Worker Pi：执行角色，Worker 可经 gateway 使用 Pi 原生工具。
4. **Pi SDK 只存在于 `packages/plugin-pi`。** Core/Host/CLI 只依赖框架无关的
   `AgentRuntime`、`ChatAgentRuntime` 契约，不 import Pi。
5. **新 Session 默认自治 + 自批准，但 Host 的硬校验仍存在。** Scope、风险、能力、
   `turns/toolCalls` 预算、Evidence 约束和 Finding 状态机不会被 LLM 绕过。

## 2. 系统全貌

```text
                    ┌──────────────────────────────┐
  CLI / 未来 Web ──▶│ apps/cli (composition root)  │
                    └──────────────┬───────────────┘
                                   │
               ┌───────────────────▼───────────────────┐
               │ OperatorService (screwOperator)        │
               │ send() 单轮 / runObjective() 自治循环   │
               └───────────────┬───────────────────────┘
                               │ ChatAgentRuntime / 15 tools
                    ┌──────────▼───────────┐
                    │ PiChatRuntimeService │  screwPiChat
                    │ plugin-pi/src/chat   │
                    └──────────┬───────────┘
                               │ isolated child JSONL RPC
                    ┌──────────▼───────────┐
                    │ Operator Pi process  │  role=operator
                    │ persistent Session   │  no builtin tools
                    └──────────┬───────────┘
                               │ tool.call RPC
                    ┌──────────▼───────────┐
                    │ Operator tool handler│
                    │ operator.ts          │
                    └──────────┬───────────┘
                               │ Host service calls
┌──────────────────────────────▼────────────────────────────────┐
│ Engagement / Engine / Budget / Approvals / Evidence / Finding │
│ Report / ChatSessions / Store                                │
└───────────────┬───────────────────────────────┬───────────────┘
                │ AgentRuntime (screwPi)         │ SQLite / files
      ┌─────────▼─────────┐             ┌───────▼────────────────────┐
      │ Planner Pi        │             │ screwllum.db               │
      │ Worker Pi × N     │             │ evidence/<sha256>          │
      │ via ToolGateway   │             │ chat/ Pi session files     │
      └─────────┬─────────┘             │ reports/<sessionId>/       │
                │                       └────────────────────────────┘
      ┌─────────▼──────────────────────────────┐
      │ Policy → Approval → Budget → Executor  │
      │ http_probe / Pi builtin gateway hooks  │
      │ → Evidence → Fact/Finding constraints  │
      └────────────────────────────────────────┘
```

### 进程边界

- **Host/CLI 进程**：SQLite、Host 服务、Operator 工具处理函数、Engine 调度器。
- **Operator Pi 子进程**：一轮 `runObjective` 的每一步通过 `screwPiChat` 启动；只拿
  custom tools 和聊天上下文，不拿 builtin tools、gateway extension、数据库。
- **Planner/Worker Pi 子进程**：`screwPi` 启动；Planner/wrap-up 只有 custom tools；
  Worker 可显式启用 Pi builtin tools，但 `tool_call`/`tool_result` 必须经 RPC 回 Host
  ToolGateway 的 gateway extension。子进程默认只继承最小环境；Host 可通过
  `SCREWLLUM_WORKER_ENV_ALLOWLIST` 显式放行指定环境变量给 Worker，默认空列表。
- **http_probe 子进程**：固定 GET 执行器，最小环境变量，不跟随重定向，响应体上限 64 KiB，
  超时 12 秒（由 CLI 配置）。

## 3. 代码组织与依赖

```text
apps/cli/                命令行入口、composition root、行式 REPL、最小 TUI
packages/core/           领域/状态机/预算/策略/AgentRuntime/Chat 契约（无 Cordis Service）
packages/host/           SQLite、Host 服务、ToolGateway、Engine、Operator、报告、http_probe
packages/plugin-pi/      Pi SDK 唯一依赖；PiRuntimeService、PiChatRuntimeService、RPC/worker
packages/testkit/        FakePi、FakeChatRuntime、FakeExecutor（测试）
docs/                    当前架构、历史设计、专题计划
examples/                engagement/task/scope YAML 示例
```

依赖方向：

```text
apps/cli ──▶ @screwllum/host ──▶ @screwllum/core
          └─▶ @screwllum/plugin-pi ──▶ @screwllum/core
tests ──▶ @screwllum/testkit
```

`packages/host/package.json` 不依赖 Pi；只有 `packages/plugin-pi` 依赖
`@earendil-works/pi-coding-agent@1.11.0`。TypeScript 编译由根目录 `tsc -b` 完成，产物在各
包的 `dist/`。

### 主要文件地图

| 文件 | 职责 |
|---|---|
| `packages/core/src/domain.ts` | Engagement/Task/Intent/Goal 类型与状态转换 |
| `packages/core/src/budget.ts` | Budget 单位、scope、预留/结算类型 |
| `packages/core/src/policy.ts` | 范围/风险/能力策略类型与纯校验 |
| `packages/core/src/agent-runtime.ts` | `AgentRuntime`、工具、事件、结果契约 |
| `packages/core/src/chat.ts` | Chat Session/消息/工具调用/`ChatTurnEvent` 类型 |
| `packages/core/src/chat-runtime.ts` | `ChatAgentRuntime`、`ChatTurnRequest` 契约 |
| `packages/core/src/findings.ts` | Finding/Verification 类型与状态 |
| `packages/host/src/store.ts` | SQLite 打开与 migration v1–v9 |
| `packages/host/src/repositories.ts` | 领域/预算/审批/证据/Finding 仓储 |
| `packages/host/src/chat-repository.ts` | Chat Session/消息/工具调用/多 Task 关联/每 Task 预算仓储 |
| `packages/host/src/engagement.ts` | Engagement/Task/Goal/Intent/Checkpoint |
| `packages/host/src/budget.ts` | 预算账户、reserve/settle/release/topUp |
| `packages/host/src/policy.ts` | 策略服务 |
| `packages/host/src/evidence.ts` | 内容寻址 Evidence 存储与读取 |
| `packages/host/src/approvals.ts` | 审批请求、等待、决定、审计、自批准 |
| `packages/host/src/artifacts.ts` | 本地附件内容寻址存储、Session/Task 归属、Worker 输入 |
| `packages/host/src/findings.ts` | Finding 创建/候选/验证/拒绝、Goal 达成 |
| `packages/host/src/tools.ts` | ToolGateway：策略→审批→预算→执行→Evidence |
| `packages/host/src/engine.ts` | Planner/Worker 并行调度、wrap-up、预算与运行恢复 |
| `packages/host/src/reports.ts` | 确定性 Task 报告 JSON/Markdown |
| `packages/host/src/operator.ts` | `OperatorService`：17 工具、单轮 `send`、多 Task `runObjective` |
| `packages/host/src/operator-tools.ts` | Operator 工具 JSON Schema |
| `packages/host/src/operator-playbook.ts` | Operator 系统提示词/自治 playbook |
| `packages/host/src/chat-sessions.ts` | Session policy、多 Engagement/Task 归属、每 Task 预算、消息/工具记录、turn lease |
| `packages/host/src/http-probe.ts` | `screwExecutor` 的只读 http_probe 实现 |
| `packages/plugin-pi/src/index.ts` | `PiRuntimeService`（`screwPi`）与子进程生命周期 |
| `packages/plugin-pi/src/chat.ts` | `PiChatRuntimeService`（`screwPiChat`） |
| `packages/plugin-pi/src/rpc.ts` | Host↔Pi child JSONL RPC 类型/解析 |
| `packages/plugin-pi/src/worker.ts` | 真正创建 Pi `AgentSession` 的 worker；gateway extension、chat session |
| `apps/cli/src/runtime.ts` | `createCliHost` 插件装配顺序 |
| `apps/cli/src/chat.ts` | `screwllum chat` 参数、Session 选择、REPL/JSON 渲染 |
| `apps/cli/src/index.ts` | CLI 路由与 help |
| `apps/cli/src/commands.ts` / `m3.ts` | 确定性 CLI 命令实现 |
| `apps/cli/src/tui.ts` | 最小 legacy TUI shell（不是完整 UI） |

## 4. Cordis 服务与装配

`createCliHost`（`apps/cli/src/runtime.ts`）按以下顺序挂载：

```text
StorePlugin              screwStore
ChatSessionsPlugin       screwChatSessions
ArtifactPlugin           screwArtifacts
BudgetPlugin             screwBudget
EngagementPlugin         screwEngagement
FindingPlugin            screwFindings
PolicyPlugin             screwPolicy
EvidencePlugin           screwEvidence
ApprovalPlugin           screwApprovals
ToolsPlugin              screwTools
HttpProbeExecutorPlugin  screwExecutor
PiPlugin                 screwPi + screwPiChat
EnginePlugin             screwEngine
OperatorPlugin           screwOperator
```

`packages/host/src/contracts.ts` 在 `@deepseek-ai/cordis` 的 `Context` 上补充这些服务的类型。

核心服务：

| 服务名 | 责任 |
|---|---|
| `screwStore` | SQLite 连接、migration、Activity、事务 |
| `screwEngagement` | Engagement/Task/Goal/Intent/Checkpoint 生命周期 |
| `screwPolicy` | 范围/风险/能力校验 |
| `screwBudget` | 预留/结算/释放/top-up，余额查询 |
| `screwApprovals` | 审批 pending/approved/denied/expired、等待与决策 |
| `screwEvidence` | SHA-256 内容寻址内容 + 元数据 |
| `screwFindings` | 候选 Finding、验证记录、Goal 达成 |
| `screwTools` | ToolGateway：统一执行路径与 Evidence/Fact 约束 |
| `screwEngine` | Planner/Worker/wrap-up 调度与 Task 运行 |
| `screwChatSessions` | Chat Session、消息/工具记录、策略、绑定、lease |
| `screwArtifacts` | 本地附件内容寻址存储、Session/Task 归属、Worker 输入文件列表 |
| `screwPi` | `AgentRuntime`：Planner/Worker Pi 子进程 |
| `screwPiChat` | `ChatAgentRuntime`：Operator Pi 持久化聊天回合 |
| `screwOperator` | 外层 Operator 工具分派与循环控制 |

## 5. 领域模型与数据库

### 5.1 聚合

```text
Session * ── * Engagement 1 ── * Task 1 ── * Goal
  │                                        ├─ * Intent ── * Fact
  ├─ * Task (via chat_session_tasks)       ├─ * Finding ── * FindingVerification
  ├─ * Artifact (本地附件)                 ├─ * Evidence
  ├─ * ChatMessage / ChatToolCall          └─ * Checkpoint
  └─ * ChatTaskBudget (每 Task 独立包络)
Task/Intent ── Budget accounts/reservations
Engagement ── Approval records
Task ── * Artifact (task_id, 复制到 Worker scratch)
```

- **Engagement**：`active | closed`，保存范围规则（domain/host/ip/cidr，allow/deny、ports）、
  `allowedRisks`、`autoApproveRisks`、`allowedCapabilities`、时间窗和预算。
- **Task**：`draft → active ↔ paused → closing → completed | failed | cancelled`；带 `kind`
  （`general|web|reverse|crypto|pwn|code_audit|forensics|misc`）。
- **Artifact**：显式附加的本地文件，按 SHA-256 内容寻址；属于一个 Session，挂到一个 Task 后
  由 Engine/PiRuntimeService 复制到 Worker 临时 scratch 根目录。
- **Intent**：`pending → ready → running → done | blocked | exhausted | failed | cancelled`，
  每个有优先级、claim token 和 lease。
- **Goal**：`open | achieved | waived | cancelled`；验证绑定 Goal 的 Finding 可使其 achieved。
- **Fact**：必须属于 Task；`observed` 类事实需要 Evidence refs，`inferred` 可仅作推断。
- **Finding**：`candidate → verified | rejected`（不可重复改写）；
  `finding_verifications` 保存 verdict、note、verifier、evidence refs、时间。
- **Evidence**：元数据在 SQLite，内容在内容寻址文件目录；Finding/Fact 引用必须属于同一 Task。
- **Approval**：`pending → approved | denied | expired`，记录 requested/decided、summary、
  risk、capability、actor 与原因。

### 5.2 SQLite migration（`packages/host/src/store.ts`）

| 版本 | 内容 |
|---|---|
| v1 `m0_activity` | activity 基础 |
| v2 `m1_domain` | engagements、tasks、goals、intents、facts、assets 等 |
| v3 `m1_budget` | budget accounts / reservations |
| v4 `m2_engine_runtime` | approvals、evidence、task runtime/checkpoint 等 |
| v5 `m2b_wrapup` | wrap-up 状态 |
| v6 `m3_findings` | findings、finding_verifications |
| v7 `chat_sessions` | chat_sessions、chat_messages、chat_tool_calls |
| v8 `chat_operator_policy` | `approval_mode`、`loop_mode`、`max_loop_iterations` |
| v9 `multi_task_artifacts` | `tasks.kind`、Session↔Engagement/Task 关联表、`chat_task_budgets`、`artifacts` |

**不要修改已发布 migration 的 SQL**；新变更追加新版本。所有表在打开时自动迁移。

### 5.3 Chat Session 数据

```text
chat_sessions
  id              session_<hex> (newId('session'))
  title           Task 绑定/创建时的标题，可空
  status          open | archived
  engagement_id   兼容字段：Session 的第一个 Engagement（不再限制只能一个）
  task_id         兼容字段：Session 的第一个 Task（不再限制只能一个）
  active_task_id  当前活跃 Task；task_* 工具会更新它
  pi_session_file Pi 原生持久化 session JSONL 路径
  model           解析后的模型选择器（可空）
  approval_mode   human | self-approve
  loop_mode       single | autonomous
  max_loop_iterations 默认 8（1..100）
  budget_envelope_json {maxTotalTurns,maxTotalToolCalls,maxTopups}
  budget_state_json    {allocatedTurns,allocatedToolCalls,topups}
  active_turn_id / turn_lease_expires_at 一轮 Operator 的互斥租约
  created_at / updated_at / last_activity_at / archived_at
```

多对多归属与每 Task 预算：

```text
chat_session_engagements(session_id, engagement_id)   # 一个 Session 多个 Engagement
chat_session_tasks(session_id, task_id UNIQUE)        # 一个 Session 多个 Task；Task 仍只属一个 Session
chat_task_budgets(task_id PK, allocated_turns, allocated_tool_calls, topups)
artifacts(id, session_id, task_id, filename, size, sha256, storage_path, created_at)
```

`chat_sessions.budgetEnvelope` 表示**每个 Task** 的包络；`chat_sessions.budgetState` 兼容镜像
最近活跃 Task 的预算状态。真实 Task 预算在 `chat_task_budgets`；切换 Task 不会共享已分配额度。

同 Session 一轮一个 `ChatTurnEvent` 流：`turn.started`、`user.message`、
`assistant.delta`、`assistant.message`、`tool.started`、`tool.finished`、
`session.task_bound`、`turn.finished`、`loop.finished`。

## 6. 运行时链路

### 6.1 CLI / 聊天入口

```text
screwllum chat [--continue] [--resume <session-id>] [--json] [--file <path> ...] ...
  → createCliHost()
  → OperatorService.createSession / resume
  → 应用显式 policy flags
  → runChatRepl:
      single 模式:  ctx.screwOperator.send(sessionId, text)
      autonomous:   ctx.screwOperator.runObjective(sessionId, text)
```

默认新 Session：`approvalMode=self-approve`、`loopMode=autonomous`、`maxLoopIterations=8`。

策略 flags：

```text
--supervised        等价于 --human-approval + --single-turn
--self-approve      approvalMode = self-approve
--human-approval    approvalMode = human
--autonomous        loopMode = autonomous
--single-turn       loopMode = single
--max-loop-iterations N
--file <path>        可重复，Session 创建/恢复后导入附件
```

REPL 本地命令：`/attach <path>`、`/tasks`、`/help`、`/exit`/`/quit`。

`--continue`/`--resume` 且不传策略 flags 时保持数据库中的 Session 策略；显式 flags 通过
`OperatorService.configureSession` 覆盖。`configureSession` 不在 Operator 工具中暴露，
只能由本地用户/CLI 调用。

### 6.2 外层自治循环（`OperatorService.runObjective`）

```text
runObjective(sessionId, objective):
  loop iterations < session.maxLoopIterations:
    1. 第一次 prompt = 用户 objective；后续 prompt = 固定 continuation prompt
    2. 调 send() 跑一个 Operator Pi turn，转发全部 ChatTurnEvent
    3. 若 turn aborted/failed → loop.finished aborted/failed
    4. 读 Session 全部 Tasks（task_list 数据来自 chat_session_tasks）：
       active Task terminal 且还有未完成 Task → 切换 activeTaskId，自动下一轮
       active Task terminal 且没有未完成 Task → loop.finished（completed/failed/cancelled）
       active Task 预算耗尽且无 next → blocked；有其他未尝试 Task → 跳过并继续
    5. 未终止且未到迭代上限 → 自动继续下一轮（continuation prompt 要求不向用户提问）
    6. 到上限 → loop.finished max-iterations
```

- 每轮 `send()` 单独获取/释放 Session turn lease；
- 用户 Ctrl+C → `OperatorService.abort(sessionId)` 取消当前 Pi child/turn → 循环停止；
- `runObjective` 失败/取消不会清空 Task、Evidence 或 Session；
- `loop.finished` 是新增的遍历结束事件，`--json` 会直接输出 NDJSON。

### 6.3 单轮 `send()`

1. 验证 Session open、文本非空、获取 turn lease；
2. 保存 user message；
3. 构造 `ChatTurnRequest`：系统提示词 + Operator playbook + 当前 Session 附件摘要、
   19 个工具、`sessionDir`、`piSessionFile`、模型；
4. `screwPiChat.runTurn(...)` 启动 Operator Pi child；`onEvent` 处理文本事件；
5. 工具调用回调进入 `OperatorService.handleTool`：
   - 写 `chat_tool_calls` 的 running；
   - `executeTool` 分派并校验 Session/Task 绑定；
   - 写结果和完成状态，流出 `tool.finished`；
6. Pi 完成结果写 `piSessionFile`；持久化 assistant message；
7. 释放 lease，`turn.finished`。

### 6.4 Operator 工具清单（19）

| 工具 | 作用 |
|---|---|
| `engagement_create` | 可多次创建：给 `target` 建网络 Engagement；不给 target/allow 建 `local-artifact` 本地 workspace；创建/关联 Session |
| `engagement_show` | 查属于当前 Session 的任一 Engagement |
| `task_create` | 创建 Task，支持 `kind`、`artifactIds`、`localPaths`；Host 导入 localPaths 文件；追加 artifact/target-boundary 描述；关联 Session 并设为 active |
| `task_list` | 列出当前 Session 的全部 Task（id、kind、title、status），可选 status/kind 过滤 |
| `task_start` | draft → active |
| `task_show` | Task/Goals/Intents/Facts/budget/wrapup/checkpoint/findings/artifacts 摘要 |
| `task_run` | 调 `EngineService.runTask` 一次（默认 maxSteps=12, maxWorkers=3） |
| `budget_top_up` | 在 Session 包络内 top-up |
| `task_resume` | paused → active |
| `task_add_intents` | 向 active Task 注入新 Intent |
| `task_close` | `completed | failed | cancelled` 终止 Task |
| `artifact_list` | 列出当前 Session 本地附件的 artifactId、文件名、大小、SHA-256、所属 Task |
| `file_read` | 只读：按 `artifactId` 读取当前 Session 附件，或按 `path` 读取用户在本会话中明确给出的本地路径；支持 `offset`/`limit`，拒绝非普通文件 |
| `web_fetch` | 只读：对当前 Session 已绑定 Engagement 的 host/port 授权范围发送 HTTP(S) `GET`/`HEAD`，可带 headers 读取题目/API 元数据；不跟随重定向，不能 POST/write |
| `finding_list` / `finding_show` | 查候选/验证记录 |
| `finding_verify` / `finding_reject` | 记录 `verifiedBy: operator-agent` |
| `report_generate` | 生成 Markdown/JSON 报告到 Host 指定目录 |

**没有** Bash、写文件、写远端状态、SQL、审批决策或修改 Session 策略的工具。`web_fetch` 仍经过
Policy 的 Engagement 范围、时间窗、capability 与 risk 校验；`file_read` 只能读会话附件或用户在
对话中明确提供的本地路径，不能扫描宿主机或读取其他会话。`web_fetch` 的请求头值在工具审计日志
与 SSE 中脱敏。

#### `engagement_create` 的默认值

提供 `target`（URL/host）或显式 `allow` 时创建网络 Engagement；都不提供时创建本地 workspace
Engagement（`allow=[{kind:'host',value:'local-artifact'}]`），供逆向/代码审计等无网络任务使用。
缺省 Host 填：

```text
authorizationRef = self-declared://operator-agent/<sessionId>
name             = Autonomous engagement <ISO time>
allow            = 从 target 解析的 host/ip，或 local-artifact 本地 workspace
ports            = 从 URL/scheme 推断（https 443 / http 80 / 无 scheme [80,443]）
allowedRisks     = passive, active
allowedCapabilities = http_probe
notBefore/notAfter  = now / now + 24h
budget           = defaultEngagementBudget (turns 15, toolCalls 70)
```

这些默认值仍写进正常 Engagement 并由原 Policy/ToolGateway 校验；`authorizationRef` 是
**自声明元数据**，不冒称外部真实授权。

Task/Artifact 关联：

- `task_create` 的 `artifactIds` 必须属于当前 Session 且未挂到其他 Task；`localPaths` 是用户在
  对话中明确给出的本地路径字符串，Host 调用 `ArtifactService.attach` 复制/哈希为 Artifact；
  Operator 可在分派前通过 `file_read` 读取该路径做规划，但文件导入仍由 Host/ArtifactService 完成；
- 成功创建/绑定 Task 后，Artifact 的 `task_id` 指向该 Task，Task description 自动写明文件名；
- `chat_task_budgets` 初始化为该 Engagement 的 `turns/toolCalls`；
- `active_task_id` 设为该 Task；`task_show/start/run/resume/budget/top_up/close` 也会把对应 Task
  设为 active。

### 6.5 自批准（Host 侧）

`ApprovalService.request(input)` 插入 pending 审批并写 `approval.requested` Activity 后：

```text
ChatSessionRepository.getByTaskId(input.taskId)
  └─ session.approvalMode === 'self-approve'
       → decide(approved, by='self-approve-mode',
                reason='auto-approved by autonomous session policy')
```

审计字段：`status=approved`、`decidedBy=self-approve-mode`、`decisionReason=...`、
`approval.decided` Activity。`human` 模式或无 Session 绑定的 Task 保持 pending。

注意：

- 自批准只发生在 **已经到达审批环节且已通过 scope/risk/capability/time/budget 检查** 的
  请求上；
- Engagement 的 `autoApproveRisks` 仍存在，可在 ToolGateway 更早阶段跳过审批；
- Operator 永远没有 `approvals_approve/deny` 工具；
- 自批准并非 OS 级沙箱（见第 9 节）。

### 6.6 内层 Engine 循环

`EngineService.runTask(taskId, {maxSteps?, maxWorkers?, signal?})`：

- 输入：active Task；
- Worker 的 `AgentRunRequest.inputFiles` 来自 `screwArtifacts.getTaskInputFiles(taskId)`；
  `PiRuntimeService` 在 spawn 前把每个文件复制到该 Worker 临时 scratch 根目录（basename 去路径），
  所以 Worker 的 `read`/Bash 能在 cwd 中看到题目附件；Planner/chat 不获得这些文件；
- 最多同时 **3 个 Worker**，`maxWorkers` 范围 1..8；
- Planner 是唯一创建 Intent 的角色；Worker 原子 claim 单个 Intent；
- `turns` 在 claim/启动前预留，`toolCalls` 在 ToolGateway 原子预留；
- 至少保留一个 wrap-up turn；预算不足时停止新 Worker，等待已启动 Worker 结束，然后
  由 wrap-up Planner 写 checkpoint，返回 `paused / wrapup-complete`；
- Tool budget 耗尽时 drain 同级 Worker 并进入单次 wrap-up；
- Worker 使用独立子进程、claim token、AbortController；槽位释放后补位；
- 无新 Intent 时返回 `paused / planner-no-new-intents`；
- 没有内置自动后台循环；由用户 CLI 或 Operator loop 再次调用 `task_run`。

结果形状：

```ts
interface EngineRunTaskResult {
  taskId: string;
  status: TaskStatus;        // 通常 active 或 paused
  reason?: string;           // wrapup-complete / planner-no-new-intents / max-steps-reached / ...
  steps: number;
}
```

### 6.7 ToolGateway 路径

```text
Worker builtin / http_probe / custom tool
  → PolicyService 校验 scope/risk/capability/time
  → ApprovalService（autoApproveRisks 或 self-approve 可自动通过；否则 pending 等待）
  → BudgetService 预留 toolCalls
  → Executor（http_probe 子进程 或 Pi builtin / Worker handler）
  → EvidenceService 存证（SHA-256 内容 + metadata）
  → tool result 返回（可带 evidenceId / appendText）
```

`http_probe` 当前只做一次 GET，最大 64 KiB，12 秒超时，不跟随重定向，剥离 `set-cookie`。
Pi Worker 的 builtin tool 通过 worker 内第一方 `tool_call`/`tool_result` extension 经 RPC
回 Host；Planner/wrap-up 不启用 builtin。工具调用失败/断链 fail closed。

## 7. Pi 运行时细节

### 7.1 两个 runtime service

```text
PiPlugin.apply:
  PiRuntimeService      → ctx service name screwPi
  PiChatRuntimeService  → ctx service name screwPiChat
```

- `PiRuntimeService.run(request, handler, options)`：原有角色运行，使用临时 scratch 目录和
  `SessionManager.inMemory`，每 run 一个 child；若 `request.inputFiles` 非空，spawn 前把文件复制
  到 scratch 根目录并做安全文件名/重名处理；
- `PiRuntimeService.runChatTurn(request, handler, options)`：给 `screwPiChat` 复用同一
  子进程管理逻辑；请求传 `chat: {sessionId, sessionDir, piSessionFile?}`；
- Worker/Planner child 仍是 role 运行；Operator chat 固定 role=`operator`、无 builtin。

### 7.2 Chat session 持久化

- `sessionDir` 默认 `$SCREWLLUM_HOME/chat`；
- 首轮用 `SessionManager.create(cwd, sessionDir, {id: sessionId})`，之后用
  `SessionManager.open(piSessionFile, sessionDir, cwd)`；
- worker 读出 `sessionManager.getSessionFile()` 放入 result 的 `piSessionFile`，Host 写入
  `chat_sessions.pi_session_file`；
- Pi `message_update` 的 `text_delta` → RPC `chat.event` `assistant.delta`；
  assistant `message_end` → `assistant.message`；
- 对话每轮 child 退出，但上下文在 JSONL 文件中持久化；Host 重启后仍可恢复；
- `chat_messages` 是产品展示/审计投影，不充当 Pi 的模型上下文真值。

### 7.3 RPC 与 worker

- Host↔worker 通过 stdin/stdout JSONL，`AGENT_RPC_PROTOCOL_VERSION = 1`；
- RPC 类型在 `packages/plugin-pi/src/rpc.ts`，worker 入口 `dist/src/worker.js`；
- `run.start` / `tool.call` / `tool.result` / `builtin.before/after/decision/result` /
  `event` / `chat.event` / `run.cancel` / `result` / `shutdown`；
- Worker 使用精简环境，保留 PATH、HOME、TMPDIR 等项。Windows 还提供 SYSTEMROOT，默认用
  系统和 Program Files 下的 Windows PowerShell 模块目录构造 `PSModulePath`。通过
  `SCREWLLUM_WORKER_ENV_ALLOWLIST` 显式传入的同名变量优先。默认不继承宿主的 API Key 和数据库路径。
  模型凭据由 Pi 从 `$SCREWLLUM_HOME/pi/models.json` 读取。
- Pi 对话、Planner、Worker 和收尾子进程均通过管道与主服务通信。Windows 仅保留启动脚本的主窗口。
- Pi 自动 discovery/extensions/skills/MCP 被禁用，只加载首方 gateway extension（仅 Worker
  启用 builtin 时）。

### 7.4 模型配置

```text
SCREWLLUM_HOME=/tmp/my-screwllum-chat
SCREWLLUM_MODEL='local-gateway/auto/deepseek-v4.1-flash'
```

- 模型文件：`$SCREWLLUM_HOME/pi/models.json`（可选 `auth.json`）；
- `SCREWLLUM_MODEL` 必须匹配其中 `<provider>/<model-id>`，例如 provider `local-gateway`，
  model id `auto/deepseek-v4.1-flash`；格式错误或文件缺失会导致：
  `No valid model configured` 或 `Model ... was not found in ...models.json`；
- 模型配置不随仓库提交；新 `SCREWLLUM_HOME` 要重新复制 models.json。

## 8. 持久化与磁盘布局

默认 `SCREWLLUM_HOME = ~/.screwllum`（可用环境变量覆盖）：

```text
$SCREWLLUM_HOME/
  screwllum.db                    SQLite
  evidence/<sha256>               Evidence 内容
  artifacts/<sha256>              operator 附件（本地文件）内容
  chat/                           Pi Operator session JSONL
  reports/<sessionId>/            Operator 生成的报告
  pi/models.json, auth.json       Pi provider 配置（有权限限制）
```

CLI `doctor` 可使用 `:memory:` SQLite，并在临时目录创建 evidence。

## 9. 安全边界与已知限制（非常重要）

1. **没有 Bash/OS 沙箱。** 这是当前最大限制：Pi worker 的 `bash` 只有风险/审批 gate，
   没有 target/argv/egress/OS 沙箱，`read` 是 cwd 相对约束而不是内核级限制，Bash 实际能访问
   本机文件。真实自治 smoke 中，在目标一律 404 时，Worker 用 Bash 搜索了 `/tmp`、环境变量、
   进程和其他 lab 数据。自批准会放行 Engagement 允许风险内的这些请求。
   - 现有缓解：Operator playbook/系统提示词和自动写入 Task description 的 target-boundary
     文字；只能降低概率，不是硬安全；
   - 当前定位：默认 self-approve + autonomous 只适合可信、隔离的授权 lab；
   - 后续必须做：ToolGateway 的 Bash argv/path/目标 gate、OS/容器沙箱、输出/egress 限制。
2. **`authorizationRef` 不是真实验证。** Operator 默认写
   `self-declared://operator-agent/<sessionId>`；它代表用户授权意图，不是外部授权证明。
3. **自批准不让策略失效，但扩大了自动执行面。** Scope/allowedRisks/allowedCapabilities/
   时间窗/budget 仍是硬检查；在 human 模式或 `--supervised` 下恢复人工审批。
4. **模型仍然会犯错。** Host 会拒绝越权/错误 ID（例如真实 smoke 中一次
   `engagement_not_in_session`），但模型生成的 Task 文本/Finding 摘要仍需由证据和验证约束。
5. **预算部分真实计量。** `turns` 和 `toolCalls` 已真实预留/结算；`tokens` 和
   `wallClockMs` 尚未精确接入（Token 使用只记录部分 usage，wall clock 无强制结算）。
6. **Bash 一次调用只计 1 个 `toolCalls`**，不代表其内部发出的 HTTP 请求数；Bash 不按
   allow 域名自动过滤。
7. **没有完整 WebUI/后台 daemon。** CLI chat 是行式 REPL；最小 TUI 仅服务/活动摘要。
   `OperatorService`、`ChatSessionService`、`ChatTurnEvent` 已为未来 Web/HTTP/WS 层保留边界。
8. **并发/崩溃恢复有限。** Session 有 turn lease；Engine 有 claim token/lease 与孤儿
   intent 清理；但没有跨进程统一 Task 锁、daemon 自动恢复或心跳续租完整矩阵。
9. **Finding 无独立 AI verifier。** Operator 或用户通过 `finding_verify/reject` 显式决定；
   Operator 的验证者标记是 `operator-agent`。

## 10. CLI 和配置

直接运行（未全局安装）：

```bash
node apps/cli/dist/src/index.js <command>
```

- `chat`：默认自治+自批准对话；
- `doctor`、`engagement`、`task`、`policy`、`budget`、`approvals`、`finding`、`report`：
  保留的确定性 CLI；
- `tui`：最小 legacy shell。

常见环境：

```bash
export SCREWLLUM_HOME=/tmp/screwllum-chat-lab
export SCREWLLUM_MODEL='local-gateway/auto/deepseek-v4.1-flash'
```

本地 build 后运行 chat：

```bash
pnpm build
node apps/cli/dist/src/index.js chat
node apps/cli/dist/src/index.js chat --continue
node apps/cli/dist/src/index.js chat --supervised
```

## 11. 开发指南

### 11.1 构建和测试

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

- `pnpm build` = 根目录 `tsc -b`；
- `pnpm test` 会先 build，再运行 `apps/cli/dist/test/*.test.js` 和
  `packages/*/dist/test/*.test.js`；
- 当前基线：**78 个测试，全部通过**；不依赖 Docker；
- 真实 Pi 测试使用 `packages/plugin-pi/test/support/mock-openai.ts` / 宿主
  `packages/host/test/support/scripted-openai.ts` 的本地 mock SSE，不访问外网；
- 测试中的 fake：`FakePiPlugin`（`screwPi`）、`FakeChatRuntimePlugin`（`screwPiChat`）、
  `FakeExecutorPlugin`（`screwExecutor`）。

### 11.2 新增 migration

在 `packages/host/src/store.ts` 的 migrations 数组末尾追加新版本（当前最新 v9），不要改已有
版本的 SQL。先写迁移测试，再改仓储/服务。

### 11.3 新增 Host 服务/工具

1. 纯类型/不变量放 `packages/core/src/`；
2. Host 服务继承 Cordis `Service`，在 `packages/host/src/contracts.ts` 补 `Context` 类型；
3. 在 `packages/host/src/index.ts` 导出；
4. 在 `apps/cli/src/runtime.ts` 的 `createCliHost` 里按依赖顺序挂载；
5. 新 Operator 工具必须同时改 `operator-tools.ts`（schema）和 `operator.ts`（handler，
   校验 Session/Task 绑定），并加 FakeChatRuntime 测试；
   当前 Operator 工具为 19 个：包括 `task_list`、`artifact_list`、只读 `file_read` 与
   受限只读 `web_fetch`；`task_create` 支持 `kind` 和 `artifactIds`。
6. 不要让 Operator 直接获得审批决定、SQL、bash 或任意路径输出工具。
7. 附件只能通过 `ArtifactService.attach` 明确导入；Worker 只收到挂到该 Task 的附件副本，
   不要把任意宿主目录或整个命令行路径传给 Worker。

### 11.4 修改 Pi 行为

- Pi SDK 只能从 `packages/plugin-pi` 导入；
- 新 RPC 消息必须在 `rpc.ts` 同时加类型和 `parseParentToWorker` /
  `parseWorkerToParent` 校验，并更新 worker 的处理分支；
- chat 模式必须保持 `noTools: 'builtin'`，只注册 `request.tools` 对应的 custom tools；
- Planner/wrap-up 不启用 builtin；Worker 的 builtin 必须经过 gateway hook 和 Host
  ToolGateway；
- 修改 `ChatTurnEvent` / RPC 协议要同时更新 CLI 渲染、Operator loop 测试和真实 Pi 测试。

### 11.5 调试建议

- 查 Session/Task/工具：`screwOperator.getSession`、`screwChatSessions.listMessages`/
  `listToolCalls`，或 SQLite `chat_*` 表；
- 查 `loop.finished.status/reason`、`EngineRunTaskResult.reason`、`activity` 和 approvals；
- 复现聊天问题优先用 `FakeChatRuntimePlugin` + `FakePiPlugin`（不耗模型/不触网），
  最后再用真实 Pi + mock OpenAI 或授权 lab smoke；
- smoke 不要提交 `/tmp` 运行数据、模型 key、Flag；结束/取消后确认没有遗留 child 进程。

## 12. 重要专题文档

- [operator-chat.md](plans/operator-chat.md) / [operator-chat-implementation.md](plans/operator-chat-implementation.md)：
  外层 Operator、PiChatRuntime、Session 架构与实施记录
- [autonomous-operator.md](plans/autonomous-operator.md)：自治循环、自批准、默认化与 smoke 记录
- [parallel-workers.md](plans/parallel-workers.md)：并行 Worker 调度
- [wrap-up-and-budget-continuation.md](plans/wrap-up-and-budget-continuation.md)：预算/wrap-up
- [pi-native-tools-gateway.md](plans/pi-native-tools-gateway.md)：Pi 原生工具 gateway
- [design.md](design.md)：早期（v0.1）设计草案，保留为背景，不应当作当前实现说明
- [README.md](../README.md)：用户使用说明、构建/测试命令、已知限制
