# Web MVP 开发计划

> 状态：待执行（尚未开始编码）
>
> 日期：2026-12-26
>
> 对应架构：[web-mvp-architecture.md](web-mvp-architecture.md)
>
> 契约：[Web API v0.3.0-mvp.1](frontend/api/README.md) · [后端开发指导](frontend/api/backend-guide.md)
>
> 范围：30 个接口、22 种 MUST 事件、8 种 RESERVED 事件定义

本计划把 [目标架构](web-mvp-architecture.md) 拆成可独立交付、可测试、可提交的批次。批次划分与冻结契约采用相同的 A–D 业务顺序，但先增加 M0/M1 工程基础，最后增加 M5 真实联调与收尾。

## 0. 完成定义

只有同时满足以下条件，才算 MVP 后端完成：

1. 冻结的 30 个 HTTP 操作全部可调用，字段、边界、错误码、状态码、响应头符合 `openapi.yaml`；
2. 22 种 MUST 事件在对应触发条件下真实发布，8 种 RESERVED 只保留定义；
3. 会话、Turn、附件、Task、TaskRun、节点记录、审批、幂等和事件都能跨进程重启保留；
4. 核心验收入口用真实服务走通：空库启动 → 会话与流式回复 → 附件 → 授权 → 多任务 → 开始/执行/节点 → 人工审批 → 暂停/恢复/结束 → 刷新/断线恢复；
5. 现有 `pnpm test`（当前 78 项）全部保持通过，新增单元、HTTP、SSE、恢复和真实浏览器联调用例通过；
6. 没有未冻结接口被静默实现为 mock；Web profile 不暴露 `localPaths`，未接入的前端入口已按 [coverage.md](frontend/api/coverage.md) 隔离；
7. 文档同步：完成后更新 `docs/architecture.md`、README、Web API 联调记录，并保留本计划作为设计轨迹。

## 1. 里程碑总览

| 里程碑 | 内容 | 覆盖接口 | 出口 |
| --- | --- | --- | --- |
| **M0 契约基线** | 冻结前端文档/契约/前端工程基线；建立契约测试工具和 OpenAPI 校验样例 | — | 契约可被 CI 检查；后续提交可追溯到 MVP 版本 |
| **M1 基础设施 + A 启动** | 共享 Host 装配、server、web-api、事件日志、SSE、幂等、只读设置/通知、Dashboard、Session 列表 | DSH-01、SET-01、NTF-01、SES-01、SSE-01 | 空库启动、游标一致、SSE 可补发/重置、前端真实模式能拉到首屏 |
| **M2 B 会话与建任务** | 多任务附件、Session 详情、上传/预览、业务授权登记、任务创建/核对/详情/列表 | SES-02、03、10～12；ENG-02；TSK-01～05 | 空会话 → 上传 → 登记授权 → 同会话创建两个任务；复用附件；幂等核对通过 |
| **M3 C 对话** | 持久化 Web Turn、消息提交、后台 single 回复、流式事件、停止、重试 | SES-05～09 | 关闭 HTTP/浏览器连接仍继续生成；可停止当前 turn；可重试；重连恢复无重字 |
| **M4 D 后台执行与审批** | TaskRun/TaskDriver、Engine 节点投影、开始/暂停/恢复/结束、Execution、人工审批 | TSK-06～09；EXE-01、02；APR-01～03 | 开始后后台执行；节点可回看；暂停中审批通过也不恢复；重启可恢复 active Task；审批只生效一次 |
| **M5 真实联调与收尾** | 前端真实模式接入、真实 Pi + 浏览器 E2E、并发/崩溃/保留期测试、文档收尾 | 全部 | 第 0 节完成定义全部满足 |

### 依赖关系

```text
M0 契约基线
  └─ M1 基础设施 + A
       └─ M2 B（会话/附件/任务创建）
            ├─ M3 C（Turn/对话）
            │    └─ M4 D（后台执行/审批）
            └────────── M4 D 也需要 M2 的 Task/附件/预算
M1–M4 ── M5 真实联调
```

每个里程碑必须自带事件、迁移、测试和文档，不把事件或验证推迟到 M5。

---

## 2. 工作包

### M0　契约基线与工程准备

**目标**：把“前端设计/契约/后端实现”三者放在可核对的版本基线上。

| 任务 | 产出 |
| --- | --- |
| 0.1 冻结文件入库 | 由工作区所有者提交 `docs/plans/frontend/`、`screwllum-ui/` 与更新后的 `docs/prototypes/task.html`；记录 `openapi.yaml` 和前端 commit/hash。不要把这些文件混进后端实现 commit |
| 0.2 服务端契约辅助 | 在 `packages/web-api` 或 `packages/contract` 建立冻结 OpenAPI 的读取/校验测试；引入 JSON Schema 2020-12 校验与问题结构测试 |
| 0.3 内存/文件测试 fixture | 固定测试时钟、临时目录、HTTP 测试 server、SSE 读取器、OpenAPI 成功/问题响应断言器 |
| 0.4 架构决策落地 | 新建架构文档中的新包占位；根 `tsconfig`/pnpm workspace 接好；固定 Cordis 插件约定（新服务均导出 `Plugin.Object`、`Service`、`inject`、Config Schema、fiber 生命周期释放）；不改变现有 CLI 构建脚本语义 |
| 0.5 开发约束 | 记录单操作员、无认证、loopback、UTC、24h/7d、Web 无 `localPaths` 等公共约定 |

