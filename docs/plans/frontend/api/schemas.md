# 请求、响应与事件字段字典

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

与本版 OpenAPI 中 111 个结构对应。必填以当前父对象为准。可空类型仍须按必填标注传键。动态约束见[通用约定](conventions.md)。所有对象均拒绝未知字段。

## 核心结构

[`Activity`](schemas.md#activity) · [`Allocation`](schemas.md#allocation) · [`Approval`](schemas.md#approval) · [`Assignments`](schemas.md#assignments) · [`Attachment`](schemas.md#attachment) · [`Budget`](schemas.md#budget) · [`BudgetBounds`](schemas.md#budgetbounds) · [`BudgetEnvelope`](schemas.md#budgetenvelope) · [`BudgetEnvelopeInput`](schemas.md#budgetenvelopeinput) · [`BudgetOverrides`](schemas.md#budgetoverrides) · [`BudgetUsage`](schemas.md#budgetusage) · [`Citation`](schemas.md#citation) · [`CiteInput`](schemas.md#citeinput) · [`ConfigOverrides`](schemas.md#configoverrides) · [`CreateOptions`](schemas.md#createoptions) · [`CreationStatus`](schemas.md#creationstatus) · [`Dashboard`](schemas.md#dashboard) · [`Decision`](schemas.md#decision) · [`DecisionRecord`](schemas.md#decisionrecord) · [`Edge`](schemas.md#edge) · [`EndTask`](schemas.md#endtask) · [`Engagement`](schemas.md#engagement) · [`EngagementInput`](schemas.md#engagementinput) · [`EngagementOption`](schemas.md#engagementoption) · [`EngagementSnapshot`](schemas.md#engagementsnapshot) · [`EventEnvelope`](schemas.md#eventenvelope) · [`Evidence`](schemas.md#evidence) · [`Execution`](schemas.md#execution) · [`Fact`](schemas.md#fact) · [`FieldError`](schemas.md#fielderror) · [`FileMeta`](schemas.md#filemeta) · [`FileUpload`](schemas.md#fileupload) · [`Finding`](schemas.md#finding) · [`Intent`](schemas.md#intent) · [`Message`](schemas.md#message) · [`ModelOption`](schemas.md#modeloption) · [`ModelParameters`](schemas.md#modelparameters) · [`ModelSnapshot`](schemas.md#modelsnapshot) · [`NewSession`](schemas.md#newsession) · [`NewTask`](schemas.md#newtask) · [`Node`](schemas.md#node) · [`NodeRecord`](schemas.md#noderecord) · [`Notification`](schemas.md#notification) · [`Parameters`](schemas.md#parameters) · [`Preferences`](schemas.md#preferences) · [`Preview`](schemas.md#preview) · [`Problem`](schemas.md#problem) · [`Provider`](schemas.md#provider) · [`ProviderModel`](schemas.md#providermodel) · [`ReadResult`](schemas.md#readresult) · [`ReportJob`](schemas.md#reportjob) · [`ResolvedConfig`](schemas.md#resolvedconfig) · [`ResourceRef`](schemas.md#resourceref) · [`RoleModels`](schemas.md#rolemodels) · [`RoleParameters`](schemas.md#roleparameters) · [`SendMessage`](schemas.md#sendmessage) · [`Session`](schemas.md#session) · [`SessionDetail`](schemas.md#sessiondetail) · [`SessionPolicy`](schemas.md#sessionpolicy) · [`Settings`](schemas.md#settings) · [`SeverityCounts`](schemas.md#severitycounts) · [`Task`](schemas.md#task) · [`TaskCounts`](schemas.md#taskcounts) · [`TaskDetail`](schemas.md#taskdetail) · [`Turn`](schemas.md#turn) · [`VerdictRecord`](schemas.md#verdictrecord)

<a id="activity"></a>

### Activity

任务活动

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `kind` | `string` | 是 | 枚举 task / node / approval / intent / evidence / finding / report / note | 记录类别 |
| `actor` | `string` | 是 | 字符 ≥ 1 | 来源展示名 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 脱敏内容 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `links` | [`ResourceRef[]`](schemas.md#resourceref) | 是 | — | 可跳转的关联记录 |

<a id="allocation"></a>

### Allocation

模型选择方案

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `mode` | `string` | 是 | 枚举 shared / separate | 统一模型或按模块分配 |
| `assignment` | [`Assignments`](schemas.md#assignments) | 是 | — | 保留非当前模式的备用方案 |
| `options` | [`Parameters`](schemas.md#parameters) | 是 | — | 按分配槽记录模型参数 |

<a id="approval"></a>

### Approval

审批详情与最新状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `approvalId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 审批请求编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 拓扑节点编号 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `engagementVersion` | `integer` | 是 | ≥ 1 | 发起时的业务授权版本 |
| `title` | `string` | 是 | 字符 ≥ 1 | 审批事项 |
| `initiator` | `string` | 是 | 字符 ≥ 1 | 发起模块 |
| `scope` | `string` | 是 | 字符 ≥ 1 | 操作范围 |
| `preview` | `string` | 是 | 字符 ≥ 1 | 脱敏预览 |
| `status` | `string` | 是 | 枚举 pending / approved / denied / expired / cancelled | 待审、批准、拒绝、过期或撤回 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `expiresAt` | `string (date-time)` | 是 | 正则 "Z$" | 决定截止时间 |
| `serverTime` | `string (date-time)` | 是 | 正则 "Z$" | 计算剩余时间的服务端基准 |
| `result` | `DecisionRecord / null` | 是 | — | 待审为空，终态给出来源与效果 |

<a id="assignments"></a>

### Assignments

模型分配与备用方案

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `shared` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 统一分配 |
| `pi` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | Pi 会话与调度模型 |
| `planner` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | Planner 规划模型 |
| `worker` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | Worker 默认模型 |

<a id="attachment"></a>

### Attachment

会话附件

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `attachmentId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话附件编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件信息 |
| `taskIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 任务编号列表 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="budget"></a>

### Budget

任务预算上限

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `workers` | `integer` | 是 | ≥ 1，≤ 8 | 任务并行 Worker 上限 |
| `turns` | `integer` | 是 | ≥ 3，≤ 1000 | 任务执行轮次额度 |
| `calls` | `integer` | 是 | ≥ 1，≤ 10000 | 工具调用额度，对应 toolCalls |

<a id="budgetbounds"></a>

### BudgetBounds

预算范围

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `min` | [`Budget`](schemas.md#budget) | 是 | — | 各预算下界 |
| `max` | [`Budget`](schemas.md#budget) | 是 | — | 各预算上界 |

<a id="budgetenvelope"></a>

### BudgetEnvelope

会话约定的每任务上限，各任务分别计量

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `maxTotalTurns` | `integer` | 是 | ≥ 1 | 每个任务可累计分配的轮次上限 |
| `maxTotalToolCalls` | `integer` | 是 | ≥ 1 | 每个任务可累计分配的工具调用上限 |
| `maxTopups` | `integer` | 是 | ≥ 0 | 单个任务的追加次数上限，0 表示禁止追加 |

<a id="budgetenvelopeinput"></a>

### BudgetEnvelopeInput

新会话的每任务预算边界，省略的子字段逐项取默认值

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `maxTotalTurns` | `integer` | 否 | 默认 45，≥ 1 | 每个任务可累计分配的轮次上限 |
| `maxTotalToolCalls` | `integer` | 否 | 默认 240，≥ 1 | 每个任务可累计分配的工具调用上限 |
| `maxTopups` | `integer` | 否 | 默认 2，≥ 0 | 单个任务的追加次数上限，0 表示禁止追加 |

<a id="budgetoverrides"></a>

### BudgetOverrides

按预算项覆盖，至少一项　至少 1 个字段

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `workers` | `integer` | 否 | ≥ 1，≤ 8 | 任务并行 Worker 上限 |
| `turns` | `integer` | 否 | ≥ 3，≤ 1000 | 任务执行轮次额度 |
| `calls` | `integer` | 否 | ≥ 1，≤ 10000 | 工具调用额度，对应 toolCalls |

<a id="budgetusage"></a>

### BudgetUsage

每任务独立同步的完整预算快照。可用量为已分配减已用再减预留。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `limits` | [`Budget`](schemas.md#budget) | 是 | — | 任务当前生效的并发及额度，turns、calls 分别与 allocatedTurns、allocatedToolCalls 一致 |
| `activeWorkers` | `integer` | 是 | ≥ 0，≤ 8 | 当前并发数 |
| `usedTurns` | `integer` | 是 | ≥ 0 | 累计已结算的任务轮次，与用户消息条数和 Token 数无关 |
| `usedCalls` | `integer` | 是 | ≥ 0 | 累计已结算的工具调用次数 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `allocatedTurns` | `integer` | 是 | ≥ 0 | 本任务累计分配的执行轮次，含追加 |
| `allocatedToolCalls` | `integer` | 是 | ≥ 0 | 本任务累计分配的工具调用，含追加 |
| `reservedTurns` | `integer` | 是 | ≥ 0 | 已预留且未结算的执行轮次 |
| `reservedCalls` | `integer` | 是 | ≥ 0 | 已预留且未结算的工具调用 |
| `topups` | `integer` | 是 | ≥ 0 | 本任务实际追加预算次数 |

<a id="citation"></a>

### Citation

知识引用快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 发送时绑定的修订号 |
| `title` | `string` | 是 | 字符 ≥ 1 | 引用时标题 |
| `latestRevision` | `integer` | 是 | ≥ 1 | 当前最新修订号 |
| `archived` | `boolean` | 是 | — | 当前是否归档 |
| `available` | `boolean` | 是 | — | 历史正文是否仍在 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 正文缺失原因 |

<a id="citeinput"></a>

### CiteInput

待发送的知识引用

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 选定的已保存修订号 |

<a id="configoverrides"></a>

### ConfigOverrides

首版仅允许创建时覆盖预算，禁止模型及参数覆盖

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `budget` | [`BudgetOverrides`](schemas.md#budgetoverrides) | 是 | 至少 1 个字段 | 至少填写一项任务初始预算 |

<a id="createoptions"></a>

### CreateOptions

创建任务所需选项

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagements` | [`EngagementOption[]`](schemas.md#engagementoption) | 是 | — | 含不可选授权及原因 |
| `models` | [`ModelOption[]`](schemas.md#modeloption) | 是 | — | 可展示模型 |
| `defaults` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 有效默认配置及其版本 |
| `bounds` | [`BudgetBounds`](schemas.md#budgetbounds) | 是 | — | 允许范围 |
| `kinds` | `string[]` | 是 | 每项 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 当前支持的任务类型 |

<a id="creationstatus"></a>

### CreationStatus

创建请求核对结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 创建请求编号 |
| `status` | `string` | 是 | 枚举 processing / created / not_created | 处理中、已创建或确定未创建 |
| `result` | `TaskDetail / null` | 是 | — | 仅 created 返回首次成功快照 |
| `retryAfterMs` | `integer / null` | 是 | ≥ 500 | 处理中再次查询前的等待毫秒数 |

<a id="dashboard"></a>

### Dashboard

工作台概览

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `tasks` | [`TaskCounts`](schemas.md#taskcounts) | 是 | — | 工作空间任务数 |
| `evidence` | `integer` | 是 | ≥ 0 | 证据总数 |
| `findings` | [`SeverityCounts`](schemas.md#severitycounts) | 是 | — | 安全发现分布 |
| `documents` | `integer` | 是 | ≥ 0 | 在用知识文档数 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待审批条数 |
| `todos` | `integer` | 是 | ≥ 0 | 待办总数 |
| `recentTasks` | [`Task[]`](schemas.md#task) | 是 | — | 最近任务，按更新时间倒序 |
| `recentSessions` | [`Session[]`](schemas.md#session) | 是 | — | 最近会话 |
| `asOf` | `string (date-time)` | 是 | 正则 "Z$" | 统计截至时间 |

<a id="decision"></a>

### Decision

审批提交内容

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `decision` | `string` | 是 | 枚举 approved / denied | 批准或拒绝 |
| `note` | `string` | 否 | 字符 ≥ 1，字符 ≤ 260 | 处理意见，省略表示无意见 |

<a id="decisionrecord"></a>

### DecisionRecord

已生效的处理结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `source` | `string` | 是 | 枚举 operator / timeout / withdrawn | 人工处理、超时或撤回 |
| `actor` | `string / null` | 是 | 字符 ≥ 1 | 处理人，自动变化可为空 |
| `decidedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `note` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 260 | 已提交的意见，未填为空 |
| `effect` | `string` | 是 | 字符 ≥ 1 | 对当前步骤的影响 |

<a id="edge"></a>

### Edge

节点连接

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `from` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 起点节点 |
| `to` | `string` | 是 | 字符 ≥ 1 | 终点节点 |
| `label` | `string` | 是 | 字符 ≥ 1 | 连接含义 |

<a id="endtask"></a>

### EndTask

提前结束说明

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reason` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 操作员补充说明，省略时记录主动结束 |

<a id="engagement"></a>

### Engagement

业务授权详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 授权名称 |
| `owner` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 字符 ≥ 1，字符 ≤ 2000 | 工作范围 |
| `exclusions` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 200 | 明确排除的内容 |
| `validFrom` | `string (date)` | 是 | — | 首个有效日 |
| `validTo` | `string (date)` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | 枚举 read_only / confirm_write | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | 枚举 scheduled / active / expiring / expired / disabled | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 不可用时的解释 |
| `taskIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 任务编号列表 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |

<a id="engagementinput"></a>

### EngagementInput

业务授权登记内容

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 授权名称 |
| `owner` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 字符 ≥ 1，字符 ≤ 2000 | 工作范围 |
| `exclusions` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 200 | 明确排除的内容 |
| `validFrom` | `string (date)` | 是 | — | 首个有效日 |
| `validTo` | `string (date)` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | 枚举 read_only / confirm_write | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 授权说明 |

<a id="engagementoption"></a>

### EngagementOption

创建时可选的授权

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `snapshot` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 授权版本和范围 |
| `usable` | `boolean` | 是 | — | 当前能否使用 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 不可用原因 |

<a id="engagementsnapshot"></a>

### EngagementSnapshot

业务授权版本快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 授权名称 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `validFrom` | `string (date)` | 是 | — | 首个有效日 |
| `validTo` | `string (date)` | 是 | — | 最后有效日 |
| `scope` | `string` | 是 | 字符 ≥ 1，字符 ≤ 2000 | 工作范围 |
| `exclusions` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 200 | 明确排除的内容 |
| `policy` | `string` | 是 | 枚举 read_only / confirm_write | 业务约束，仅读取或写入前确认 |

<a id="eventenvelope"></a>

### EventEnvelope

一帧 SSE data 的 JSON，按 type 精确区分

按 `type` 区分 30 种帧，见 [SSE 事件表](events.md#event-list)。每种帧的关联字段不可省略，具体类型可为固定 `null`。

<a id="evidence"></a>

### Evidence

证据元数据

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `evidenceId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 证据编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 拓扑节点编号 |
| `title` | `string` | 是 | 字符 ≥ 1 | 证据标题 |
| `type` | `string` | 是 | 枚举 snapshot / document / log / structured | 归档类型 |
| `source` | `string` | 是 | 字符 ≥ 1 | 来源说明 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件名、类型、大小、摘要 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 脱敏摘要 |
| `collectedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `findingIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 安全发现编号列表 |
| `starred` | `boolean` | 是 | — | 收藏标记 |
| `state` | `string` | 是 | 枚举 ready / unsupported / missing / expired | 预览可用状态 |
| `downloadable` | `boolean` | 是 | — | 是否有可供下载的归档副本 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="execution"></a>

### Execution

执行快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `task` | [`Task`](schemas.md#task) | 是 | — | 状态、阶段、进度及等待原因 |
| `nodes` | [`Node[]`](schemas.md#node) | 是 | — | 当前拓扑全部节点 |
| `edges` | [`Edge[]`](schemas.md#edge) | 是 | — | 节点间连接 |
| `budget` | [`BudgetUsage`](schemas.md#budgetusage) | 是 | — | 预算和累计消耗 |
| `intents` | `integer` | 是 | ≥ 0 | 意图数 |
| `facts` | `integer` | 是 | ≥ 0 | 事实数 |
| `evidence` | `integer` | 是 | ≥ 0 | 证据数 |
| `findings` | `integer` | 是 | ≥ 0 | 发现数 |
| `activity` | `integer` | 是 | ≥ 0 | 记录数 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="fact"></a>

### Fact

任务事实

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `factId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事实编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `title` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 标题 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 内容摘要 |
| `links` | [`ResourceRef[]`](schemas.md#resourceref) | 是 | — | 可跳转的关联记录 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `source` | `string` | 是 | 枚举 target_response / tool_output / third_party_intel / operator_input / inference | 事实来源类别 |
| `confidence` | `string` | 是 | 枚举 observed / inferred | 观测或推断 |
| `evidenceIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 证据编号列表 |

<a id="fielderror"></a>

### FieldError

单个错误字段

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `field` | `string` | 是 | 字符 ≥ 1 | 路径、查询、表单或 JSON 字段名 |
| `reason` | `string` | 是 | 字符 ≥ 1 | 修正建议 |

<a id="filemeta"></a>

### FileMeta

归档文件元数据

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 255 | 展示文件名 |
| `mediaType` | `string` | 是 | 字符 ≥ 1 | 原内容类型 |
| `bytes` | `integer` | 是 | ≥ 0 | 文件长度，单位字节 |
| `sha256` | `string` | 是 | 正则 "^[a-f0-9]{64}$" | 原始文件的摘要，小写十六进制 |

<a id="fileupload"></a>

### FileUpload

会话上传表单

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `file` | `string (binary)` | 是 | — | 单个原文件，1 字节至 20 MiB，保留原文件名 |

<a id="finding"></a>

### Finding

发现详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `findingId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 安全发现编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `title` | `string` | 是 | 字符 ≥ 1 | 发现标题 |
| `severity` | `string` | 是 | 枚举 info / low / medium / high / critical | 严重程度 |
| `status` | `string` | 是 | 枚举 candidate / verified / rejected | 待验证、已验证或已驳回 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 脱敏说明 |
| `advice` | `string` | 是 | 字符 ≥ 1 | 建议 |
| `evidenceIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 证据编号列表 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `history` | [`VerdictRecord[]`](schemas.md#verdictrecord) | 是 | — | 已提交的复核，最新在前 |
| `staleReportIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 报告编号列表 |

<a id="intent"></a>

### Intent

规划意图

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `intentId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行意图编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `title` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 标题 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 内容摘要 |
| `links` | [`ResourceRef[]`](schemas.md#resourceref) | 是 | — | 可跳转的关联记录 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `status` | `string` | 是 | 枚举 pending / ready / running / done / blocked / exhausted / failed / cancelled | 规划状态 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 阻塞或终止原因 |
| `dependsOn` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 执行意图编号列表 |

<a id="message"></a>

### Message

已保存的会话消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `messageId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 消息编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| `sequence` | `integer` | 是 | ≥ 1 | 会话内递增的消息顺序 |
| `role` | `string` | 是 | 枚举 user / assistant / system | 发送方 |
| `text` | `string` | 是 | 字符 ≥ 0 | 当前完整内容，可含保留的半条回复 |
| `state` | `string` | 是 | 枚举 streaming / complete / stopped / interrupted / failed | 消息状态 |
| `lastIndex` | `integer` | 是 | ≥ 0 | 最后保存的增量位置，尚无增量为 0 |
| `replyTo` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 原消息编号 |
| `citations` | [`Citation[]`](schemas.md#citation) | 是 | — | 引用时快照及当前可用性 |
| `attachmentIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 会话附件编号列表 |
| `links` | [`ResourceRef[]`](schemas.md#resourceref) | 是 | — | 关联记录 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="modeloption"></a>

### ModelOption

可选模型

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `providerId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型服务商编号 |
| `modelId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型配置编号 |
| `label` | `string` | 是 | 字符 ≥ 1 | 显示名 |
| `available` | `boolean` | 是 | — | 是否可选 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 不可用原因 |

<a id="modelparameters"></a>

### ModelParameters

模型生成参数

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `temperature` | `number` | 是 | ≥ 0，≤ 1 | 采样温度 |
| `maxTokens` | `integer` | 是 | ≥ 128，≤ 131072 | 单次输出上限，单位 token |

<a id="modelsnapshot"></a>

### ModelSnapshot

任务创建或重新分配时的显示信息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `providerId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型服务商编号 |
| `modelId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型配置编号 |
| `providerName` | `string` | 是 | 字符 ≥ 1 | 当时的服务商名 |
| `modelName` | `string` | 是 | 字符 ≥ 1 | 当时的模型名 |

<a id="newsession"></a>

### NewSession

新建空会话

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 否 | 默认 "新会话"，字符 ≥ 1，字符 ≤ 60 | 省略时使用默认标题 |
| `approvalMode` | `string` | 否 | 默认 "human"，枚举 human | Web 首版仅允许 human，不支持的历史策略值返回 422 POLICY_UNSUPPORTED |
| `loopMode` | `string` | 否 | 默认 "single"，枚举 single | Web 首版仅允许 single，不支持的历史策略值返回 422 POLICY_UNSUPPORTED |
| `maxLoopIterations` | `integer` | 否 | 默认 8，≥ 1，≤ 100 | 一次外层目标允许的最大内部循环次数 |
| `budgetEnvelope` | [`BudgetEnvelopeInput`](schemas.md#budgetenvelopeinput) | 否 | 默认 {"maxTotalTurns":45,"maxTotalToolCalls":240,"maxTopups":2} | 省略整体或子字段时应用默认值 |

<a id="newtask"></a>

### NewTask

任务创建确认

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 创建请求编号 |
| `sessionId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 已有会话编号，显式 null 表示同时新建会话 |
| `sourceMessageId` | `string` | 否 | 字符 ≥ 1，字符 ≤ 128 | 由已有会话内的用户消息发起时传入 |
| `attachmentIds` | `string[]` | 是 | 元素唯一，每项 字符 ≥ 1，字符 ≤ 128 | 同一会话可跨任务复用的附件编号。新建会话时为空数组 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 任务名称 |
| `objective` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 目标，去除首尾空白后计长 |
| `kind` | `string` | 是 | 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 任务类型 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `engagementVersion` | `integer` | 是 | ≥ 1 | 确认时的有效授权版本 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |
| `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | — | 仅允许 budget。省略时继承全部默认值。额外的 models 或 parameters 返回 422 VALIDATION_FAILED |

<a id="node"></a>

### Node

AI 执行节点

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `role` | `string` | 是 | 枚举 pi / planner / worker | 节点类型 |
| `label` | `string` | 是 | 字符 ≥ 1 | 展示名 |
| `modelId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型配置编号 |
| `assignment` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 当前分工 |
| `status` | `string` | 是 | 枚举 idle / queued / running / waiting / paused / completed / failed / cancelled | 节点状态 |
| `waitReason` | `string / null` | 是 | 字符 ≥ 1 | 无等待时为空 |
| `approvalId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 可定位的待审请求 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |

<a id="noderecord"></a>

### NodeRecord

只读节点消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `sequence` | `integer` | 是 | ≥ 1 | 任务内执行顺序，跨节点可比较 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sender` | `string` | 是 | 字符 ≥ 1 | 发出方展示名 |
| `receiver` | `string` | 是 | 字符 ≥ 1 | 接收方展示名 |
| `kind` | `string` | 是 | 枚举 assignment / progress / feedback / approval / result / error | 分工、进度、反馈、审批、返回、异常 |
| `summary` | `string` | 是 | 字符 ≥ 1 | 展示用执行摘要 |
| `links` | [`ResourceRef[]`](schemas.md#resourceref) | 是 | — | 可跳转的关联记录 |

<a id="notification"></a>

### Notification

通知条目

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 通知编号 |
| `kind` | `string` | 是 | 枚举 approval / finding / expiry | 审批、发现或业务授权到期 |
| `title` | `string` | 是 | 字符 ≥ 1 | 通知标题 |
| `target` | [`ResourceRef`](schemas.md#resourceref) | 是 | — | 关联详情入口 |
| `read` | `boolean` | 是 | — | 是否已读 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="parameters"></a>

### Parameters

统一与分模块生成参数

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `shared` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | 统一参数 |
| `pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Pi 参数 |
| `planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Planner 参数 |
| `worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Worker 参数 |

<a id="preferences"></a>

### Preferences

界面及通知偏好

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `start` | `string` | 是 | 枚举 dash / sessions / tasks / access / reviews / library / issues / wiki / reports / settings | 启动时显示的一级页面 |
| `motion` | `boolean` | 是 | — | 界面动效 |
| `chatOpen` | `boolean` | 是 | — | 宽屏默认展开对话 |
| `recents` | `boolean` | 是 | — | 显示最近访问 |
| `shortcut` | `string` | 是 | 枚举 enter / ctrl | Enter 或 Ctrl/Command + Enter 发送 |
| `notifyReview` | `boolean` | 是 | — | 待审批通知 |
| `notifyIssue` | `boolean` | 是 | — | 发现复核通知 |
| `notifyExpiry` | `boolean` | 是 | — | 业务授权剩余 7 日内提醒 |
| `badge` | `boolean` | 是 | — | 显示未读角标 |

<a id="preview"></a>

### Preview

脱敏预览

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `state` | `string` | 是 | 枚举 ready / unsupported / missing / expired | 可预览、格式不支持、来源缺失、已失效 |
| `text` | `string / null` | 是 | 字符 ≥ 1 | 仅 ready 时提供文字，其他状态为 null |
| `truncated` | `boolean` | 是 | — | 是否截断 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 不可预览时的可展示原因 |

<a id="problem"></a>

### Problem

所有非成功响应使用的错误结构

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `code` | `string` | 是 | 字符 ≥ 1 | 稳定业务错误码，见通用约定 |
| `message` | `string` | 是 | 字符 ≥ 1 | 可展示的脱敏说明 |
| `requestId` | `string` | 是 | 字符 ≥ 1 | 对应请求的跟踪编号 |
| `retryable` | `boolean` | 是 | — | 是否允许在原条件下重试 |
| `fields` | [`FieldError[]`](schemas.md#fielderror) | 否 | — | 各字段错误 |
| `currentVersion` | `integer` | 否 | ≥ 1 | 冲突时的当前版本 |
| `currentApproval` | [`Approval`](schemas.md#approval) | 否 | — | 审批冲突时必返的生效记录，包括撤回和过期 |
| `latestReportVersion` | `integer` | 否 | ≥ 1 | 仍可使用的报告版本 |
| `activeTurnId` | `string` | 否 | 字符 ≥ 1，字符 ≤ 128 | 会话已有回复时返回 |

<a id="provider"></a>

### Provider

服务商配置

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `providerId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型服务商编号 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 服务商名称，全局唯一 |
| `protocol` | `string` | 是 | 枚举 openai_compatible / openai_responses / anthropic_messages / ollama | 请求协议类型 |
| `endpoint` | `string (uri)` | 是 | 字符 ≥ 1，字符 ≤ 512，正则 "^https?://[^?#@]+$" | HTTP(S) 基础地址，不带账号、查询串或片段 |
| `credentialRef` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 已有模型凭据的引用名，无需配置时为 null |
| `enabled` | `boolean` | 是 | — | 是否启用服务商 |
| `models` | [`ProviderModel[]`](schemas.md#providermodel) | 是 | 项数 ≥ 1 | 完整模型列表，至少一个，移除前先看影响 |

<a id="providermodel"></a>

### ProviderModel

服务商下的模型

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `modelId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 模型配置编号 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 展示名，同服务商内唯一 |
| `remoteName` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128，正则 "^\\S+$" | 上游模型标识，同服务商内唯一 |
| `enabled` | `boolean` | 是 | — | 能否用于新分配 |

<a id="readresult"></a>

### ReadResult

已读结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 通知编号列表 |
| `unreadCount` | `integer` | 是 | ≥ 0 | 剩余未读总数 |

<a id="reportjob"></a>

### ReportJob

报告生成状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `jobId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 生成作业编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `reportId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 报告编号 |
| `status` | `string` | 是 | 枚举 queued / running / succeeded / failed | 排队、生成中、已完成或失败 |
| `version` | `integer / null` | 是 | ≥ 1 | 本次成功的版本，其他状态为空 |
| `previousVersion` | `integer / null` | 是 | ≥ 1 | 提交前最近成功的版本 |
| `retryable` | `boolean` | 是 | — | 失败后能否新建作业 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 失败原因 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 状态更新时间 |

<a id="resolvedconfig"></a>

### ResolvedConfig

生效的任务配置

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 任务采用的默认配置版本 |
| `modelSnapshots` | [`ModelSnapshot[]`](schemas.md#modelsnapshot) | 是 | — | 按所用模型编号去重，服务商移除后仍可回看 |
| `source` | `string` | 是 | 枚举 inherited / custom | inherited 表示继承，custom 仅表示自定义预算，模型与参数只读 |
| `models` | [`RoleModels`](schemas.md#rolemodels) | 是 | — | 解析后的分配 |
| `parameters` | [`RoleParameters`](schemas.md#roleparameters) | 是 | — | 生成参数 |
| `budget` | [`Budget`](schemas.md#budget) | 是 | — | 任务创建时生效的初始预算 |
| `unavailableModelIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 当前不可用的模型，空数组表示全部可用 |

<a id="resourceref"></a>

### ResourceRef

可定位的关联记录

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `type` | `string` | 是 | 枚举 task / engagement / approval / intent / evidence / fact / finding / document / message / node / report / attachment | 资源种类 |
| `id` | `string` | 是 | 字符 ≥ 1 | 对应种类的稳定编号 |
| `label` | `string` | 是 | 字符 ≥ 1 | 显示名 |
| `taskId` | `string` | 否 | 字符 ≥ 1，字符 ≤ 128 | 记录归属的任务 |
| `revision` | `integer` | 否 | ≥ 1 | 文档引用的固定修订号 |

<a id="rolemodels"></a>

### RoleModels

三类 AI 模块的模型分配

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `pi` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | Pi 会话与调度模型 |
| `planner` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | Planner 规划模型 |
| `worker` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | Worker 默认模型 |

<a id="roleparameters"></a>

### RoleParameters

实际使用的各模块参数

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Pi 参数 |
| `planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Planner 参数 |
| `worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Worker 参数 |

<a id="sendmessage"></a>

### SendMessage

发送消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| `text` | `string` | 是 | 字符 ≥ 1，字符 ≤ 1800 | 去除首尾空白后的用户消息 |
| `replyTo` | `string` | 否 | 字符 ≥ 1，字符 ≤ 128 | 同会话、相同目标的原消息编号 |
| `citations` | [`CiteInput[]`](schemas.md#citeinput) | 否 | 默认 []，项数 ≤ 0 | 知识引用暂缓，首版省略或传空数组 |
| `attachmentIds` | `string[]` | 否 | 默认 []，元素唯一，每项 字符 ≥ 1，字符 ≤ 128 | 当前会话的附件，编号不可重复 |

<a id="session"></a>

### Session

会话摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `title` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 会话标题 |
| `state` | `string` | 是 | 枚举 open / archived | 正常或归档 |
| `pinned` | `boolean` | 是 | — | 是否置顶 |
| `activeTaskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | Pi 关注的任务编号，独立于浏览位置和消息收件目标 |
| `taskIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 任务编号列表 |
| `lastActivityAt` | `string (date-time)` | 是 | 正则 "Z$" | 最后活动时间 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `approvalMode` | `string` | 是 | 枚举 human / self-approve | 实际审批模式，兼容已有会话 |
| `loopMode` | `string` | 是 | 枚举 single / autonomous | 实际循环模式，兼容已有会话 |
| `maxLoopIterations` | `integer` | 是 | ≥ 1，≤ 100 | 一次外层目标允许的最大内部循环次数 |
| `budgetEnvelope` | [`BudgetEnvelope`](schemas.md#budgetenvelope) | 是 | — | 会话中每个任务独立适用的上限 |

<a id="sessiondetail"></a>

### SessionDetail

会话详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `session` | [`Session`](schemas.md#session) | 是 | — | 会话及 Pi 关注任务 |
| `tasks` | [`Task[]`](schemas.md#task) | 是 | — | 同会话任务摘要 |
| `activeTurn` | `Turn / null` | 是 | — | 尚未结束的回复，无则为空 |
| `attachmentCount` | `integer` | 是 | ≥ 0 | 附件总数 |

<a id="sessionpolicy"></a>

### SessionPolicy

关联会话当前策略的只读视图，字段与 Session 同名

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `approvalMode` | `string` | 是 | 枚举 human / self-approve | 实际审批模式，兼容已有会话 |
| `loopMode` | `string` | 是 | 枚举 single / autonomous | 实际循环模式，兼容已有会话 |
| `maxLoopIterations` | `integer` | 是 | ≥ 1，≤ 100 | 一次外层目标允许的最大内部循环次数 |
| `budgetEnvelope` | [`BudgetEnvelope`](schemas.md#budgetenvelope) | 是 | — | 会话中每个任务独立适用的上限 |

<a id="settings"></a>

### Settings

设置快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | [`Provider[]`](schemas.md#provider) | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 保存时间 |

<a id="severitycounts"></a>

### SeverityCounts

各等级统计

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `info` | `integer` | 是 | ≥ 0 | info 级别条数 |
| `low` | `integer` | 是 | ≥ 0 | low 级别条数 |
| `medium` | `integer` | 是 | ≥ 0 | medium 级别条数 |
| `high` | `integer` | 是 | ≥ 0 | high 级别条数 |
| `critical` | `integer` | 是 | ≥ 0 | critical 级别条数 |

<a id="task"></a>

### Task

任务摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `engagementName` | `string` | 是 | 字符 ≥ 1 | 关联授权名称 |
| `pendingApprovalIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 字符 ≥ 1 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 字符 ≥ 1 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 任务名称 |
| `kind` | `string` | 是 | 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 任务类型 |
| `status` | `string` | 是 | 枚举 draft / active / paused / closing / completed / failed / cancelled | 生命周期状态 |
| `progress` | `integer` | 是 | ≥ 0，≤ 100 | 完成百分比 |
| `phase` | `string` | 是 | 字符 ≥ 1 | 当前阶段 |
| `waitReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待审数，独立于任务主状态 |
| `actions` | `string[]` | 是 | 每项 枚举 start / pause / resume / end | 当前允许的操作，首版仅 start、pause、resume、end，终态为空数组 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 最近变更时间 |

<a id="taskcounts"></a>

### TaskCounts

全工作空间任务统计

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `all` | `integer` | 是 | ≥ 0 | 总数 |
| `draft` | `integer` | 是 | ≥ 0 | 状态为 draft 的数量 |
| `active` | `integer` | 是 | ≥ 0 | 状态为 active 的数量 |
| `paused` | `integer` | 是 | ≥ 0 | 状态为 paused 的数量 |
| `closing` | `integer` | 是 | ≥ 0 | 状态为 closing 的数量 |
| `completed` | `integer` | 是 | ≥ 0 | 状态为 completed 的数量 |
| `failed` | `integer` | 是 | ≥ 0 | 状态为 failed 的数量 |
| `cancelled` | `integer` | 是 | ≥ 0 | 状态为 cancelled 的数量 |
| `pendingApproval` | `integer` | 是 | ≥ 0 | 含待审的任务数量 |

<a id="taskdetail"></a>

### TaskDetail

完整任务快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 会话附件编号列表 |
| `sourceMessageId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 来源消息，独立创建为空 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `endedAt` | `string (date-time) / null` | 是 | 正则 "Z$" | 结束时间，未结束为空 |
| `endReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 提前结束或失败的原因 |
| `sessionPolicy` | [`SessionPolicy`](schemas.md#sessionpolicy) | 是 | — | 所属会话当前的策略视图，服务端填充 |

<a id="turn"></a>

### Turn

单次 Pi 回复

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 一次外层用户请求的稳定编号，区别于内部轮次 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| `userMessageId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 原问题编号，重试保持不变 |
| `assistantMessageId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 本次回复预留的编号 |
| `attempt` | `integer` | 是 | ≥ 1 | 从 1 开始计数 |
| `status` | `string` | 是 | 枚举 queued / streaming / completed / stopped / interrupted / failed | 回复状态 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 停止、中断或失败原因 |
| `retryable` | `boolean` | 是 | — | 能否再次生成 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="verdictrecord"></a>

### VerdictRecord

已生效的复核

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `status` | `string` | 是 | 枚举 verified / rejected | 验证通过或驳回 |
| `note` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 必填复核依据，不能仅为空白 |
| `evidenceIds` | `string[]` | 是 | 项数 ≥ 1，元素唯一，每项 字符 ≥ 1，字符 ≤ 128 | 同任务已归档证据，至少一项 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `actor` | `string` | 是 | 字符 ≥ 1 | 处理人展示名 |
| `reviewedAt` | `string (date-time)` | 是 | 正则 "Z$" | 提交时间 |

## 分页

[`ApprovalPage`](schemas.md#approvalpage) · [`AttachmentPage`](schemas.md#attachmentpage) · [`MessagePage`](schemas.md#messagepage) · [`NodeRecordPage`](schemas.md#noderecordpage) · [`NotificationPage`](schemas.md#notificationpage) · [`SessionPage`](schemas.md#sessionpage) · [`TaskPage`](schemas.md#taskpage)

<a id="approvalpage"></a>

### ApprovalPage

分页结果 · 审批详情与最新状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Approval[]`](schemas.md#approval) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

<a id="attachmentpage"></a>

### AttachmentPage

分页结果 · 会话附件

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Attachment[]`](schemas.md#attachment) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

<a id="messagepage"></a>

### MessagePage

分页结果 · 已保存的会话消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Message[]`](schemas.md#message) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

<a id="noderecordpage"></a>

### NodeRecordPage

分页结果 · 只读节点消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`NodeRecord[]`](schemas.md#noderecord) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

<a id="notificationpage"></a>

### NotificationPage

分页结果 · 通知条目

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Notification[]`](schemas.md#notification) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |
| `unreadCount` | `integer` | 是 | ≥ 0 | 全部未读总数，独立于当前分页和条件 |

<a id="sessionpage"></a>

### SessionPage

分页结果 · 会话摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Session[]`](schemas.md#session) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

<a id="taskpage"></a>

### TaskPage

分页结果 · 任务摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Task[]`](schemas.md#task) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |
| `counts` | [`TaskCounts`](schemas.md#taskcounts) | 是 | — | 不随查询条件、游标变化 |

## 事件帧与载荷

[`ActivityCreatedEvent`](schemas.md#activitycreatedevent) · [`ApprovalDecidedEvent`](schemas.md#approvaldecidedevent) · [`ApprovalRequestedEvent`](schemas.md#approvalrequestedevent) · [`AssistantDeltaEvent`](schemas.md#assistantdeltaevent) · [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) · [`AssistantMessageEvent`](schemas.md#assistantmessageevent) · [`AttachmentUpdatedEvent`](schemas.md#attachmentupdatedevent) · [`BudgetUpdatedEvent`](schemas.md#budgetupdatedevent) · [`EngagementUpdatedEvent`](schemas.md#engagementupdatedevent) · [`EvidenceCreatedEvent`](schemas.md#evidencecreatedevent) · [`ExecutionMessageEvent`](schemas.md#executionmessageevent) · [`ExecutionNodeUpdatedEvent`](schemas.md#executionnodeupdatedevent) · [`FactCreatedEvent`](schemas.md#factcreatedevent) · [`FindingUpdatedEvent`](schemas.md#findingupdatedevent) · [`IntentUpdatedEvent`](schemas.md#intentupdatedevent) · [`KnowledgeUpdatedEvent`](schemas.md#knowledgeupdatedevent) · [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata) · [`LoopFinishedEvent`](schemas.md#loopfinishedevent) · [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) · [`NotificationCreatedEvent`](schemas.md#notificationcreatedevent) · [`NotificationReadEvent`](schemas.md#notificationreadevent) · [`ReportUpdatedEvent`](schemas.md#reportupdatedevent) · [`SessionFocusChangedEvent`](schemas.md#sessionfocuschangedevent) · [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) · [`SessionTaskBoundEvent`](schemas.md#sessiontaskboundevent) · [`SessionUpdatedEvent`](schemas.md#sessionupdatedevent) · [`SettingsUpdatedEvent`](schemas.md#settingsupdatedevent) · [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata) · [`StreamResetEvent`](schemas.md#streamresetevent) · [`StreamResetEventData`](schemas.md#streamreseteventdata) · [`TaskUpdatedEvent`](schemas.md#taskupdatedevent) · [`ToolFinishedEvent`](schemas.md#toolfinishedevent) · [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) · [`ToolStartedEvent`](schemas.md#toolstartedevent) · [`ToolStartedEventData`](schemas.md#toolstartedeventdata) · [`TurnFinishedEvent`](schemas.md#turnfinishedevent) · [`TurnStartedEvent`](schemas.md#turnstartedevent) · [`UserMessageEvent`](schemas.md#usermessageevent)

<a id="activitycreatedevent"></a>

### ActivityCreatedEvent

**MUST**　activity.created · 追加任务活动，按载荷中的记录编号去重。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 activity.created | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Activity`](schemas.md#activity) | 是 | — | 追加任务活动，按载荷中的记录编号去重。 |

<a id="approvaldecidedevent"></a>

### ApprovalDecidedEvent

**MUST**　approval.decided · 同步已批准、已拒绝、过期或撤回，关闭旧确认框。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 approval.decided | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`Approval`](schemas.md#approval) | 是 | — | 同步已批准、已拒绝、过期或撤回，关闭旧确认框。 |

<a id="approvalrequestedevent"></a>

### ApprovalRequestedEvent

**MUST**　approval.requested · 显示待审，刷新节点与待办总数。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 approval.requested | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`Approval`](schemas.md#approval) | 是 | — | 显示待审，刷新节点与待办总数。 |

<a id="assistantdeltaevent"></a>

### AssistantDeltaEvent

**MUST**　assistant.delta · 按消息编号和 index 追加内容，从 1 连续增长。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 assistant.delta | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) | 是 | — | 按消息编号和 index 追加内容，从 1 连续增长。 |

<a id="assistantdeltaeventdata"></a>

### AssistantDeltaEventData

assistant.delta 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `messageId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 消息编号 |
| `index` | `integer` | 是 | ≥ 1 | 该消息内增量序号 |
| `text` | `string` | 是 | 字符 ≥ 1 | 新增文本片段 |

<a id="assistantmessageevent"></a>

### AssistantMessageEvent

**MUST**　assistant.message · 用完整消息替换临时正文，保留引用。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 assistant.message | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Message`](schemas.md#message) | 是 | — | 用完整消息替换临时正文，保留引用。 |

<a id="attachmentupdatedevent"></a>

### AttachmentUpdatedEvent

**MUST**　attachment.updated · 更新文件清单和绑定任务。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 attachment.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Attachment`](schemas.md#attachment) | 是 | — | 更新文件清单和绑定任务。 |

<a id="budgetupdatedevent"></a>

### BudgetUpdatedEvent

**MUST**　budget.updated · 同步用量，保留已结束的历史记录。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 budget.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`BudgetUsage`](schemas.md#budgetusage) | 是 | — | 同步用量，保留已结束的历史记录。 |

<a id="engagementupdatedevent"></a>

### EngagementUpdatedEvent

**RESERVED**　engagement.updated · 刷新授权选项和待办，保留历史任务快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 engagement.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Engagement`](schemas.md#engagement) | 是 | — | 刷新授权选项和待办，保留历史任务快照。 |

<a id="evidencecreatedevent"></a>

### EvidenceCreatedEvent

**RESERVED**　evidence.created · 更新归档清单和计数。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 evidence.created | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`Evidence`](schemas.md#evidence) | 是 | — | 更新归档清单和计数。 |

<a id="executionmessageevent"></a>

### ExecutionMessageEvent

**MUST**　execution.message · 按执行顺序合入只读窗口，内外 eventId 相同。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 execution.message | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`NodeRecord`](schemas.md#noderecord) | 是 | — | 按执行顺序合入只读窗口，内外 eventId 相同。 |

<a id="executionnodeupdatedevent"></a>

### ExecutionNodeUpdatedEvent

**MUST**　execution.node_updated · 按节点版本更新状态，未知节点重取拓扑。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 execution.node_updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`Node`](schemas.md#node) | 是 | — | 按节点版本更新状态，未知节点重取拓扑。 |

<a id="factcreatedevent"></a>

### FactCreatedEvent

**MUST**　fact.created · 补充事实并刷新统计。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 fact.created | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`Fact`](schemas.md#fact) | 是 | — | 补充事实并刷新统计。 |

<a id="findingupdatedevent"></a>

### FindingUpdatedEvent

**RESERVED**　finding.updated · 刷新复核与受影响的报告。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 finding.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Finding`](schemas.md#finding) | 是 | — | 刷新复核与受影响的报告。 |

<a id="intentupdatedevent"></a>

### IntentUpdatedEvent

**MUST**　intent.updated · 更新意图、依赖与阻塞说明。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 intent.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 执行节点编号 |
| `payload` | [`Intent`](schemas.md#intent) | 是 | — | 更新意图、依赖与阻塞说明。 |

<a id="knowledgeupdatedevent"></a>

### KnowledgeUpdatedEvent

**RESERVED**　knowledge.updated · 刷新知识列表，历史引用仍使用原修订号。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 knowledge.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata) | 是 | — | 刷新知识列表，历史引用仍使用原修订号。 |

<a id="knowledgeupdatedeventdata"></a>

### KnowledgeUpdatedEventData

knowledge.updated 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 最新文档修订号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `archived` | `boolean` | 是 | — | 是否归档 |

<a id="loopfinishedevent"></a>

### LoopFinishedEvent

**MUST**　loop.finished · 本轮调度收尾，核对关联任务快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 loop.finished | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) | 是 | — | 本轮调度收尾，核对关联任务快照。 |

<a id="loopfinishedeventdata"></a>

### LoopFinishedEventData

loop.finished 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `status` | `string` | 是 | 枚举 completed / failed / cancelled / blocked / max-iterations / aborted | 调度终态 |
| `iterations` | `integer` | 是 | ≥ 0 | 实际迭代次数 |
| `reason` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 收尾原因 |

<a id="notificationcreatedevent"></a>

### NotificationCreatedEvent

**RESERVED**　notification.created · 更新通知与角标。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 notification.created | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Notification`](schemas.md#notification) | 是 | — | 更新通知与角标。 |

<a id="notificationreadevent"></a>

### NotificationReadEvent

**RESERVED**　notification.read · 合并已读结果并更新未读总数。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 notification.read | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ReadResult`](schemas.md#readresult) | 是 | — | 合并已读结果并更新未读总数。 |

<a id="reportupdatedevent"></a>

### ReportUpdatedEvent

**RESERVED**　report.updated · 同步作业状态，成功后按版本读取快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 report.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ReportJob`](schemas.md#reportjob) | 是 | — | 同步作业状态，成功后按版本读取快照。 |

<a id="sessionfocuschangedevent"></a>

### SessionFocusChangedEvent

**MUST**　session.focus_changed · 只更新 Pi 的关注标记，不改变浏览或发送目标。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 session.focus_changed | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) | 是 | — | 只更新 Pi 的关注标记，不改变浏览或发送目标。 |

<a id="sessionfocuschangedeventdata"></a>

### SessionFocusChangedEventData

session.focus_changed 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `activeTaskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | Pi 当前关注的关联任务，可为空 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

<a id="sessiontaskboundevent"></a>

### SessionTaskBoundEvent

**MUST**　session.task_bound · 合并关联任务，刷新会话内可选对象。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 session.task_bound | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Task`](schemas.md#task) | 是 | — | 合并关联任务，刷新会话内可选对象。 |

<a id="sessionupdatedevent"></a>

### SessionUpdatedEvent

**MUST**　session.updated · 刷新标题、置顶、归档和任务清单。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 session.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Session`](schemas.md#session) | 是 | — | 刷新标题、置顶、归档和任务清单。 |

<a id="settingsupdatedevent"></a>

### SettingsUpdatedEvent

**RESERVED**　settings.updated · 重新读取设置和创建选项，保留未提交内容。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 settings.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata) | 是 | — | 重新读取设置和创建选项，保留未提交内容。 |

<a id="settingsupdatedeventdata"></a>

### SettingsUpdatedEventData

settings.updated 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |

<a id="streamresetevent"></a>

### StreamResetEvent

**MUST**　stream.reset · 游标过期或不可识别，关闭连接并重新读取快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 stream.reset | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`StreamResetEventData`](schemas.md#streamreseteventdata) | 是 | — | 游标过期或不可识别，关闭连接并重新读取快照。 |

<a id="streamreseteventdata"></a>

### StreamResetEventData

stream.reset 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reason` | `string` | 是 | 枚举 expired / unknown / gap | 超出保留窗口、未知游标或记录缺失 |

<a id="taskupdatedevent"></a>

### TaskUpdatedEvent

**MUST**　task.updated · 更新列表、详情、阶段和可用操作。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 task.updated | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Task`](schemas.md#task) | 是 | — | 更新列表、详情、阶段和可用操作。 |

<a id="toolfinishedevent"></a>

### ToolFinishedEvent

**MUST**　tool.finished · 按 stepId 更新结果摘要。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 tool.finished | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) | 是 | — | 按 stepId 更新结果摘要。 |

<a id="toolfinishedeventdata"></a>

### ToolFinishedEventData

tool.finished 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `stepId` | `string` | 是 | 字符 ≥ 1 | 同一轮调用的关联编号 |
| `label` | `string` | 是 | 字符 ≥ 1 | 展示名 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 可展示阶段摘要 |
| `success` | `boolean` | 是 | — | 是否成功 |

<a id="toolstartedevent"></a>

### ToolStartedEvent

**MUST**　tool.started · 显示当前步骤与等待原因。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 tool.started | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ToolStartedEventData`](schemas.md#toolstartedeventdata) | 是 | — | 显示当前步骤与等待原因。 |

<a id="toolstartedeventdata"></a>

### ToolStartedEventData

tool.started 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `stepId` | `string` | 是 | 字符 ≥ 1 | 同一轮调用的关联编号 |
| `label` | `string` | 是 | 字符 ≥ 1 | 展示名 |
| `summary` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 可展示阶段摘要 |

<a id="turnfinishedevent"></a>

### TurnFinishedEvent

**MUST**　turn.finished · 设置结束状态并开放后续输入。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 turn.finished | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Turn`](schemas.md#turn) | 是 | — | 设置结束状态并开放后续输入。 |

<a id="turnstartedevent"></a>

### TurnStartedEvent

**MUST**　turn.started · 创建或恢复回复气泡，按轮次定位。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 turn.started | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Turn`](schemas.md#turn) | 是 | — | 创建或恢复回复气泡，按轮次定位。 |

<a id="usermessageevent"></a>

### UserMessageEvent

**MUST**　user.message · 以服务端编号替换用户消息占位。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 事件编号 |
| `type` | `string` | 是 | 固定 user.message | 与 SSE event 行完全一致 |
| `occurredAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属会话编号 |
| `taskId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Message`](schemas.md#message) | 是 | — | 以服务端编号替换用户消息占位。 |
