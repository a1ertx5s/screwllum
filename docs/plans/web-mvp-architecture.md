# Screwllum Web MVP 目标架构设计

> 状态：目标架构设计（尚未实现）
>
> 日期：2026-12-26
>
> 对应契约：[Web API v0.3.0-mvp.1](frontend/api/README.md)
>
> 当前实现基线：[architecture.md](../architecture.md)
>
> 后续实施计划：[web-mvp-implementation.md](web-mvp-implementation.md)

本文回答的是 **Web 版 Screwllum 应该长成什么结构**，不是逐接口实现说明。接口字段、请求约束、错误码和事件帧以冻结的 [openapi.yaml](frontend/api/openapi.yaml)、[参数表](frontend/api/parameters.md) 和 [事件分级](frontend/api/events.md) 为准。

## 1. 范围

### 1.1 MVP 目标

首版只交付 [README](frontend/api/README.md) 中冻结的 **30 个操作**：

- 4 个基础/启动入口：工作台、设置、通知、SSE；
- 11 个会话与附件入口；
- 9 个任务中心入口；
- 2 个执行过程入口；
- 1 个业务授权登记入口；
- 3 个审批入口。

核心闭环：

```text
WebUI 启动
  → 创建会话
  → 发送消息并接收流式回复
  → 上传附件
  → 登记/选择业务授权
  → 同一会话创建多个任务
  → 开始任务
  → 查看 Planner / Worker 执行过程
  → 人工处理审批
  → 暂停 / 恢复 / 结束任务
  → 刷新、断线、重连、进程重启后恢复
```

### 1.2 首版明确不做

- 不做账号、登录、权限、角色、多操作员；固定 `operator`，服务默认只绑定回环地址；
- 不让 Web API 接收 `localPaths`；
- 不开放模型/参数覆盖、运行中改配置、手动 top-up；
- 不开放会话改名、置顶、归档、策略编辑；
- 不开放完整授权管理、证据库、安全发现、知识库、报告中心、审批导出、通知已读；
- 不开放自主循环 Web Turn 的完整调度；新 Web 会话只允许 `human + single`；
- 不引入 Redis、消息队列、外部数据库或微服务。

### 1.3 两条硬约束

1. **当前 CLI 行为不破坏。** 现有 78 个测试和 `screwllum chat` 的自治/自批准、`localPaths`、CLI 命令继续可用。
2. **状态真值在 SQLite。** 页面缓存、SSE 连接、进程内 Map、Pi 进程都只能是执行器或视图，不能成为业务真值。

---

## 2. 当前基线

| 现有部分 | 能力 | Web MVP 下的问题 |
| --- | --- | --- |
| [store.ts](../../packages/host/src/store.ts) | SQLite v1–v9 migrations、事务 | 无事件日志、幂等记录、持久化 turn、任务运行、执行节点等表 |
| [chat-sessions.ts](../../packages/host/src/chat-sessions.ts) / [chat-repository.ts](../../packages/host/src/chat-repository.ts) | 多任务 Session、附件、预算、租约 | 会话无 version/pinned；消息无目标任务/状态/全局序号；turn 只在内存与消息字段中 |
| [artifacts.ts](../../packages/host/src/artifacts.ts) | 内容寻址、Session 附件、`localPaths`、Worker staging | 单任务 `task_id`，无多任务引用、上传入口、预览、版本 |
| [engagement.ts](../../packages/host/src/engagement.ts) | 技术范围、策略、时间窗、预算、Task/Intent/Fact/Goal | 与 Web 的“业务授权”字段不同；无业务快照、版本历史；Task 初始预算由 Engagement 决定 |
| [operator.ts](../../packages/host/src/operator.ts) | 17 个控制工具、`send()`、`runObjective()` | `runObjective()` 会在一轮用户请求内多次 `send()` 并把内部续写提示写入用户消息；移动端/Web 不能直接暴露 |
| [engine.ts](../../packages/host/src/engine.ts) | 有界 Planner/Worker 循环、预算、wrap-up、取消信号 | 最终只返回 `{taskId,status,reason,steps}`；没有持久化节点、轮次、只读消息和结构化进度事件 |
| [approvals.ts](../../packages/host/src/approvals.ts) | pending/approved/denied/expired/cancelled、TTL、自批准、审计、await | 无 version、`serverTime`、Web 结构化上下文、事务冲突响应和实时事件；等待使用轮询 |
| [findings.ts](../../packages/host/src/findings.ts) / [evidence.ts](../../packages/host/src/evidence.ts) | 证据、候选 Finding、人工验证 | 只作为读取/摘要来源保留，Web 不开放独立接口 |
| [reports.ts](../../packages/host/src/reports.ts) | 即时 Markdown/JSON 报告构造 | MVP 不开放报告中心；后台任务仍可能写报告文件，不能依赖该文件承载 API 状态 |
| [apps/cli/src/runtime.ts](../../apps/cli/src/runtime.ts) | 唯一 Host 装配入口、CLI | 没有常驻 Web 进程，也没有后台 runner |
| [query.ts](../../packages/host/src/query.ts) | 运行时探针、最近活动 | 不是 Web 的工作台聚合、设置、通知或任务读模型 |

结论：现有领域模型覆盖了 Web MVP 的大约一半业务概念，但**传输、持久化运行、事件、投影和授权语义**都必须增量建设，不能只在外面套一层 HTTP controller。

---

## 3. 架构原则与关键决定

### D1　Host 是唯一业务核心，HTTP 只是适配层

- 领域状态、状态转换、预算、授权、审批仍由 `packages/host` 的 Cordis Service 持有；
- `packages/web-api` 只做 HTTP 路由、字段校验、DTO 映射、幂等包装、SSE 传输和错误翻译；
- 复杂的写操作不在路由 handler 里拼装；调用一个新的应用命令服务；
- 不把 SQLite 行、内部工具参数、Pi 原始消息、文件系统路径放进 HTTP 响应。

### D2　共享 Host 装配，按 profile 显式区分 CLI 与 Web

新增 `packages/composition`（名称可实施时调整），提供唯一的 `createScrewllumRuntime()` 装配入口。它只负责列出/加载插件清单，不承载业务逻辑：

- `profile: 'cli'`：加载共享基础插件 + CLI 差异配置，保留现有插件顺序、默认策略和 Operator 工具行为；
- `profile: 'web'`：加载共享基础插件 + Web 运行插件 + `WebApiPlugin`，使用 Web 策略配置。

`apps/cli/src/runtime.ts` 改为调用共享装配并保留 `CliHostOptions` 兼容包装；`apps/server` 只使用 `profile: 'web'`。这样不会让 `packages/host` 反向依赖 `packages/plugin-pi`，也避免两台装配逻辑漂移。

profile 是**装配清单与插件配置的差异**，不是写在各 Service 内部的
`if (profile === 'web')` 分支：例如 CLI 给 Operator 传自己的默认策略配置，Web 只挂载 `WebApiPlugin` 和 Web 策略入口，核心插件保持可独立装载。

### D3　命令面与查询面分离