**出口**：`pnpm build`、现有测试全绿；契约测试能加载冻结 OpenAPI 并检查至少一个样例。

**注意**：前端使用旧全量模拟类型直到真实联调；后端不能修改前端生成类型来“让测试通过”。

---

### M1　基础设施 + 批次 A（启动 5 个接口）

**目标**：建立常驻服务骨架和事件/事务/幂等底座，让空库真实服务可被浏览器最小启动。

#### M1.1 共享装配与 Server

- 新建 `packages/composition`：抽出共享 `createScrewllumRuntime(options)`，它只保存共享插件清单、CLI/Web 插件集和装配顺序；`profile: 'cli' | 'web'` 只决定装载哪些插件/配置；保留 `apps/cli/src/runtime.ts` 的 `createCliHost` 兼容包装；
- 新建 `packages/web-api`：导出 `WebApiPlugin`（`Plugin.Object<WebApiConfig>`，Fastify 5）；路由/校验/Problem/requestId/静态资源/multipart/SSE writer 都由插件提供，通过 `inject` 获取 Host 服务，关闭时由 `ctx.effect` 关闭 Fastify 与所有 SSE 连接；
- 新建 `apps/server`：
  - 只做配置解析（data home/paths/port/host）与根 `Context` 启动；通过 `createScrewllumRuntime(profile:'web')` 加载插件；不直接 `new Fastify()`、不直接访问 SQLite/服务内部状态；
  - 默认 `127.0.0.1`；
  - 启动/优雅关闭：收到信号后停止接收请求并 `await ctx.fiber.dispose()`；
  - 加载 `screwllum-ui/dist`（不存在时仍可启动 API，并给出明确静态目录错误）；
- 根脚本：`build` 继续 `tsc -b`（把新包加入 references）；新增 server 测试脚本；不改现有 `pnpm test` 选取规则，除非明确加入新包测试目录。
- 插件生命周期门禁：测试至少卸载每个新插件后确认无活跃 timer、SSE、监听端口或未释放的 Pi 子进程；缺少 WebApi 必需注入时启动应明确失败，不能等请求时才报 `cannot get property`。

#### M1.2 事件、幂等、游标基础设施

**迁移 v10 `web_events_idempotency`**：

```text
workspace_meta(key, value)
events(seq PK, event_id UNIQUE, type, occurred_at, session_id, task_id, turn_id, node_id, payload_json)
idempotency_records(scope, request_hash, status_code, response_json, created_at, expires_at)
chat_sessions: + version, pinned
```

- `screwEvents`：
  - 导出 `EventsPlugin`（Service 注册名 `screwEvents`，`inject: ['screwStore']`）；核心业务插件通过可选事件 sink 调用，Web profile 强制挂载；
  - `append(type, associations, payload)` 必须在调用方事务中执行；
  - 分配全局 seq、eventId（epoch+seq）、UTC occurredAt；
  - `headCursor()`、`readAfter(cursor)`、`subscribe()`、`prune(retention)`；
  - cursor 解析/校验：epoch、位次范围、pruned 边界、无效/过期返回 reset 原因；
  - post-commit wake 与 DB 轮询双保险；
- `screwIdempotency`：
  - 导出 `IdempotencyPlugin`（Service 注册名 `screwIdempotency`，`inject: ['screwStore']`）；
  - canonical request hash（JSON 标准化；multipart 排除 boundary）；
  - lookup/replay/冲突检测；
  - 24h cleanup；
- SSE：
  - 严格实现 `GET /api/events?after=...` + `Last-Event-ID` 优先；
  - `id`/`event`/`data` 对齐 EventEnvelope；15s heartbeat；关闭清理；`stream.reset` 不落业务表；
  - 无游标从当前 head 开始；连接后快照/补发切换无空窗；
- 公共响应：
  - 所有成功业务 JSON 带 `X-Request-Id`、`X-Event-Cursor`、`X-Synced-At`；
  - Problem 与错误码映射；严格 unknown field 拒绝；
  - 分页 helper：limit 默认 20、上限 100、稳定 cursor；
  - UTC `Z` 时间 helper。

#### M1.3 读模型与批次 A 接口

- `SET-01`：`SettingsReadService` 从当前 Pi 模型配置/环境/default 常量构造只读 `Settings`；不返回密钥；`version/defaultsVersion` 持久在 `workspace_meta`；
- `NTF-01`：从 approvals 的只读投影生成通知；MVP 空库返回空列表、0 未读计数；不写通知/已读事件；
- `DSH-01`：`WorkspaceQuery` 在快照事务内聚合 tasks/evidence/findings/documents/pendingApprovals/todos/recentTasks/recentSessions；未接入模块零值；响应头 cursor 与读事务一致；
- `SES-01`：只读列表，支持 `state=open|archived|all`、`query`、cursor/limit、排序（pinned 优先、lastActivityAt 倒序、ID 稳定）；列表返回完整 `Session`，包含 4 个策略字段、envelope、budget/taskIds；标题空回退 `新会话`；分页 cursor 绑定筛选/排序；
- `SSE-01`：接通所有已注册 MUST 事件的 envelope 校验；本批仅有事件基础设施，不伪造业务事件。

