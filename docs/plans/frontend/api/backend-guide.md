# Screwllum Web API 后端开发指导

[接口清单](README.md) · [参数表](parameters.md) · [OpenAPI 3.1](openapi.yaml) · [状态与错误](conventions.md) · [事件分级](events.md#event-list) · [暂缓功能](coverage.md)

**Web API v0.3.0-mvp.1 · 第六阶段 6.0 契约冻结**　后端可按本版 30 个操作开始实施。第五阶段前端仍运行全量模拟数据，接入真实服务与验收单独跟踪。

## 实施顺序

| 批次 | 新增操作 | 数量 | 验收出口 |
| --- | --- | --- | --- |
| A 启动 | DSH-01、SET-01、NTF-01、SES-01、SSE-01 | 5 | 空库启动，读取快照并接续事件 |
| B 会话与建任务 | SES-02、03、10～12，ENG-02，TSK-01～05 | 11 | 从空会话登记授权、上传文件，创建两个任务并核对请求结果 |
| C 对话 | SES-05～09 | 5 | 任务级与会话级消息、流式回复、停止、重试和断线核对 |
| D 后台执行与审批 | TSK-06～09，EXE-01、02，APR-01～03 | 9 | 任务后台运行，节点回看，人工审批，暂停、恢复、收尾 |

每批同时实现对应事件。首版仅提供业务范围登记，不引入登录、角色或权限管理。所有 URI 的 `/api` 前缀只拼接一次。下文的主程序入口均位于 `packages/host/src/`，仅说明可复用能力。

## 模块实现与验收

### 01 · 工作台概览

[DSH-01](dashboard.md#dsh-01)　参考 `query.ts` 的 `getOverview`。另做 [Dashboard](schemas.md#dashboard) 聚合，按真实记录统计任务、待审、证据量、发现分布与最近活动。未接入的模块在空库提供合法的零值及空数组。

- 快照和 `X-Event-Cursor` 来自同一已提交位置。空库也必须返回可接续的非空游标。`asOf`、`X-Synced-At` 及其他时间戳统一使用 UTC。
- 首次快照之后、建连之前产生的变更必须能补发。工作台角标不能通过用户是否读过通知推算。
- **验收**　空库首次加载可挂载界面。只建立一条 SSE 连接，创建首个会话能在后续概览中找到。

### 02 · 会话、消息与附件

[SES-01～03、05～12](sessions.md)　参考 `chat-sessions.ts`、`chat-repository.ts`、`operator.ts`、`artifacts.ts` 和 `store.ts`。

- **会话策略**　Web 层显式传入 `human + single`，避免主程序不同创建入口的默认值不一致。`POST /sessions` 最小请求为 `{}`。默认 `maxLoopIterations=8`，可传 1–100。`budgetEnvelope` 缺省子项按轮次 45、工具调用 240、追加次数 2 补齐。请求 `self-approve` 或 `autonomous` 返回 `422 POLICY_UNSUPPORTED`、`retryable=false` 和对应字段提示，保留用户输入，不静默降级。历史会话按真实值读取，首版不开放策略编辑。
- **读取与绑定**　[Session](schemas.md#session) 在列表、详情、概览和 `session.updated` 中均直接带四个策略字段。`taskIds` 包含该会话的全部任务，一个任务只归一个会话。`activeTaskId` 仅表示 Pi 关注对象。路由、关注对象和消息目标分别处理。SES-05 用 `scope=all / session / task` 取历史，仅第三种传任务编号。
- **Web Turn**　SES-06 显式提交 `taskId`，发送给会话传 `null`。回复目标必须与原消息一致。首版一次发送对应一次 `send()`。兼容自主会话时，一次 `runObjective()` 对应一个外层 Web Turn，内部多个 `send()` 不能产生多条用户问题或提前结束外层回复。内部续写指令不在普通消息列表展示。禁止把指定任务的消息转向其他任务。
- **并发与恢复**　外层 `turnId` 在整个请求期间不变。会话租约覆盖完整 Web Turn。同会话并发返回 `409 TURN_BUSY` 与 `activeTurnId`。保存用户消息和助手占位后返回 `202 Turn`。按 `messageId + index` 增量保存，`index` 从 1 起，历史回读完整文本与 `lastIndex`。SES-07 回查回复。SES-08 先核对活动轮次，迟到的停止不能中断新请求。SES-09 复用原问题、目标和附件，新建外层轮次及助手消息，增加 `attempt`。
- **附件**　SES-11 只接收单个 `file`，1 字节至 20 MiB。先上传到会话，再在消息或任务里引用 `attachmentIds`。所有 Web 输入均禁用 `localPaths`，CLI 本地导入不改变 Web 入参。`artifacts.task_id` 原先只能绑定一个任务。建议新增附件与任务关联表，按二者编号唯一，回填旧关联并校验同会话。SES-10 返回完整 `taskIds`，SES-12 返回预览状态和可展示片段。多次绑定复用原文件。首版不提供修改引用集的独立接口。
- **验收**　同一文件为同一会话 A、B 两个任务复用，跨会话引用失败。Pi 关注 A 时向 B 发送，回读目标仍为 B。停止后保留部分文本，随后重试不重复写入用户问题。

### 03 · 任务与创建

[TSK-01～09](tasks.md)　参考 `engagement.ts`、`engine.ts` 与 `budget.ts`。任务创建、状态转换和实际后台执行是不同步骤。

- TSK-01 的 `total` 为当前条件命中数，`counts` 为全局统计。`pendingApprovals` 独立于任务状态，数量应等于 `pendingApprovalIds` 的长度。
- TSK-02 返回可用授权、不可用原因、只读模型、任务类型、默认预算和边界。TSK-03 再校验 `engagementVersion`、`defaultsVersion`、引用和预算。失效选项返回 `409 STALE_OPTIONS`。`sessionId=null` 时使用与 SES-02 一致的策略建会话，必须传 `attachmentIds=[]` 且省略 `sourceMessageId`。绑定已有会话时须为 open，来源消息和附件属于该会话。
- **模型覆盖暂缓**。可省略 `overrides`，或仅传非空 `overrides.budget`。模型和参数由后端按默认版本解析，保存到 `config.models`、`config.parameters`、`config.modelSnapshots`。`overrides.models`、`overrides.parameters` 和空覆盖对象返回 `422 VALIDATION_FAILED`。`source=custom` 首版仅表示预算自定义。
- 创建草稿、关联会话和附件、保存请求结果及待发布事件在同一事务提交。TSK-03、TSK-04 的成功 `result` 和 TSK-05 都使用 [TaskDetail](schemas.md#taskdetail)，其中 `sessionPolicy` 是所属会话的当前只读视图。任务保存的生效配置与业务授权是创建时快照。任务创建以 `clientRequestId` 去重，超时按[核对规则](conventions.md)处理。
- TSK-06 将草稿切换为 `active` 并由后端安排唯一执行。主程序中的状态变更与实际运行分开，Web 需要把这两步接起来。后端负责恢复尚未完成的调度。浏览器无需另调 `run`，关闭页面、停止回复或 SSE 断连均不取消独立后台任务。
- TSK-07 暂停新工作并让在途工作在安全边界收尾。TSK-08 在核对约束后继续。正常完成经 `closing → completed`，TSK-09 提前结束先返 `202 closing`，收尾后 `cancelled`，异常结束 `failed`。终态可回看。`actions` 仅含当前允许的 `start / pause / resume / end`，不返回 `configure`，终态为空。
- **验收**　丢弃首次创建响应后查 TSK-04 并重发同键，只产生一个任务。两个标签页同时开始不会重复调度。刷新后仍可继续任务，状态与操作按钮一致。

### 04 · 执行过程与任务数据

[EXE-01、02](execution.md)　参考 `engine.ts`、`budget.ts` 和 `chat-sessions.ts`。保持执行拓扑、任务预算和记录使用同一任务维度。

- **预算单位**　初始 `workers=3`、`turns=15`、`calls=70`。`workers` 是 Worker 并发上限 1–8。`turns` 为任务执行轮次，`calls` 对应工具调用 `toolCalls`。Web 消息数和 Token 数另计。以创建选项和所选会话上限共同校验实际预算。
- **按任务独立计量**　`budgetEnvelope.maxTotalTurns / maxTotalToolCalls / maxTopups` 分别限制每个任务。读取 `getTaskBudgetState(taskId)` 和任务账本，不能把会话中最后一个任务的镜像当作全部消耗。`BudgetUsage` 和 `budget.updated` 必返相同的完整字段，`limits.turns / calls` 与当前累计分配量一致。保留配置里的初始预算快照。
- **可用量**　`allocatedTurns - usedTurns - reservedTurns`、`allocatedToolCalls - usedCalls - reservedCalls` 分别为可用轮次与工具调用量，均不得为负。`activeWorkers` 不超过 `limits.workers`。`topups` 记录实际追加次数，受 `maxTopups` 限制。首版没有手动追加接口。
- EXE-02 是历史 JSON 分页。节点按 `taskId + nodeId + round` 定位，`round` 与 Web Turn 独立。通过 `execution.message` 合入新增记录，沿用相同 `eventId` 和 `sequence`。Pi、Planner、Worker 的节点窗口只展示可公开的分工、反馈、结果及资源链接。
- **验收**　A 在途预留改变时 B 的可用量保持原值。预约结算或释放不会重复扣减。两个任务同名节点不会串记录。向前翻页与实时追加同时发生时每条记录只显示一次。

### 05 · 业务授权登记

[ENG-02](authorizations.md#eng-02)　复用 `engagement.ts` 的业务对象。校验范围、排除项、联系人、政策、起止日。按工作空间自然日计算有效期，含首尾。

- 空库可在创建任务时登记业务授权。写入成功后重读 TSK-02 即可选用，无需等待保留事件 `engagement.updated`。
- **验收**　截止日早于起始日被拒绝。登记后创建首个任务，历史任务能读取原授权快照。

### 06 · 审批与待办

[APR-01～03](approvals.md)　复用 `approvals.ts`。列表支持按会话、任务、节点、授权和状态筛选。用 `serverTime` 和 `expiresAt` 计算倒计时。

- APR-03 在同一事务中核对版本、时限和待处理状态。批准、拒绝、过期、撤回都只能从 `pending` 生效一次。已终结时返回 `409 APPROVAL_CLOSED` 及 `currentApproval`。同键同内容重试优先返回原结果。
- 保存结果、处理人、意见和时间。发布 `approval.requested` 或 `approval.decided`，同步关联任务、节点、活动和待审数。仅影响对应任务。审批通过不会自动恢复已暂停的任务。
- **验收**　两个客户端同时决定同一审批只生效一次，过期后禁止批准。同会话其他任务的待审计数保持不变。

### 07 · 设置与模型快照

[SET-01](settings.md#set-01)　空库也需提供结构完整的只读设置。`version` 是配置整体版本，`defaultsVersion` 用于核对任务默认配置。服务商记录仅返回 `credentialRef` 引用或空值。SET-01 和 TSK-02 的模型与预算必须来自同一份生效配置。

- **验收**　配置快照能还原显示名称与模型分配。创建时伪造覆盖字段被拒绝，业务数据不变。

### 08 · 只读通知

[NTF-01](notifications.md#ntf-01)　支持查询通知和独立的未读总数。暂缓标记已读、创建通知事件和已读事件。待审数以审批业务记录计算。

- **验收**　空库返回空列表和零计数，查询不改变已读状态。即使没有通知事件也可通过业务接口完成审批。

### 09 · 实时事件与断线恢复

[SSE-01](events.md#sse-01)　所有命令经 HTTP 提交，单个工作空间标签页只维护一条实时连接。传输格式、触发语义和全部帧见[事件分级](events.md#event-list)。

- 支持 22 种 MUST。条件满足时推送，单次操作无需制造全部事件。特别验证 `session.task_bound` 与 `attachment.updated` 在任务绑定后给出完整数据。`loop.finished` 表示整个循环结束。普通 single 回复由 `turn.finished` 收尾。
- 其余 8 种 RESERVED 仅保留结构。业务状态不得依赖它们的送达。服务端在事务提交后按序发布，客户端按事件编号去重，读取快照处理资源版本缺口。
- **验收**　在快照和建连之间写入一条变更，接续后必须能收到。验证重复帧、断线、错误增量和游标过期。24 小时保留窗口内可补发，失效时发送 `stream.reset` 并重建快照。

## 联调交接清单

1. 以 [openapi.yaml](openapi.yaml) 核对 30 个操作、请求头、条件必填、异步 202 和 22 种 MUST。开始联调前先让前端启用首版入口，隔离[暂缓的 57 个操作](coverage.md)。第五阶段模拟工程仍使用归档的全量类型。
2. 真实服务联调时使用 `VITE_MOCK=false`，可用 `VITE_API_BASE` 指定包含 `/api` 的地址。检查 HTTP 与 SSE 同源指向正确。不得将模拟场景头、调试按钮当作生产接口。
3. 空库启动，建会话、登记授权、上传一个附件并创建两个任务。验证会话级与任务级消息、停止与重试、审批、暂停、恢复和提前结束。核对详情、快照、列表和事件。
4. 覆盖超时重试、双标签页冲突、断开页面、服务重启以及 SSE 恢复。记录请求编号、资源编号、版本和游标。通过契约校验只代表文件与示例一致，真实服务仍需单独验收。