- **命令**：校验 → 事务内状态转换 → 资源版本递增 → 写事件 → 保存幂等结果；
- **快照**：同一 SQLite 读事务内读多张表和事件头，输出 DTO 与 `X-Event-Cursor`；
- **实时流**：只按全局事件日志补发已提交事件；
- **读模型**（Task、Session、Execution、Dashboard、Settings、Notification）由专用 presenter/projection 生成，前端不自行把数据库行拼成产品对象。

### D4　事件是事务 outbox，也是实时流真值

```text
一个写事务：
  领域更新 + 资源版本更新 + event row + 幂等结果
                  │
                  ▼ commit 后仅唤醒
          SSE subscribers / pollers
                  │
                  ▼
       SELECT events WHERE seq > cursor
```

- 不在事务外补写事件；发送失败不单独回滚业务状态；
- 进程内 EventEmitter 只做唤醒优化，SSE 仍以 SQLite 事件表查询为准；
- 事件至少保留 24 小时，游标不可识别或早于保留窗口时发 `stream.reset`。

### D5　必须分开的五种“轮次”

```text
Session          长期会话工作空间
Task             会话内具体任务
Web Turn         用户点击发送产生的一次外层对话请求（SSE 使用外层 turnId）
Internal Turn    Operator Agent 内部的一次 send() 模型轮次
Task Run / Round 手动开始的后台任务执行；Engine 内部 Planner/Worker 轮次
```

- Web MVP 只执行 `loopMode=single` 的 Web Turn，一次 Web Turn 对应一次 `send()`；
- `runObjective()` 的自主对话模式保留定义但不在 MVP 执行；`loop.finished` 只用于存在循环结果的场景，single 普通回复用 `turn.finished`；
- 手动 Task 的 `start` 不创建 Web Turn，也不向聊天写入用户消息或助手消息；
- Task 定向消息的 `taskId` 只属于这个 Turn，不通过 `activeTaskId` 推断；发送目标不改变会话的关注任务。

### D6　持久化工作状态，进程内执行，启动时恢复

MVP 不引入外部队列。采用：

```text
SQLite: 持久化 turn / task run / 事件 / 幂等 / 幂等结果
进程内: 调度循环、AbortController、Pi 子进程、文件上传/SSE 连接
```

- 每个会话最多一个活动 Web Turn；每个任务最多一个有效 Task Run；
- 请求提交只负责持久化 + 入队，HTTP 断开不影响后台执行；
- 进程重启时进行显式 reconciliation：queued 工作继续，running 的 turn 标记 `interrupted`，可恢复的 active Task Run 重新入队，暂停任务不自动恢复，closing 任务完成取消收尾；
- 所有领取、完成、失败都带唯一 token/attempt，防止旧执行器迟到写入。

### D7　Web 策略与 CLI 策略是显式 profile，不是隐式默认值

- Web `POST /sessions` 和 `POST /tasks`（`sessionId=null`）由 Web 层显式传入 `human + single + 8/45/240/2`；不调用 `OperatorService.createSession()` 的 CLI 默认；
- Web 新会话请求 `self-approve` 或 `autonomous` 返回 `422 POLICY_UNSUPPORTED`；
- 已存在的 SESSION 仍如实返回四个策略字段；`autonomous` 历史会话在 MVP 中不作为可执行 Web 会话开放，只可读取历史和状态；
- Web profile 下 Operator 的 `task_create.localPaths` 关闭，`engagement_create` 不由对话自动生成；
- CLI profile 继续保留自治、自批准和本地路径导入；跨 profile 不共享可变默认值。

### D8　首版单进程、单操作员、回环优先

- 服务默认绑定 `127.0.0.1`，无登录、无 CORS 全开放、无权限体系；
- 操作员固定为 `operator`；自批准历史记录仍保留其真实 `self-approve-mode` 来源；
- 不实现“不可预览/无权限”的访问控制，只用 `unsupported/missing` 表达文件状态；
- 未来接入多用户时才引入身份、ACL 和网络部署配置，不在当前数据模型里假装有多租户。

### D9　只读配置也必须是真实配置快照

- `/settings` 和 `/tasks/create-options` 从同一个 `SettingsSnapshot` 读取；
- 模型/provider 来自现有 Pi `models.json` 和默认模型配置；绝不返回 API key；
- MVP 只读分配，但任务创建要在 `tasks.config_json` 固化 resolved snapshot；
- 不能把 mock 示例值（30/60/3）当成生产值，默认预算统一为 `workers=3, turns=15, calls=70`。

---

## 4. 目标组件结构

```text
┌───────────────────────────────┐
│ screwllum-ui (React/Vite SPA) │
│ HashRouter + Query + SSE      │
└───────────────┬───────────────┘
                │ HTTP /api + text/event-stream
┌───────────────▼──────────────────────────────────────────────┐
│ apps/server                                                  │
│  bind 127.0.0.1 · config · signals · static dist · startup   │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ packages/web-api (Fastify adapter)                    │  │
│  │ route · strict schemas · Problem · headers · pagination│  │
│  │ idempotency · versions · multipart · SSE writer        │  │
│  └───────────────┬────────────────────────────────────────┘  │
│                  │ application commands / query DTO            │
│  ┌───────────────▼────────────────────────────────────────┐  │
│  │ packages/composition (shared Cordis host factory)      │  │
│  │  profile cli  |  profile web                           │  │
│  └───────────────┬────────────────────────────────────────┘  │
│  ┌───────────────▼────────────────────────────────────────┐  │
│  │ packages/host                                         │  │
│  │  existing domain services                             │  │
│  │  + EventStore/Outbox  + IdempotencyStore              │  │
│  │  + TurnService        + TaskRunSupervisor             │  │
│  │  + TaskCommandService + ExecutionProjector            │  │
│  │  + WorkspaceReadModels/SettingsSnapshot               │  │
│  │  + Approval extensions / Artifact relation             │  │
│  └──────┬───────────────────────────────┬───────────────┘  │
│         │                               │                   │
│  ┌──────▼────────┐               ┌──────▼────────┐           │
│  │ SQLite + files│               │ plugin-pi     │           │
│  │ events/jobs   │               │ Operator chat │           │
│  │ artifacts     │               │ Planner/Worker│           │
│  └───────────────┘               └───────────────┘           │
└──────────────────────────────────────────────────────────────┘
```

### 4.1 新包与入口

| 位置 | 职责 | 依赖 |
| --- | --- | --- |
| `packages/composition`（新） | 唯一 Host 装配；`cli` / `web` profile；IK config | host、core、plugin-pi |
| `packages/web-api`（新） | Fastify 路由、OpenAPI 校验、DTO 映射、错误、SSE、上传、静态资源 | core、host（类型和服务） |
| `apps/server`（新） | Node 入口、参数/环境变量、端口、信号、启动失败处理 | composition、web-api |
| `packages/host`（扩展现有） | 新增持久化服务、命令服务、投影和背景执行器 | core、SQLite、files |
| `screwllum-ui`（现有） | 保持独立前端工作区；生产 `dist` 由 server 同源提供 | 仅 HTTP/SSE |