**M1 验收**：

- 空库 `GET /dashboard` 200，有非空合法 cursor、`asOf` 为 UTC；`SET-01` 结构完整；`NTF-01` 空页；`SES-01` 空页；
- 插入事件后，快照前/建连之间的写入可补发，重复帧去重，过期游标收到 `stream.reset`；
- 所有业务响应 headers 正确，未知 JSON 字段被拒绝，错误是 Problem；
- 静态托管能打开前端最小真实模式或 curl 验证 index/assets；CLI 原测试全绿。

---

### M2　批次 B：会话、附件、授权、任务创建（11 个接口）

**目标**：从空库完整建立会话、附件、业务授权和两个任务草稿，所有数据与快照可核对。

实现方式：M2 的所有新业务能力都做成 Cordis 插件（`Session/Artifacts` 扩展现有插件；新增 `TaskCommandsPlugin`、`SettingsPlugin`、`NotificationsPlugin`、`WorkspacePlugin`）；`WebApiPlugin` 的路由只转发到注入的服务。

#### M2.1 迁移 v11 `web_sessions_artifacts_tasks`

```text
artifacts: + media_type, version
artifact_tasks(artifact_id, task_id, created_at)  -- 回填旧 artifacts.task_id
tasks: + objective, client_request_id, source_message_id,
         engagement_snapshot_json, config_json, ended_at, end_reason,
         execution_version, budget_version
chat_messages: + message_uid, session_sequence, task_id, state, last_index,
                   reply_to_uid, version, citations_json, attachment_ids_json, links_json
task_creation_requests(client_request_id PK, request_hash, status, task_id,
                       response_json, created_at, updated_at, expires_at)
engagements: + business fields, enabled, version, valid_from/date, valid_to/date,
             policy, owner, scope_text, exclusions_json, target_text, note
```

**数据迁移要点**：

- 旧 artifact 单 `task_id` 回填关联表；保留 legacy 列但让所有新逻辑以关联表为准；
- 旧 tasks 回填兼容业务授权/配置快照，legacy 无会话绑定的任务不进入 Web TSK-01；
- 旧 chat_messages 的 `message_uid` 回填为 `msg_<id>`，`session_sequence` 按 `(created_at,id)` 分会话回填，老消息 `state=complete`、`version=1`；保留原 `id/seq` 供 CLI 兼容；
- 旧 engagement 补 owner/scope 等默认显示字段，不改变原技术范围语义；保留已有策略列。

#### M2.2 Session 与附件能力

- `SessionService` 扩展：
  - `createWebSession({title?, maxLoopIterations?, budgetEnvelope?})` 固定显式 `human+single`，拒绝不支持策略；
  - `SessionPresenter` 输出完整 Session；`listSessions` cursor/limit/query；
  - `SES-02`（POST `{}` → 201）、`SES-03`（详情含 tasks/activeTurn/attachmentCount）、版本写入 `session.updated`；
- `ArtifactService` 改造：
  - 多任务 `artifact_tasks`；`attachToTask` 可重复挂到同会话多个 Task；解绑/查询 taskIds；
  - 上传新方法：由 web-api 写临时文件后导入，计算/校验 SHA-256、大小、MIME，原子落盘，插入 artifact(version=1)；
  - 预览：文本读取并截断、unsupported/missing；不返回本地路径；
  - `SES-10` 列出附件（cursor/limit、完整 FileMeta/taskIds/version）；`SES-11` 单文件 multipart；`SES-12` 预览；
  - `attachment.updated` 在创建引用/版本变化时发布完整 Attachment；
  - 继续兼容 CLI 的 `attach(path)`/localPaths，但 Web profile 禁用 Web DTO 的 localPaths。
- v11 准备的 `chat_messages.attachment_ids_json` 可用于 `TSK-03.sourceMessageId` 的来源核对与附件校验；M3 的 SES-06 才正式写入和暴露消息附件关联。

#### M2.3 业务授权

- 实现 `AuthorizationCompiler`：业务字段 → 技术 allow/risk/时间窗策略（详细规则见架构 §7.3）；
- `ENG-02`：校验 name/owner/scope/exclusions/validFrom/validTo/policy/target/note，截止日不得早于起始日；日期按 Asia/Shanghai 含首尾；创建 version=1、status/usable/reason 派生；返回完整 Engagement（tasks 为空）；
- `TSK-02` 读取 engagements 按可用性返回 `EngagementOption`，状态计算与 `ENG-02` 共用同一个 `EngagementStateResolver`；
- 现有 Operator `engagement_create` 继续兼容 CLI，并补写兼容业务字段；Web profile 不通过该工具自动登记业务授权。

#### M2.4 任务创建快照与请求核对

- `SettingsSnapshot` 与 `TSK-02`：返回 `engagements`、只读 `models`、`defaults`、`bounds`、`kinds`；
- `TaskCommandService.createFromWeb(input)`：
  - 幂等请求表状态处理（processing → created/not_created，7 天过期清理）；
  - 校验/创建 session、校验 sourceMessage/attachments/engagementVersion/defaultsVersion；
  - 只接受 `overrides.budget`；拒绝 models/parameters/空覆盖；预算边界与会话 envelope 校验；
  - 创建 Task/Goal/会话绑定/附件关联/双预算账本（`budget_accounts` + `chat_task_budgets`）；
  - 保存 `engagement_snapshot_json`、`config_json`（models/parameters/modelSnapshots/source/defaultsVersion/budget/unavailableModelIds）；Task revision/version 从 1；
  - 发布 `session.updated`、`session.task_bound`、`attachment.updated`、`task.updated`，payload 为完整 DTO；
  - 返回 TaskDetail 用 presenter 生成；
- `TSK-01`：任务分页/筛选（sessionId/status/kind/pendingApproval/query/sort）、全局 counts、pendingApprovalIds、Task DTO（progress/phase/waitReason/actions 没有执行表时用稳定派生）；
- `TSK-04`：按 clientRequestId 查处理状态；`TSK-05`：TaskDetail + engagement snapshot + config + sessionPolicy；
- 旧 CLI 绑定路径补发 `session.updated`/`task.updated` 事件只影响 Web 有记录的任务；CLI 原有测试保持。

**M2 验收**：

- 空库：POST session `{}` → human/single/8/45/240/2；请求 self-approve/autonomous → 422 POLICY_UNSUPPORTED；
- 上传 1 个文件，同会话创建 Task A/B 都引用同一 attachment，`taskIds` 两个且跨会话引用失败；
- 登记 ENG，TSK-02 返回可用；TSK-03 连续同 clientRequestId 只产生 1 个任务，diff 内容 409；TSK-04 找回原 TaskDetail；
- 丢弃首次 201 响应后 TSK-04 + 重发只一项；预算初始 3/15/70 且两任务独立；事件顺序和快照版本一致。

---

### M3　批次 C：持久化 Web Turn 与对话（5 个接口）

**目标**：真实运行 single 对话，流式事件可靠、可停、可重试、可恢复；一次用户问题只出现一条用户消息。

实现方式：新增 `TurnsPlugin` 注册 `screwTurns`，注入 Store/ChatSessions/Artifacts/Events/Idempotency/Pi chat runtime；执行器与重新入队由插件 fiber 管理，不能在 `WebApiPlugin` 常驻 handler Promise 中执行。

#### M3.1 迁移 v12 `web_turns_messages`

```text
chat_sessions: (active_turn_id/turn_lease 继续复用/扩展)
chat_turns(turn_id PK, session_id, task_id, user_message_id, assistant_message_id,
           attempt, status, reason, retryable, version, created_at, started_at, finished_at)
```

- 旧消息字段已在 v11 回填；v12 增加 chat_turns 及 turn 恢复所需索引；
- 新代码使用 newId('msg') 或 `msg-<...>` 写 message_uid；保留原 `id`/`seq` 兼容旧 CLI 读取，两套字段不得漂移。

#### M3.2 单轮执行内核抽取

- 抽取当前 `OperatorService.send()` 中的：
  - turn/lease 生命周期 → `TurnService`；
  - 消息写入/查询 → `ChatSessionService` 扩展；
  - Pi single-turn 调用 → 保留 `OperatorService` 内部 `executeSingleTurn`（可传 turnId/context）。
- 现有 `OperatorService.send()` 变成兼容 facade：CLI 仍返回 AsyncGenerator<ChatTurnEvent>，但底层使用同样的持久化/状态机；
- 单轮上下文包含：
  ```ts
  { turnId, guest? taskId: string|null, attachmentIds, replyTo?, signal, onDelta, onTool }
  ```
- Web profile 单轮只支持 `loopMode=single`；对历史 autonomous/self-approve 会话的写入策略明确拒绝/限制；
- 任务定向消息在上下文中传 targetTaskId；工具调用校验 target 范围，不以 activeTaskId 推断。

#### M3.3 `screwTurns`、事件与 HTTP

- `SES-06`：
  - 事务校验 session open、活动 Turn 不存在、taskId 属于会话或 null、replyTo 同会话同目标、attachments 属于会话；
  - 插入 user/assistant 消息占位和 `chat_turns(queued)`；设置 session.active_turn_id；结果幂等保存；返回 202 Turn；
  - 写事件 `turn.started`/`user.message`；commit 后入队；
- `TurnExecutor` 后台执行器：
  - 领取排队 turn 并验证 session lease；同一会话最多一个活动 turn；
  - 调用 single-turn 内核；把 `assistant.delta` 规范化成 messageId+index，并按批写 DB/events（建议 30–50ms 或首块尽快 flush，尾部保证顺序）；
  - `assistant.message` 完整消息替换；`turn.finished` 终态；工具事件映射为 `tool.started`/`tool.finished` 的 stepId/label/summary/success（不泄露原始参数/结果）；
  - 生成完成后更新消息/version/session；释放 active；写 `session.updated`（如果 session 字段/activeTurn 变化需要）、`session.focus_changed`（如关注变化）；
- `SES-05`：scope=all/session/task + cursor 向前分页；返回消息按 sequence 升序；含 lastIndex/state/引用等；cursor 绑定筛选；
- `SES-07`：查 turn；`SES-08`：停止指定 turn（校验当前活动/迟到保护）；`SES-09`：重试生成新 outer Turn/新 assistant message/attempt+1，不重复写 user；
- 启动恢复：
  - queued 继续；running lease 过期标 `interrupted`，保留部分文本，`retryable=true`，补 `turn.finished`；清 session.active_turn_id；