MVP 不需要为前端新建 npm 公共包；HTTP 契约由 `openapi.yaml` 驱动，服务端可用生成的 TS 类型校验 DTO，前端继续维护自己的生成类型。两边 CI 都校验同一份 OpenAPI。

### 4.2 Host 新增服务边界

以下每一项都是独立的 Cordis **Plugin + Service**，不是 `web-api` 内部的普通类；具体名称可实施时微调：

| 服务 | 职责 | 主要依赖 |
| --- | --- | --- |
| `screwEvents` | 事务内追加事件、分配 seq/eventId、查询、订阅、保留清理、`stream.reset` 判断 | Store |
| `screwIdempotency` | 记录/查询幂等键与响应结果；任务创建请求记录保留策略 | Store |
| `screwTurns` | Web Turn 状态机、消息提交、后台执行、停止/重试、启动恢复 | ChatSessions、Operator、Events |
| `screwTaskCommands` | Web/Opeator 共享的任务创建、配置快照、状态命令、预算初始化 | Engagement、Budget、ChatSessions、Artifacts、Events |
| `screwTaskRuns` | 每任务 Task Run 协调器、后台 headless TaskDriver、暂停/恢复/结束、启动恢复 | TaskCommands、Engine、Pi、Approvals、Events |
| `screwExecution` | Engine/任务执行节点的公开投影、轮次与只读记录、`Execution` 快照 | TaskRuns、Engine、Findings、Budget |
| `screwWorkspace` | Dashboard、Task/Session/Execution/Approval/Artifact 等读模型 DTO | 各仓储、Events |
| `screwSettings` | 只读 SettingsSnapshot；provider/model 解析；版本号 | Pi 配置/环境、默认常量 |
| `screwNotifications` | 只读通知投影；为后续持久通知留接口 | Approvals/其他业务记录 |

不把这些都塞进一个 `web-api` 服务：其中大部分是**与传输无关的业务能力**，CLI、测试、未来桌面客户端都应复用。

### 4.3 Cordis 插件化约束

这套设计按现有项目的 Cordis 方式实现“万物皆是插件”：**业务能力是插件，
传输入口是插件，后台执行器也是插件；app 只是装配根**。

| 约束 | 具体做法 |
| --- | --- |
| 每个能力一个插件 | `EventsPlugin`、`IdempotencyPlugin`、`SettingsPlugin`、`WorkspacePlugin`、`NotificationsPlugin`、`TaskCommandsPlugin`、`ExecutionPlugin`、`TurnsPlugin`、`TaskRunsPlugin` 都由 `Plugin.Object<Config>` 导出并在 `apply` 中注册一个 `Service` |
| 依赖走 `inject` | 新服务的跨插件依赖写在 `inject` 中，插件内用 `this.host.screwXxx`/构造注入；不在插件内部 `new` 其他 Service，不绕过 Cordis 直接拿 SQLite 或 Pi SDK |
| 服务名进入契约 | 新 Service 在 `packages/host/src/contracts.ts` 声明 Cordis `Context` 类型；`screwWebApi` 的入口也同样只通过注入拿到服务 |
| 配置走插件 Config Schema | 路径、保留期、默认策略、端口、静态目录、是否挂载某类能力都通过插件 Config 传入；`apps/server` 只把 CLI/环境变量解析成插件配置，不在各模块散读环境变量 |
| 生命周期归 fiber | SSE 连接、Fastify server、定时清理器、后台调度循环、AbortController、条件唤醒器等都在 `ctx.effect`/Service fiber 卸载时释放；`ctx.fiber.dispose()` 必须能干净关闭 server、SSE、Pi 子进程和定时器 |
| 后台能力是插件 | `TaskRunsPlugin` 拥有 TaskRun 调度循环、TaskDriver 唤醒和恢复；`TurnsPlugin` 拥有 TurnExecutor；它们不是 HTTP handler 里的裸 `setInterval`/Promise |
| HTTP 是插件 | `packages/web-api` 导出 `WebApiPlugin`（Fastify 实例）；`apps/server` 不直接 `new Fastify()`、不直接写数据库，只创建根 `Context` 并加载 Web profile 插件，收到信号后 `await ctx.fiber.dispose()` |
| app 是装配根 | `packages/composition` 保存共享插件清单、CLI/Web 插件集和启动顺序；它不提供业务服务，也不替代 `Context`；真正的插件能力在 `packages/host`、`packages/plugin-pi`、`packages/web-api` |
| CLI 保持可独立装载 | 旧测试可以在只装载 Store/Chat/Engine 等最小插件集下运行；新的域事件/投影在核心插件中通过可选事件 sink（Web profile 强制存在）发布，不在没有事件插件的旧测试中制造硬依赖 |
| 可替换、可测试 | 新服务只依赖注入的接口；测试可换入 FakePi `AgentRuntime`/假时钟/临时 SQLite；同一插件可被 CLI、Web、未来桌面装配使用 |

#### 4.3.1 目标插件清单

| 插件（建议导出名） | 注册服务 | 主要注入 | 生命周期责任 |
| --- | --- | --- | --- |
| `EventsPlugin` | `screwEvents` | `screwStore` | event wake、保留清理；不持业务状态 |
| `IdempotencyPlugin` | `screwIdempotency` | `screwStore` | 幂等查询/回放、过期清理 |
| `SettingsPlugin` | `screwSettings` | `screwStore`、只读模型配置插件 | 配置指纹/版本 |
| `WorkspacePlugin` | `screwWorkspace` | Store、ChatSessions、Engagement、Findings、Approvals、Evidence、Settings、Events | 无自有后台循环，查询读模型 |
| `NotificationsPlugin` | `screwNotifications` | Store、Approvals、ChatSessions | 只读投影；不注册通知写入口 |
| `TaskCommandsPlugin` | `screwTaskCommands` | Store、Engagement、Budget、ChatSessions、Artifacts、Settings、Idempotency、Events | 创建/命令事务和快照 |
| `ExecutionPlugin` | `screwExecution` | Store、TaskCommands、Engine/Budget、Findings、Events | 执行快照、节点记录投影 |
| `TurnsPlugin` | `screwTurns` | Store、ChatSessions、Artifacts、Events、Idempotency、Pi chat runtime | Turn 队列、执行器、恢复、租约 |
| `TaskRunsPlugin` | `screwTaskRuns` | Store、TaskCommands、Engine、Pi runtime、Approvals、Findings、Budget、Execution、Events | TaskRun 调度、TaskDriver、控制信号、恢复 |
| `OperatorPlugin`（扩展） | `screwOperator` | 现有依赖 + 新 TaskCommands/Artifacts | chat 工具适配；Web profile 配置关闭 `localPaths`/同步 `task_run` |
| `WebApiPlugin`（新增） | `screwWebApi`（或仅注册路由） | Events、Workspace、Notifications、Settings、Turns、TaskCommands、TaskRuns、Execution、Artifacts、Engagements、Approvals | Fastify 监听/关闭、SSE 连接、上传临时清理；不业务写库 |

`TaskCommandsPlugin` 等共享插件可以同时被 CLI 与 Web 挂载；CLI 未挂载 `TaskRunsPlugin` 时保持原 `task_run` 行为。Web 启动时由 `WebApiPlugin` 的 `inject` 明确要求其依赖，缺少必需的 `screwEvents`、`screwWorkspace`、`screwTurns`、`screwTaskRuns` 等插件就应启动失败，而不是运行到一半才 `cannot get property`。

---

## 5. 进程与部署形态

### 5.1 运行拓扑

- 一个 Node 进程：Cordis Host + SQLite + 文件存储 + Pi 子进程（Operator chat、TaskDriver、Planner、Worker）+ 单个 HTTP 监听；
- 一个浏览器标签页一条 `/api/events` SSE；REST 可并发；
- 默认绑定回环地址；`--host` 只在明确配置时放开（无认证，文档标红）；
- 前端构建产物 `screwllum-ui/dist` 从 `/` 静态提供，`/api` 同源；HashRouter 不要求服务端 SPA fallback（只服务 `index.html` 和静态资源）；
- 开发时 Vite 5173 仍可 mock；真实模式 `VITE_MOCK=false`，Vite proxy `/api` 到 server。

### 5.2 启动顺序

1. 解析配置：data home、SQLite path、artifact/evidence/chat/report/upload 目录、listen host/port、保留期限、workspace timezone；
2. 打开 SQLite → 运行 migrations；
3. 装载 Store → ChatSessions → Artifacts → Budget → Engagement → Findings → Policy → Evidence → Approvals → Tools → Pi → Engine → Events/Idempotency/Settings/Execution；
4. 装载 `TaskCommands`、`TaskRuns`、`Turns`、`Workspace`、`Notifications`；
5. 启动 retention/reconciliation/expiry 定时器；
6. 进行 crash recovery；
7. 启动 HTTP server；健康后开始处理请求。

### 5.3 关闭与崩溃

- 收到 SIGINT/SIGTERM：停止接收新请求 → 关闭 SSE → 给正在保存的短事务收尾 → 发出取消信号并等待 `TaskRuns`/`Turns` 安全退出（有上限）→ 标记中断状态/入队恢复信息 → 关闭 SQLite/Pi 子进程；
- 被 kill -9 时不能依赖内存收尾；下一次启动通过 `TaskRuns`/`Turns` 表和过期 lease 做恢复；
- 关闭浏览器只关闭一个 SSE 连接，不影响任何后台 TaskRun；它只影响该标签页是否能实时看到后续事件，刷新后可通过快照 + 补发追平。

---

## 6. 数据架构

### 6.1 迁移规则

- 在 [store.ts](../../packages/host/src/store.ts) 的 migration 数组末尾追加新版本，**不修改 v1–v9 SQL**；
- 建议按批次分成 v10–v13，所有新列给兼容默认值/回填，不破坏旧 CLI；
- 新表若只在后续批次用，可在对应迁移中出现，避免一次性不可审查的大迁移；
- 所有业务迁移与旧数据回填在校验后执行；失败整体回滚；
- API 字段用 presenter 映射，不把 SQLite 列直接当 JSON 输出。

### 6.2 核心表设计

| 表/变更 | 关键字段 | 说明 |
| --- | --- | --- |
| `workspace_meta` | `key PRIMARY KEY`, `value` | `event_epoch`、`pruned_through_seq`、`settings_version`、`defaults_version`、配置指纹 |
| `events` | `seq INTEGER PRIMARY KEY AUTOINCREMENT`, `event_id UNIQUE`, `type`, `occurred_at`, `session_id?`, `task_id?`, `turn_id?`, `node_id?`, `payload_json` | 事务 outbox + 可补发事件日志；按时间清理 |
| `idempotency_records` | `idem_scope` (method+route+key), `request_hash`, `status_code`, `response_json`, `created_at`, `expires_at` | 普通写操作 24h；不保存敏感内容 |
| `task_creation_requests` | `client_request_id PK`, `request_hash`, `status`, `task_id?`, `response_json?`, `created_at`, `updated_at`, `expires_at` | TSK-03/04；处理/已创建/未创建；至少保留 7 天 |
| `chat_sessions`（ALTER） | `version INTEGER NOT NULL DEFAULT 1`, `pinned INTEGER NOT NULL DEFAULT 0` | `Session` DTO；状态/标题/关注任务/成员变化时递增 version |
| `chat_messages`（ALTER） | `message_uid TEXT UNIQUE`, `session_sequence INTEGER`, `task_id?`, `state`, `last_index`, `reply_to_uid?`, `version`, `citations_json`, `attachment_ids_json`, `links_json` | 保留现有 `id`/`seq` 兼容字段；新 API 使用 `message_uid` 与 session 全局 sequence |
| `chat_turns`（新） | `turn_id PK`, `session_id`, `task_id?`, `user_message_id`, `assistant_message_id`, `attempt`, `status`, `reason?`, `retryable`, `version`, `created_at`, `started_at?`, `finished_at?` | 外层 Web Turn；状态机 `queued→streaming→completed/stopped/interrupted/failed` |
| `artifacts`（ALTER） | `media_type`, `version`；保留 `task_id?` 兼容旧代码 | 旧 `task_id` 迁移到关联表；不再作为唯一归属依据 |
| `artifact_tasks`（新） | `artifact_id`, `task_id`, `created_at`, `PRIMARY KEY(artifact_id,task_id)` | 同一 Session 多任务复用；外键/应用校验同会话 |
| `tasks`（ALTER） | `objective TEXT`, `client_request_id?`, `source_message_id?`, `engagement_snapshot_json`, `config_json`, `ended_at?`, `end_reason?`, `execution_version`, `budget_version` | revision 继续作为 Task version；新任务 version 从 1 开始；旧任务回填兼容快照；未绑定会话的 legacy 任务不进入 Web 列表 |
| `task_runs`（新） | `run_id PK`, `task_id`, `trigger`, `status`, `attempt`, `lease_until?`, `error?`, `started_at?`, `ended_at?`, `created_at`, `updated_at` | 每任务一个有效 run（partial unique index 或事务保证） |
| `task_nodes`（新） | `task_id`, `node_id`, `round`, `role`, `label`, `model_id`, `assignment`, `status`, `wait_reason?`, `approval_id?`, `version`, `updated_at` | EXE-01；节点身份 `taskId+nodeId`，轮次随运行更新 |
| `task_node_records`（新） | `event_id PK`, `task_id`, `node_id`, `run_id`, `round`, `sequence`, `occurred_at`, `sender`, `receiver`, `kind`, `summary`, `links_json` | EXE-02 与 `execution.message` 共用；持久化历史不随 24h 事件清理 |
| `approvals`（ALTER） | `version`, `node_id?`, `title`, `scope`, `preview`, `engagement_version`, `decision_source?` | 复用现有 status/decided_by 等；`serverTime` 由响应时生成 |
| 其余 | Finding/Evidence/Goal/Intent/Fact/Activity/Budget 现有表 | 读模型投影；需要 API 字段但不改变核心语义的字段用 presenter；必要时补 `updated_at/version` 默认兼容 |