- 事件：`turn.started`、`user.message`、`assistant.delta`、`assistant.message`、`tool.started`、`tool.finished`、`turn.finished`；`loop.finished` 当前只保留用于未来 outer autonomous 结果（MVP single 条件不触发）。

**M3 验收**：

- 发送后 202 Turn + SSE 增量；关闭 HTTP/浏览器不取消生成；重新 GET turn/messages 见完整/部分正文；
- 同会话第二次发送返回 409 TURN_BUSY + activeTurnId；停止仅停止当前；旧 stop 不影响新 turn；
- 重试产生新 turnId、attempt=1/2 语义正确，原用户消息只有一条；任务定向不会改发到 activeTaskId 指向的其它任务；
- 重启服务后运行中 turn 变 interrupted 且可 retry；SSE 重连补发后文本无重字。

---

### M4　批次 D：持久后台执行、节点过程与审批（9 个接口）

**目标**：后端真正拥有任务运行；浏览器关闭不影响；前后端通过 Execution/Approval 看到同一份事实。

实现方式：新增 `ExecutionPlugin`、`TaskRunsPlugin` 及审批扩展；`TaskRunsPlugin` 拥有 TaskDriver 调度循环/恢复/取消控制器，`WebApiPlugin` 不持有后台任务 Promise 或定时器。

#### M4.1 迁移 v13 `web_task_runs_execution_approvals`

```text
task_runs
task_nodes
task_node_records
approvals: + version, node_id, title, scope, preview, engagement_version, decision_source
tasks: + execution_version, budget_version 已存在则复用
workspace_meta: run epoch / cleanup metadata 如有需要
```

- 索引：`task_runs(task_id, created_at)`、unique 约束保每任务一个有效 run；`task_nodes(task_id,node_id PK)`；`task_node_records(task_id,node_id,round,sequence)`；`approvals(task_id,status)`。
- 旧 approvals 回填 version=1、node_id 按 intent/worker 可推导或 null。

#### M4.2 共享 TaskControlService 与 TaskDriver

- 从 `OperatorService` 抽取 `TaskControlService`：
  - create/start/resume/close/budget/intent/finding/report/artifact/engagement 操作；
  - Web API、Operator 工具、M4 TaskDriver 共用；
- Web profile：
  - `task_create` 等写入走新 `TaskCommandService`（事件/快照/预算）；
  - `task_run` 不在 Web chat 内同步执行，改为交给 TaskRunSupervisor；
  - `localPaths` 关闭，`engagement_create` 不允许绕过业务登记；
- 实现 `TaskRunSupervisor` / `TaskDriver`：
  - `start`: 事务 draft→active、version++、插入 queued run、事件；commit 后 wake；
  - 后台领取 run，设置 lease/尝试号，启动 task-scoped headless Pi 驱动器；失败/异常转 run failed 并走 Task closing→failed（或按安全恢复）；
  - Driver 只操作目标任务；内部 Pi session 存 `task-runs/<taskId>/`；不写 chat_messages、不占用 activeTurnId、不改 activeTaskId；
  - Driver 调用 TaskControlService.taskRun（Engine），支持 multi-round、budget top-up 在 envelope 内、finding 验证、task close；输出全部进入 Pi Node/活动，不进入用户消息；
  - Pi 运行/Planner/Worker 现有模型解析改为从 task config snapshot 传入 `AgentRunRequest.model`（MVP snapshot 继承默认模型）；
- 控制：
  - `pause`: active→paused（version++），写控制意图、abort run；安全等待/回收 in-flight，不持 DB 事务；不自动继续；审批存在不阻止 pause；
  - `resume`: paused→active，重校验授权有效期/预算/审批；创建新 run attempt；从任务状态/checkpoint 重建；
  - `end`: active/paused→closing（202），写 endReason/version；abort；收尾后 closing→cancelled；若 drive 已完成 completed/failed 则不再改；
  - duplicates/invalid → 409 STATE_CHANGED；If-Match→412 currentVersion；
  - 状态机唯一入口在 TaskControlService，Engine 内部不直接锁定终态给 Web task；CLI 旧路径仍兼容。

#### M4.3 Execution 投影与 Engine 埋点

- `screwExecution` 投影器：
  - nodes: `pi`, `planner`, `worker-1..maxWorkers`；稳定 nodeId + round；assignment/modelId/status/waitReason/approvalId/version/updatedAt；
  - edges: pi→planner、planner→worker、worker→planner（按当前拓扑）；
  - budget: 从 `budget_accounts` + `chat_task_budgets` + task config + live workers 计算完整 `BudgetUsage`，`limits.turns/calls` 对齐 allocated；`activeWorkers` 从运行节点计数；
  - `Execution.version` 用 task.execution_version；`EXE-01` 同时返回 intents/facts/evidence/findings/activity 计数；
  - `EXE-02` cursor 分页查 `task_node_records`，按 task/node 隔离；
- Engine 埋点（事务边界/回调，不改变调度算法）：
  - Planner round/Intent 创建 → Planner node running/completed + assignment/feedback messages + `intent.updated`；Fact 创建 → `fact.created`；
  - Worker claim/开始/工具等待/结束 → Worker node assignment/status/waitReason/approvalId + `execution.message`；审批 request → approval.requested；
  - Worker finding/result → public summary/links；不把原始 Pi 内容/参数写入；
  - budget reserve/settle/release/topup → `budget.updated`（version++）；
  - 任务投影更新（status/waitReason/progress/pendingApprovals 变化） → Task version++ + `task.updated`；
  - Activity created → `activity.created`；
  - 节点记录 eventId 与事件相同；节点历史在事件清理后仍保留；