**不新增** Knowledge/Reports/Notifications 业务表：对应接口在 MVP 暂缓；`GET /notifications` 由只读投影提供（见 7.6）。

### 6.3 事件/游标表示

- `event_id` 与 SSE `id` 必须相同；游标对外是不透明字符串。推荐 `evt-<epoch>-<seq>`（epoch 存 `workspace_meta`），服务端解析校验，不把 seq 当公开业务编号；
- 基线游标：空事件流也有有效游标（`evt-<epoch>-0`）；
- 有效游标条件：epoch 匹配、seq 小于等于当前 head、seq 不小于 `pruned_through_seq`、seq 对应事件存在（0 基线除外）；否则发送 `stream.reset` 并关闭；
- `events` 清理只按 `occurred_at < now - 24h`；`task_node_records` 不受事件清理影响；
- 每次写事件时调用事务内 `EventStore.append`；commit 成功后只做进程内 wake；订阅者按 seq 查询，断线/漏唤醒最终由轮询补齐。

### 6.4 事务与版本规则

- SQLite 命令由单个 Node 进程同步执行；事务函数内禁止 `await`、模型调用、文件 IO 等待；
- 命令在事务内重新读取当前资源版本：`If-Match` 不匹配返回 `412 VERSION_CONFLICT`，当前状态不允许返回 `409 STATE_CHANGED`；
- 以下任一持久/派生字段变化时递增对应版本：Session（title/activeTaskId/taskIds/策略/状态）、Task（status/暂停/等待/审批数等 DTO 字段）、Approval（决定/过期/撤回）、Attachment（引用任务变化）、Budget（预留/结算/释放/追加）。
- `Task.progress/phase/waitReason` 是派生字段；Task 行需要一个版本更新事务，保证请求详情、`task.updated` 和列表用同一 revision 合并。Task 每次变化写 `task.updated`；
- `Execution.version` 使用 `tasks.execution_version`，节点、边、计数变化时递增；每个 `Node.version` 独立递增；`BudgetUsage.version` 使用 `tasks.budget_version` 或等价 ledger revision。

---

## 7. 运行语义设计

### 7.1 会话与 Web Turn

#### Session

- `Session` DTO：`sessionId,title,state,pinned,activeTaskId,taskIds,lastActivityAt,version,approvalMode,loopMode,maxLoopIterations,budgetEnvelope`；
- title 为空时 presenter 输出 `"新会话"`（不改库中 NULL 也可以，但 Web 创建写默认展示题）；
- `taskIds` 来自 `chat_session_tasks`，按绑定顺序；`activeTaskId` 为空或属于本会话；
- Web `POST /sessions`：
  - 只接受 `human + single`；请求 `self-approve`/`autonomous` → `422 POLICY_UNSUPPORTED`；
  - `maxLoopIterations` 默认 8，范围 1..100；
  - envelope 逐项默认 45/240/2；`maxTopups>=0`；
  - 创建后版本 1，写 `session.updated`（non-MVP? session.updated is MUST）。空库 dashboard 无需 Session。

#### Turn 提交（SES-06）

```text
POST /messages
  ── 校验会话 open、文本、taskId 属于会话或 null、replyTo 同会话同目标、附件属于会话
  ── 事务：
       若 session 有活动未终结 turn → 409 TURN_BUSY + activeTurnId
       分配全局 sequence、message_uid；插入 user message + assistant placeholder
       插入 turn(status=queued, attempt=1, version=1)
       写 idempotency result
       写 events: turn.started/user.message（或提交后再发一次）
       设置 session.active_turn_id
  ── commit 后返回 202 Turn；唤醒 TurnExecutor
```

- `TurnExecutor` 是进程内后台执行器，不依赖 HTTP 请求生命周期；只运行 Web Turn；
- 仅支持 `loopMode=single`；历史 `autonomous` 会话消息写入按策略拒绝（使用契约已有 409/422 错误之一，不静默执行）；
- 执行时获取持久化 turn/lease，调用 `OperatorService` 的 single-turn 内核：
  - 当前 `OperatorService.send()` 里的“创建 turnId、appendMessage、acquire/releaseTurn、订阅事件”要抽离为 `TurnService` 或可注入 turn 上下文的单轮执行器；CLI 保留 `OperatorService.send()` 外观；
  - Web 层必须使用调用方持有的外层 `turnId`，不能让内部生成另一套 ID 导致 SSE 不匹配；
  - 对 Operator 的工具事件做投影：`tool.started/finished` 的 `stepId=callId`、`label=工具标题/名称`、`summary=安全摘要`、`success=!result.isError`；原始 arguments/result 不发送给浏览器；
  - `assistant.delta` 必须转为 `{messageId,index,text}`，`index` 从 1 递增；批量合并高频 token（如 30–50ms）后把文本累计、`last_index` 和事件写在同一事务，再发 `assistant.message` 完整快照和 `turn.finished`；
  - `turn.finished` 更新消息状态；停止/异常保留已输出文本，设置 `retryable`；
- 会话级 `taskId=null` 的消息交给 Operator；任务级消息把 `targetTaskId` 传进单轮执行上下文：
  - 从请求明确的目标取任务，不读 `activeTaskId` 猜；
  - 任务级写工具限制在该任务；跨任务修改返回工具错误，不改变目标任务；
  - 不因发送目标改写 `activeTaskId`/浏览位置；
  - `session.focus_changed` 只在真正的关注目标变化时发。

#### 停止与重试

- `SES-08 stop`：先查 turn 存在且属于 session；若此 turn 不是当前活动轮次，不能取消新轮次；若已终态返回当前 Turn（按契约）或明确不生效；活动时事务把期望状态置 `stopped`/写 request，commit 后向对应 executor 发 AbortSignal；worker 收尾后落 `stopped` 状态与 `turn.finished`。迟到 stop 只影响指定 turn；
- `SES-09 retry`：仅允许对可重试的终态 turn 创建新外层 Turn；复用原 `userMessageId`（或语义约定的原问题/目标/附件）并新建 assistant message，`attempt+1`，不重复写 user message；新 Turn 使用新 turnId；同会话仍有活动 Turn 返回 `409 TURN_BUSY`；旧 Turn 记录不可改写。

#### 进程重启

- 启动 reconciliation：
  - 所有 `queued` Web Turn 入队；
  - 所有 `streaming` 但无有效 lease 的 Turn 标为 `interrupted`，保留已保存文本/`last_index`，`retryable=true`，追加 `turn.finished`/消息状态；
  - 清空或过期 session.active_turn_id；
- Turn 不跨进程恢复半条 Pi 子进程，用户可显式 retry；这比假装继续生成更安全。

### 7.2 附件流程

- `SES-11`：Fastify multipart 单文件流式写临时文件，边写边算 SHA-256；限制 1B–20MiB；拒绝路径穿越、额外文件字段；完成后原子移动到 artifact 内容目录并插入 `artifacts` + `artifact_tasks` 空集合；文件名/媒体类型只用于展示和预览；
- `artifacts` 与 `artifact_tasks` 是唯一新真值；`ArtifactService.attachToTask` 改为向关联表插入，不再覆盖/拒绝已绑定其他任务；
- `SES-10` 返回每个附件的 `file{name,mediaType,bytes,sha256}`、`taskIds`、`version`；`SES-12` 按 MIME 安全生成预览：文本文件解码并截断，设置 `truncated`；二进制 `unsupported`；坏文件 `missing`；`expired` 为未来保留状态；
- Web 消息的 `attachmentIds` 存到消息关联表/JSON，用于展示，不把内容塞进消息；
- 任务创建 `attachmentIds` 逐个验证属于同一 Session 且存在，插入关联；附件 `version` 递增并写 `attachment.updated`；同一附件可以被同会话多个 Task 复用；
- `localPaths` 只保留在 CLI/本地可信 profile，Web HTTP DTO 不接收、Web profile 的 Operator 不开放该参数；`task_create` 在共享命令服务中把本地路径导入和 Web 附件统一为 artifact 记录，但入口不同、权限不同。

### 7.3 业务授权、任务创建与快照

#### 业务授权编译

当前 `Engagement` 是技术策略对象，Web 冻结字段是业务授权。MVP 不丢弃原技术模型，而是：

- 给 `engagements` 增加业务字段：owner、scope_text、exclusions_json、valid_from/valid_to（DATE 按 Asia/Shanghai 自然日）、policy、target_text、note、enabled、version；
- 保留原 `authorizationRef`、allow/deny/ports/risks/capabilities/notBefore/notAfter/budget 作为技术策略投影；
- 新增 `AuthorizationCompiler`，把 `ENG-02` 输入转换为可执行策略：
  - `target` 可解析为 URL/host/IP 时生成 allow 规则和端口，否则（纯资料/逆向任务）使用保守的本地 artifact scope；
  - `exclusions/scope` 是自由文本，必须原样保存进授权/任务快照并注入 prompt/审核上下文，但不能声称已变成可机读 deny 规则；技术策略只按可解析部分执行；
  - `read_only`：只允许 passive 风险，主动写入/命令拒绝；`confirm_write`：允许 passive + active，passive 可自动放行，active 在 human 模式下生成审批；intrusive 在 MVP 默认拒绝；
  - `validFrom/validTo`：含首尾自然日，转成 UTC 的 `notBefore/notAfter`；`status` 按 Asia/Shanghai 当前时间和 enabled 计算：scheduled/active/expiring/expired/disabled；
  - `ENG-02` 只开放登记；列表/历史/修改暂缓，但 `TSK-02` 必须返回可用性、不可用原因、版本。
- `authorizationRef` 使用明确的登记来源，如 `web-registration://operator/<engagementId>`，不伪造外部审批；
- CLI 现有 Operator `engagement_create` 仍按原技术入口工作；其对象补上兼容业务字段以便在 Web 列表/任务选项中只读展示。

#### `TSK-02` / `TSK-03`

- `SettingsSnapshot` 提供只读模型、参数、默认预算和 `defaultsVersion`；
- `EngagementOption` 提供业务快照和 `usable/reason`；
- `TSK-03` 在一个事务中完成：
  1. 以 `clientRequestId` 查/建 `task_creation_requests`，校验请求内容 hash；同键不同 hash → `409 IDEMPOTENCY_CONFLICT`；
  2. 校验/创建会话：`sessionId=null` 时创建 `human+single` 新会话，此时 `attachmentIds` 必须为空且无 `sourceMessageId`；已有会话必须 open；
  3. 校验 `engagementId/version`（已存在且 usable）与 `defaultsVersion`；失效返回 `409 STALE_OPTIONS`；
  4. 校验 sourceMessage 属于同会话用户消息；attachmentIds 同会话且去重；可选 `overrides` **仅允许非空 `budget`**，否则 `422 VALIDATION_FAILED`；
  5. 合并有效预算 `{workers:3,turns:15,calls:70}`，检查 `1..8`、`turns>=3`、`calls>=1` 以及不得超过会话 envelope（每任务限制）；规范化 kind/name/objective；
  6. 事务内创建 Task（draft）、Goal（来自 objective）、会话绑定、附件关联、Task 预算（同时写 `budget_accounts` 与 `chat_task_budgets`）、冻结 `engagement_snapshot_json` 和 `config_json`（modelSnapshots / resolved models / parameters / budget / unavailableModelIds / source）；
  7. 写 `session.task_bound`（完整 Task DTO）、`attachment.updated`、`task.updated`、`session.updated`；
  8. 更新 `task_creation_requests` 为 created，保存同一份 TaskDetail 响应；
  9. commit 后返回 201；若因校验失败没有创建任务且事务已回滚，记录 not_created；并发同键由唯一约束 + 事务顺序保证只一个成功。
- `TSK-04` 按 `clientRequestId` 返回 existing created 的保存快照、processing（若未来异步）或 not_created；成功结果随任务保留，过期清理不影响已存在任务；
- `TaskDetail.engagement` 是创建时 immutable 快照，不随之后授权变更；`sessionPolicy` 是当前会话实时只读视图。

### 7.4 持久化任务执行

#### TaskRun 状态与调度

```text
Task(draft) --POST start--> Task(active) + TaskRun(queued)
TaskRun(queued) --worker pickup--> running
TaskRun(running) --pause request--> pausing -> paused (+ Task paused)
TaskRun(paused) --resume request--> queued/running (+ Task active)
TaskRun(running/paused) --end request--> ending -> cancelled (+ Task closing→cancelled)
TaskRun(running) -> completed/failed (+ Task closing→completed/failed)
Task(active) --Engine internal wrapup/budget wait--> paused + TaskRun stopped/attention
```

- `TaskRun` 每任务同一时刻最多一个非终态 run；API `start` 使用同步事务更新 Task version 并插入 run（唯一索引保底），重复启动返回 `409 STATE_CHANGED`；
- 后台 `TaskDriver` **不是 Web Turn**：它不写 `chat_messages`，不占 `activeTurnId`，不改变 `activeTaskId`；
- TaskDriver 是 task-scoped 的 headless Operator 控制循环，复用抽出的 `TaskControlService` 和现有 Operator 系统提示词/工具语义（不含 `localPaths`、不直接对用户回复、只允许目标 Task 的写操作）：
  - 启动/恢复时从 SQLite 重建 Task、Goal、Checkpoint、预算状态；
  - 通过 `TaskControlService.taskRun()` 调用 `EngineService.runTask`，等待有界运行结果（包括 Worker 等待审批）；
  - 仍用同一套工具动作完成后续 `task_resume/task_run`、预算 `budget_top_up`、验证 finding、关闭 task，但全部事件进入 Pi/Manifest 或 Execution 投影，不进入聊天消息；
  - 记录 Pi 任务驱动器的内部 Pi session 文件在 `task-runs/<taskId>/`（仅模型上下文用途，不是业务真值）；
  - 如果预算/复核耗尽且无法继续，Driver 结束当前 slice，把 Task 留在 `paused` 并写 waitReason；不伪造成 completed；
  - 完成后由 Driver 通过命令服务调用关闭流程（closing → completed/failed），不在 Engine 内直接改 terminal。