- 在 Pi runtime 任务配置中传递模型（`pi/planner/worker` resolved model snapshot）；MVP 继承默认，不需要设置写接口；
- 事件 `execution.node_updated`、`execution.message`、`intent.updated`、`fact.created`、`budget.updated`、`activity.created`、`task.updated`、`approval.requested/decided`。

#### M4.4 审批扩展与 API

- `ApprovalService` 扩展：
  - version（queue/request/decide/expire）；`node_id`、engagement_version、可展示 title/scope/preview、result/decision_source；
  - 事务内过期判定；过期/撤回/决定只从 pending 转换一次；
  - `APR-01` 筛选列表（session/task/node/engagement/status/from/to/cursor）；`APR-02` 详情+serverTime；`APR-03` 决定 + 幂等 + If-Match/APPROVAL_CLOSED + event；
  - 后台 expiry sweeper；`awaitDecision` 可保留轮询兼容但用事件/超时唤醒，不能在工作线程/事务内无限等；
  - 发布 `approval.requested`/`approval.decided` 并更新相关 Task pending 计数/节点 waitReason/activity；
  - `self-approve` 仍存在于 CLI/旧会话：立即决定并记录 actor/source，但仍按同一版本/事件语义；
  - 暂停时审批可批准/拒绝，但 Engine run 已停；resume 新 run 读取决定，不自动继续。
- M4 对应 HTTP：`TSK-06/07/08/09`、`EXE-01/02`、`APR-01/02/03`。

**M4 验收**：

- 点击 start 返回 200 active；关闭 HTTP 后后台 run 继续；同任务重复 start 409；两个标签页并发 start 仅一 run；
- Planner/Worker 事件实时到达；节点历史与 SSE 同 eventId 去重；两个任务同名 Worker 不串；
- Worker 等审批时 Task active + pendingApprovals 1；审批批准/拒绝只生效一次；过期后 409 APPROVAL_CLOSED；暂停期间批准不会执行/恢复；
- `pause` 后 `actions` 为 resume/end，in-flight 安全收尾、预算/节点保留；`resume` 后新 run 继续；`end` 202 → closing → cancelled；
- 正常完成的 run 经 closing→completed；异常→failed（附原因）；
- 服务强制重启后 active Task 按恢复策略续跑或显式失败，paused 不自动恢复，closing 完成取消收尾。

---

### M5　真实联调与收尾

**目标**：用真实后端 + 真实浏览器完成冻结验收，而不是只通过单测/模拟测试。

#### M5.1 前端配合（外部依赖，需前端负责人执行）

按 [coverage.md](frontend/api/coverage.md) 关闭或隐藏暂缓入口，并适配首版类型：

- Dashboard 不调 `/dashboard/trend`、`/dashboard/todos`；
- Settings 只读 readonly，不调写接口/设置 impact/defaults/preferences；
- 通知不调 `/notifications/read`；仅展示 `NTF-01` 返回；
- Sessions 隐藏置顶/改名/归档（PATCH）、附件引用编辑（SES-13）；
- Task 隐藏“调整配置”（TSK-10）；
- 任务数据窗口隐藏 intents/facts/activity 独立请求（EXE-03/04/05/06/07/08）；
- 节点/工作台关联卡片不追未实现路由（证据/发现/报告/知识/授权管理）；
- `VITE_MOCK=false` 下生产构建或 `VITE_API_BASE` 指向 server；使用新的首版类型而不是旧全量 mock 类型；
- 保持旧模拟模式可独立运行，作为 UI 回归。

#### M5.2 后端集成与验收

- 新建 `tests/e2e`（或 `apps/server/test` 集成）真实启动 server + SQLite + fake Pi，走完完整 API 流程；真实 Pi 至少一个 start→Worker→审批→完成 smoke；
- 浏览器真实模式 Playwright：真实后端空库→…→刷新/重连/重启；前端旧 E2E 仍需在 mock 模式通过；
- 上传 20MiB 边界、文本/二进制预览、缺失文件、路径穿越；
- 并发测试：并发同 clientRequestId、并发审批决定、并发 start、双标签页 SSE、停止/重试竞争、旧 lease 迟到写入；
- 恢复测试：kill -9/重启 server 后 turns interrupted/retryable、active Task 恢复或显式失败、paused 保持不变、queued 继续；
- 保留期测试：幂等/事件 24h 清理、task request 7d、游标 reset、节点历史不丢失；
- 日志审计：无密钥/本地路径泄露，requestId/eventId 可追踪；
- 文档收尾：更新 `docs/architecture.md`（as-built）、README、新测试统计、MVP 验收记录；保留本架构/计划并注明实施偏差。

**M5 最终验收流程**：