- 如果 MVP 实现时 TaskDriver 的复杂度超出计划，可先让 `TaskRun` 只跑 Engine 并在等等待人工 resume，但必须明确不能把 `paused` 冒充完成；架构目标仍是 headless 驱动能完成常规任务。
- `start` 的 HTTP 响应不等 Engine 完成；Browser 关闭或 SSE 断开不会影响 TaskDriver/Engine 子进程。

#### 暂停 / 恢复 / 提前结束

- **pause**：API 事务校验 `status=active` 和 `If-Match`；置 `Task.status=paused`（version++），给 TaskRun 写 pause 控制，commit 后向该 run 的 AbortSignal 发取消；协调器停止新 Planner/领新 Worker，等待当前 Pi Worker 安全退出/工具边界，不持有数据库事务；运行中的 intent 通过可恢复处理（释放/重新置 ready，不记成失败）；TaskRun 进入 paused/stopped；已 pending 的审批仍保留，但审批通过不得让已取消的执行器继续，必须等 `resume` 后新 run 再判断。
- **resume**：校验 paused 和版本，重新校验授权有效期/预算/审批；置 active（version++），入队新 TaskRun attempt（可恢复旧 run 的 attempt 计数）；TaskDriver 从 checkpoint/facts/未决审批重建。
- **end**：校验 active/paused，置 closing（version++，保存 endReason），返回 `202 Task`；异步向 run 发 abort，等待安全收尾/回收，最后置 cancelled（version++），写 endedAt/endReason/events。崩溃后见到 closing/cancelled 的 run 继续完成收尾。
- **服务重启恢复**：
  - queued TaskRun 重新入队；
  - active Task + running/pausing/ending run 且无有效进程 lease：标记旧 run `interrupted`，按控制意图处理：ending 继续完成 cancelled，其余 active 任务重新入队一个恢复 run（Engine `recoverOrphanedRunningIntents` + checkpoint 重建）；
  - paused 任务保持 paused，不自动继续；
  - 已终态任务不改写。

#### Engine 投影与节点

- 每个 TaskRun 至少创建 `pi`、`planner`、实际使用的 `worker-N` 节点；`round` 从 1 递增，节点 `version` 随状态/assignment/waitReason/approvalId 变化递增；
- 边：Pi→Planner（调度/结果）、Planner→Worker（assignment）、Worker→Planner（反馈/结果）；实际连接只在有记录时出现或按当前拓扑返回，前端以 `edges` 渲染；
- 在 Engine 的关键入口/出口写投影与事件（不改 Engine 的预算/策略核心，只插入事务性 hook/回调）：
  - Planner round start/end → `execution.node_updated`、`execution.message`、`intent.updated`（新增意图）
  - Worker claim/start → node status running/assignment；Worker tool/assistant 公开摘要 → `execution.message`；等待审批 → node waiting + `approvalId` + `approval.requested`
  - Worker finish/fail → node status + feedback/result 消息 + `fact.created`（已有 facts）
  - Budget reserve/settle/release/topup → `budget.updated`（同 task budget_version）
  - Worker/Pi finding 候选/验证/人工决定 → `activity.created` /（finding.updated 为 RESERVED，MVP 不发）
  - Task 状态/Run 状态变化 → `task.updated` + activity
- 节点记录只存**公开摘要**：分工、意图摘要、等待原因、审批编号、工具结果的安全摘要、finding/fact 引用；不存用户隐藏的完整系统提示、模型内部推理、原始 tool arguments/结果、本地路径；
- `EXE-02` 查询 `task_node_records` 按 `(task_id,node_id,round,sequence)` 稳定排序分页，返回 `eventId` 与 SSE 同值；节点记录持久保留时间不做 24h 删除（事件日志才按 24h 清理）。

### 7.5 审批扩展

- `ApprovalService.request` 保持同步插入；补充从 task/session/node/engagement 生成的展示字段及 `version=1`；写 `approval.requested`、相关 `task.updated`/`execution.node_updated`/activity；Web 默认 `human`，不自动批准，CLI/旧会话 `self-approve` 保留；
- 等待者：`awaitDecision` 继续可用，但应改为事件/条件唤醒 + 超时定时检查，避免 100ms 轮询；所有 status 只允许 `pending` 一次转换；
- `APR-03` 事务：
  1. 幂等重放优先（同键同 hash 返回原决定；不同 hash `409 IDEMPOTENCY_CONFLICT`）；
  2. 读当前 approval，若已终态 → `409 APPROVAL_CLOSED` + `currentApproval`；
  3. `If-Match` 版本不符 → `412 VERSION_CONFLICT` + `currentVersion`；
  4. 若 `now >= expiresAt`，在事务内转 `expired`、写结果/event，再返回 `409 APPROVAL_CLOSED`；
  5. 否则用 `operator/approved|denied/note` 更新、version++、写 `approval.decided`、任务/节点/activity；
  6. 保存幂等结果；
- 审批过期由查询/决定时惰性判定 + 后台 sweeper 定时落库和发事件；不再依赖 Worker 是否醒来；
- 审批通过不恢复 Task（引擎在 pause 时已被取消/不继续）；未暂停时由等待的 ToolGateway 唤醒一次并执行。

### 7.6 读模型、设置、通知

- **Dashboard**：在一个读事务内聚合任务 counts（全部 + 状态 + pendingApproval）、evidence 数、findings severity、未归档 documents 数（MVP 无知识表则 0）、pendingApprovals、todos、最近 3 个任务/会话；返回 `asOf` UTC，响应头 `X-Event-Cursor` 是该读事务看到的事件头；未实现模块给合法零值/空数组。
- **Task 列表/详情**：`TaskCounts` 与 filtered `total` 区分；`counts` 不受筛选/分页影响；Task 过滤/排序在 SQL；`pendingApprovalIds` 来自 approvals；`actions` 只读状态机（MVP 无 configure）；`progress/phase/waitReason` 用固定投影函数，测试锁定。
- **SettingsSnapshot**：启动时从 `$SCREWLLUM_HOME/pi/models.json`、默认模型、默认预算、静态偏好构造；provider 的 `credentialRef` 只给引用名，不返回 key。版本号在 `workspace_meta` 首次写入/配置指纹变化时递增。`TSK-02` 与该快照同源；创建任务把 resolved models/parameters/budget 快照进 Task。
- **Notifications**：MVP 只做投影：从 approvals 的 pending/最近记录生成 `Notification`（`notificationId` 稳定可重现，target 为 approval，kind 取 approval，title 带任务名），`unreadCount` 以 pending 审批数或未读投影计算；无通知写入、无已读接口、无通知事件。Finding/expiry 通知随对应模块暂缓；`notification.created/read` 保持 RESERVED。
- **Event reserved**：`evidence.created`、`finding.updated`、`report.updated`、`notification.created`、`notification.read`、`engagement.updated`、`knowledge.updated`、`settings.updated` 只保留 schema，MVP 不主动发布。

### 7.7 Operator 与命令服务的整合

现有 `OperatorService` 的 17 个工具 handler 分散实现业务动作；Web 与 CLI 同时写会产生不同 schema/事件/锁语义。改造为：

```text
OperatorService (Pi chat 工具适配 + 会话对话)
        │
        ▼
TaskControlService (共享动作：create/start/run/close/budget/intent/finding/report/artifact/engagement)
        │
        ├── TaskCommandService / TaskRunSupervisor
        ├── Engine / Budget / Approval / Finding
        └── EventStore
```

- `OperatorService` 保留 chat 输出和用户可见工具反馈；工具 handler 变成解析参数 + 调共享服务；
- `task_run` 在 Web profile 由 `TaskRunSupervisor` 调度，不再同步占住 Web Turn；CLI profile 保持原有同步 `task_run` 行为；
- `task_start/task_close/budget_top_up/task_add_intents` 等都由共享服务执行，写同一套事件/版本；
- Web profile 禁用 `localPaths`、隐藏自动 `engagement_create`（如需保留须走相同业务授权服务并补全字段）；
- CLI `OperatorService.send/runObjective` 现有测试通过适配层兼容；Web Turn 使用同一 single-turn 内核但不复用其会话消息写入职责。

---

## 8. Web API 适配层

### 8.1 Fastify 适配器

- `packages/web-api` 推荐 Fastify（Node 生态成熟、路由/插件/注入测试简单、可接管 raw SSE）；
- 启动时载入冻结 OpenAPI 的组件 schema，使用 JSON Schema 2020-12 校验器校验请求 path/query/header/body（包括未知字段拒绝、条件必填、数字/字符串边界）；
- handler 只接强类型 DTO，调用 Host 服务；响应经 serializer/contract test 校验；
- 中间件顺序：`X-Request-Id` 分配 → 请求体/参数严格校验 → 幂等预检查 → handler 事务 → Problem 映射 → headers `X-Event-Cursor`/`X-Synced-At`；
- 所有成功 JSON 响应在事务/读快照后带当前事件游标；下载/上传按契约 action 处理；
- 未实现的 57 个操作不注册路由，统一返回 `404 NOT_FOUND` Problem，不偷偷返回 mock 或 200 空对象。

### 8.2 错误与幂等

`Problem` 映射约定：

| 来源 | HTTP / code |
| --- | --- |
| schema/字段校验 | 400 `BAD_REQUEST` 或 422 `VALIDATION_FAILED`（按冻结接口） |
| 资源不存在/跨父级 | 404 `NOT_FOUND` / 422 `REFERENCE_INVALID` |
| 领域状态机/版本 | 409 `STATE_CHANGED`；412 `VERSION_CONFLICT` + currentVersion |
| 任务创建选项失效 | 409 `STALE_OPTIONS` |
| 审批终态 | 409 `APPROVAL_CLOSED` + currentApproval |
| 会话活动轮次 | 409 `TURN_BUSY` + activeTurnId |
| 不支持策略/字段 | 422 `POLICY_UNSUPPORTED` / `VALIDATION_FAILED` |
| 上传超限/类型 | 413 `FILE_TOO_LARGE` / 415 `UNSUPPORTED_MEDIA` |
| 服务/存储不可用 | 503 `UNAVAILABLE`，retryable 视情况 |

幂等：

- `Idempotency-Key` 由路由 wrapper 处理；规范化 body（去除 multipart boundary、按契约 key 排序），与 key+method+path 绑定；
- 成功结果保存 status/body JSON 至少 24h；同 key 同内容先返回原结果（即使资源之后又变化）；不同内容 409 `IDEMPOTENCY_CONFLICT`；
- 任务创建使用 `clientRequestId` 专用表及 7 天策略；处理中/created/not_created 可核对；失败事务不写任务但保留可核对状态；
- 幂等 wrapper 不用于纯 GET 或只读查询。

### 8.3 上传与 SSE

- 上传：流式解析 multipart，仅允许一个 `file` 字段，严格大小上限、临时文件清理、不把宿主绝对路径回显给前端；
- SSE：`reply.hijack()` 后写 `Content-Type: text/event-stream`、禁用压缩/缓冲、立即 flush；解析 `Last-Event-ID` 优先于 `after`；无游标从当前 head 开始；校验游标 epoch/seq；每帧 `id/event/data` 与 EventEnvelope 一致；15s 空闲发送 `: keepalive`；非法/过期游标发 `stream.reset` 后关闭；客户端断开立即清理订阅者；
- SSE 不持事务、不读 Pi 进程、只读 committed events；服务关闭时主动关闭所有流。

---

## 9. 失败恢复与运维约定

- **SQLite**：启动时设置 `busy_timeout`，建议 WAL；所有写事务短小；不在事务中 `await`；长模型运行只持有 `running` 状态行，不持锁；
- **leases**：Turn 用现有 session lease 语义扩展；TaskRun 使用 run lease/attempt；过期的 Pi 子进程输出不能覆盖新 run 状态；
- **事件**：24h retention，按时间清理；清理后旧游标触发 reset，不清业务表或节点历史；
- **幂等**：普通 24h、任务创建至少 7 天；清理只删除幂等记录，不删已创建任务；
- **上传**：临时文件在成功入库后清理，失败/请求取消时清理；artifact 内容按 SHA-256 复用，不重复存；
- **日志/观测**：结构化日志包含 requestId、eventId、sessionId、taskId、turnId/runId；绝不记录 API key 或完整敏感工具参数；
- **单进程限制**：MVP 不支持多个 server 进程共用 SQLite 调度；扩展时需先引入 lease/数据库锁和外部事件唤醒，不在当前范围。

---

## 10. 架构验收视角

后续实现必须能证明：

1. 空库启动：`GET /dashboard` 返回合法空对象和有效 `X-Event-Cursor`；`GET /api/events?after=...` 可连接；
2. 创建 Session（默认 human/single）→ 上传附件 → 登记授权 → 同会话创建两个 Task（复用附件）→ 每个 Task 预算互不影响；
3. Web Turn 发送消息在后台运行，关闭 HTTP 连接不取消；SSE 重连从已确认游标补发无重复；停止只终止当前 turn，重试不重复写用户问题；
4. `POST /tasks/{id}/start` 后自动后台执行；暂停后已执行工作按边界收尾，审批在暂停期间通过也不恢复；恢复后继续；提前结束最终 cancelled；完成的正常走 completed；
5. Planner/Worker 的同名节点不跨任务串线；节点历史与实时消息用同一 eventId 合并；事件断线、重复、乱序、游标过期都能快照恢复；
6. 服务被强制重启后，活动 Task 可恢复或显式失败，queued Turn 继续执行，历史状态/预算/审批不丢失；
7. 上述全部 30 个操作和 22 个 MUST 事件满足冻结契约，CLI 既有 78 个测试继续通过。