```text
空库启动
 → GET /dashboard + /settings + /notifications + /sessions + SSE
 → POST /sessions（human+single）
 → POST /messages（single 流式回复）
 → POST /attachments（上传）+ preview
 → POST /engagements（登记授权）
 → POST /tasks ×2（复用附件，预算独立）
 → POST /tasks/{id}/start
 → GET /tasks/{id}/execution + GET node events + SSE
 → Worker 等审批 → APR-01/02/03
 → pause → 审批通过不恢复 → resume → end
 → 刷新、SSE 断线重连、server 重启
 → 记录与快照一致，无重复、无泄漏、CLI 测试全绿
```

---

## 3. 接口交付矩阵

| 批次 | 接口编号 | 实现依赖 |
| --- | --- | --- |
| M1 | DSH-01、SET-01、NTF-01、SES-01、SSE-01 | Event/Outbox、Idempotency、HTTP 骨架、Settings/Dashboard/Notification 投影 |
| M2 | SES-02、SES-03、SES-10、SES-11、SES-12、ENG-02、TSK-01～05 | v11、Artifact join、AuthorizationCompiler、SettingsSnapshot、TaskCommandService |
| M3 | SES-05、SES-06、SES-07、SES-08、SES-09 | v12、TurnService、single Operator 内核抽取、TurnExecutor |
| M4 | TSK-06～09、EXE-01、EXE-02、APR-01～03 | v13、TaskRunSupervisor/TaskDriver、ExecutionProjector、Approval 扩展 |
| 暂缓 | 其余 57 个操作 | 不注册路由；前端隔离入口 |

---

## 4. 事件交付矩阵

### MUST（22 种）

| 事件 | 计划批次 | 触发点 |
| --- | --- | --- |
| `turn.started`、`user.message`、`assistant.delta`、`assistant.message`、`tool.started`、`tool.finished`、`turn.finished` | M3 | Turn 提交/执行/工具/终态 |
| `loop.finished` | M3（结构）/ M4 后仅循环结果时 | 仅存在外层循环结果（MVP single 通常不触发） |
| `session.updated`、`session.task_bound`、`session.focus_changed` | M1/M2/M3/M4 | 创建/绑定/关注变化/策略视图变化 |
| `attachment.updated` | M2 | 上传、创建/绑定任务、引用/版本变化 |
| `task.updated` | M2/M4 | Task 创建、状态/进度/审批数/等待原因/配置快照变化 |
| `execution.node_updated`、`execution.message`、`intent.updated`、`fact.created`、`budget.updated`、`activity.created` | M4 | Engine/TaskDriver 操作投影 |
| `approval.requested`、`approval.decided` | M4 | 审批请求/批准/拒绝/过期/撤回 |
| `stream.reset` | M1 | 游标未知/过期/缺口，关闭连接 |

### RESERVED（8 种，不发布）

```text
evidence.created
finding.updated
report.updated
notification.created
notification.read
engagement.updated
knowledge.updated
settings.updated
```

说明：`loop.finished` 是 MUST 但仅在产生循环结果时发送；MVP `single` 使用 `turn.finished`。`NTF-01` 只读投影不触发通知事件。

---

## 5. 迁移与提交计划

建议按以下顺序提交，每个 commit 必须自带通过测试：

| 提交阶段 | 内容 | 迁移 |
| --- | --- | --- |
| 基线 | 前端契约/UI 基线由工作区所有者提交；本架构/计划 commit | 无 |
| M0 | 契约校验脚手架、新包占位、共享配置 | 无 |
| M1 | Host composition、server/web-api、Event/Idempotency、A 批接口 | v10 |
| M2 | Session/Artifact/Task/Engagement 扩展与 B 批接口 | v11 |
| M3 | Message/Turn 持久化、single 执行内核、C 批接口 | v12 |
| M4 | TaskRun/Execution/Approval 扩展与 D 批接口 | v13 |
| M5 | 真实联调测试、恢复/保留期、文档收尾 | 无（只修 bug/补索引） |

迁移规则：

- 只追加 migration，不改 v1–v9；
- 每个迁移包含旧数据回填测试（v9 → 最新）；
- 不删除 legacy 字段直到 CLI/旧读取路径迁移完成；`artifacts.task_id` 和 `chat_messages.id/seq` 作为兼容列保留；
- 迁移失败回滚，启动不对外提供 API，记录明确错误。

---

## 6. 测试计划

### 6.1 单元/服务层（Vitest 或 node:test，跟随仓库现状）

- EventStore：事务提交后可见、回滚不可见、seq/epoch/cursor、prune/reset、快照 cursor 一致性；
- Idempotency：同键同内容重放、同键异内容 409、并发、24h/7d 清理；
- Session/Artifact/Engagement：策略默认/拒绝、版本、附件多任务复用/跨会话拒绝/上传限制/预览；
- TaskCommand：电源性创建快照、预算 `BudgetUsage` 精确值、并发同键、stale options、任务状态/动作；
- Turn：状态机、并发 TURN_BUSY、增量序号、stop/retry、重启恢复、message scope；
- TaskDriver/Run：唯一 run、pause/resume/end、审批不恢复 paused、Engine 节点投影、预算独立、恢复；
- Approval：版本/If-Match、过期、终态冲突、并发、事件；
- Settings/Dashboard/Notifications：空库和真实数据形状、UTC、过滤/分页。

### 6.2 HTTP 契约测试

- 逐一覆盖 30 个操作：成功 status、响应 schema、headers、错误码/Problem、unknown fields、边界；
- 对 22 个 MUST 事件：触发一次操作并断言事件类型/字段/关联 ID/版本/envelope；8 个 RESERVED 不要求触发；
- 真实 `GET /api/events` 连接验证 id/event/data 一致、keepalive、Last-Event-ID 优先、重复/缺口/过期游标；
- multipart 大小/字段/临时文件清理；上传相同内容/文件名行为；预览文本/二进制/缺失；
- 幂等重试、并发、跨 key 冲突；`If-Match` 412。
- 契约测试应读取实际冻结 `openapi.yaml`，而不是手写重复字段。

### 6.3 真实运行与浏览器联调（M5）

- 真实 `PiPlugin` 的至少一条 task 完成路径 + 一条审批暂停/恢复路径；其余用可控 fake runtime 驱动确定性时序；
- 真实浏览器（Playwright）走 M5 流程，覆盖刷新、断线、重连、第二标签页、关闭页面后台继续、server 重启；
- 强制中止（SIGKILL）测试与 `SIGTERM` 优雅关闭测试分开；
- 验证旧前端 mock 测试与后端现有 78 项测试仍通过；新增测试数记录在 README/验收记录。

---

## 7. 风险与处理

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| TaskDriver 引入新的自治执行路径，与现有 Operator 工具语义分叉 | 任务状态/事件不一致，重复调度 | 先做 `TaskControlService` 抽取与 task-scoped 测试；Web chat `task_run` 不走同步路径；start 唯一约束保底 |
| Engine 只有最终结果，没有公开事件 | 前端拓扑/节点历史无法真实实时 | M4 先建立 `task_node_records` 投影与 hook，再逐点埋 Engine；同一 eventId 历史/实时共用 |
| pause 时 Worker/Pi 子进程/数据库事务竞争 | 审批期间恢复错误、重复扣预算 | 状态先事务落库，signal 后置；租约/attempt；暂停不持事务等进程；审批通过仍不恢复 Task；写竞争用例 |
| 事件与快照之间不一致 | 前端漏帧/重帧/状态倒退 | 写入与事件同事务；读快照事务取 head cursor；按 eventId/version 合并；reset 重建；测试插入写入窗口 |
| 幂等/请求核对边界 | 重复创建任务/审批/消息 | 统一 wrapper；TSK clientRequestId 专用表；并发唯一约束；响应保存原始快照；24h/7d 清理测试 |
| 业务授权字段与现有技术 Engagement 不一致 | 范围校验失效或授权显示错误 | 明确 `AuthorizationCompiler` 映射；自由文本 scope/exclusions只作业务提示并在快照/提示词保存，不能冒充技术 deny；测试 read_only/confirm_write/有效期 |
| 既有 CLI 测试或默认自治行为被 Web 改动破坏 | 回归 | `packages/composition` profile 隔离；Operator facade；现有 78 项测试门禁；Web 只执行 single |
| 模型设置/只读快照与模型文件配置漂移 | TSK-02/03 快照不可用或暴露密钥 | M1 只读 SettingsSnapshot 单一来源；M2 task snapshot；不返回 apiKey；`defaultsVersion` 变化测试 |
| 通知/公开事件包含内部数据 | 安全泄漏（tool args、本地路径、密钥） | 事件只发 DTO 投影；工具事件白名单/摘要；日志脱敏；测试断言无敏感字段 |
| 客户端模拟功能未关 | 真实服务被请求未冻结接口或改配置 | M5 前端 gating 清单为联调前置；未实现路由 404 Problem；服务端不提供 demo headers/模拟接口 |
| SQLite 保留/增长 | 事件/幂等/上传临时文件过大 | 定时清理、索引、事务短小；WAL/busy_timeout；上传流式限制 20MiB；测试 prune/reset |

---

## 8. 首轮不纳入实现但需保留扩展点

- `loopMode=autonomous` 的完整 Web 外层 Turn（`runObjective` 需包成单一外层 turn，隐藏内部续写提示）；
- 完整模型/参数/Provider 写入与预检、任务模型覆盖；
- 手动 top-up、运行中 Task 配置修改；
- Session 改名/置顶/归档、附件引用集编辑、独立下载；
- 证据库、发现复核、报告版本/作业、知识库、通知持久化与已读；
- 多用户/认证/ACL/网络部署；
- 任意多进程 server 协调；当前架构限定单进程 SQLite 执行器。

这些扩展点已经在事件表、版本字段、通知只读服务、Task 配置快照和任务状态机中预留；不要在 MVP 里用假数据或静默接口占位。

---

## 9. 开工前检查清单

- [ ] 冻结的前端契约与 `screwllum-ui` 基线已提交/固定 hash（由工作区所有者完成）
- [ ] 确认采用本文架构（Fastify 适配器、packages/composition、SQLite 事件日志、TaskDriver headless supervisor）
- [ ] 确认 TaskDriver 的实施策略：M4 先抽取 TaskControlService，再接入 task-scoped Pi loop；如需要缩减，先书面调整验收，不降级成假进度
- [ ] 前端确认在真实模式关闭 [coverage.md](frontend/api/coverage.md) 中的暂缓入口
- [ ] 建立 M1 的 HTTP/SSE/契约测试骨架，再写第一个业务路由
- [ ] 每个 M 批次完成后：build/test 全绿、独立 commit、记录验收证据（requestId/eventId/cursor/版本）
