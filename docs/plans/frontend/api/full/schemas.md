# 请求与响应字段字典

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

对象名称与 OpenAPI 的 components.schemas 对应。必填表示键必须存在，允许 null 的字段已单列类型。对象仅接受列出的字段。数组未注明最少数量时可为空。编号在各自类型范围内稳定，示例取值见对应接口。

**共享对象与业务数据**　[`Activity`](schemas.md#activity) · [`Allocation`](schemas.md#allocation) · [`Approval`](schemas.md#approval) · [`ArchiveFlag`](schemas.md#archiveflag) · [`Assignments`](schemas.md#assignments) · [`Attachment`](schemas.md#attachment) · [`Bookmark`](schemas.md#bookmark) · [`Budget`](schemas.md#budget) · [`BudgetBounds`](schemas.md#budgetbounds) · [`BudgetOverrides`](schemas.md#budgetoverrides) · [`BudgetUsage`](schemas.md#budgetusage) · [`Category`](schemas.md#category) · [`CategoryInput`](schemas.md#categoryinput) · [`Citation`](schemas.md#citation) · [`CiteInput`](schemas.md#citeinput) · [`ConfigOverrides`](schemas.md#configoverrides) · [`CreateOptions`](schemas.md#createoptions) · [`CreationStatus`](schemas.md#creationstatus) · [`DailyPoint`](schemas.md#dailypoint) · [`Dashboard`](schemas.md#dashboard) · [`Decision`](schemas.md#decision) · [`DecisionRecord`](schemas.md#decisionrecord) · [`Document`](schemas.md#document) · [`DocumentInput`](schemas.md#documentinput) · [`DocumentSource`](schemas.md#documentsource) · [`Edge`](schemas.md#edge) · [`EditSession`](schemas.md#editsession) · [`Enabled`](schemas.md#enabled) · [`EndTask`](schemas.md#endtask) · [`Engagement`](schemas.md#engagement) · [`EngagementChange`](schemas.md#engagementchange) · [`EngagementInput`](schemas.md#engagementinput) · [`EngagementOption`](schemas.md#engagementoption) · [`EngagementSnapshot`](schemas.md#engagementsnapshot) · [`Evidence`](schemas.md#evidence) · [`Execution`](schemas.md#execution) · [`Fact`](schemas.md#fact) · [`FieldError`](schemas.md#fielderror) · [`FileMeta`](schemas.md#filemeta) · [`FileUpload`](schemas.md#fileupload) · [`Finding`](schemas.md#finding) · [`ImpactInput`](schemas.md#impactinput) · [`ImportedDraft`](schemas.md#importeddraft) · [`Intent`](schemas.md#intent) · [`MarkRead`](schemas.md#markread) · [`MarkdownImport`](schemas.md#markdownimport) · [`Message`](schemas.md#message) · [`ModelOption`](schemas.md#modeloption) · [`ModelOverrides`](schemas.md#modeloverrides) · [`ModelParameters`](schemas.md#modelparameters) · [`ModelSnapshot`](schemas.md#modelsnapshot) · [`NewSession`](schemas.md#newsession) · [`NewTask`](schemas.md#newtask) · [`Node`](schemas.md#node) · [`NodeRecord`](schemas.md#noderecord) · [`Notification`](schemas.md#notification) · [`Parameters`](schemas.md#parameters) · [`Preferences`](schemas.md#preferences) · [`Preview`](schemas.md#preview) · [`Problem`](schemas.md#problem) · [`Provider`](schemas.md#provider) · [`ProviderCheck`](schemas.md#providercheck) · [`ProviderModel`](schemas.md#providermodel) · [`ReadResult`](schemas.md#readresult) · [`RemoveProvider`](schemas.md#removeprovider) · [`ReportHead`](schemas.md#reporthead) · [`ReportJob`](schemas.md#reportjob) · [`ReportSnapshot`](schemas.md#reportsnapshot) · [`ResolvedConfig`](schemas.md#resolvedconfig) · [`ResourceRef`](schemas.md#resourceref) · [`Revision`](schemas.md#revision) · [`RoleModels`](schemas.md#rolemodels) · [`RoleParameters`](schemas.md#roleparameters) · [`SaveProvider`](schemas.md#saveprovider) · [`SearchHit`](schemas.md#searchhit) · [`Section`](schemas.md#section) · [`SendMessage`](schemas.md#sendmessage) · [`Session`](schemas.md#session) · [`SessionDetail`](schemas.md#sessiondetail) · [`Settings`](schemas.md#settings) · [`SettingsImpact`](schemas.md#settingsimpact) · [`SeverityCounts`](schemas.md#severitycounts) · [`Task`](schemas.md#task) · [`TaskBindings`](schemas.md#taskbindings) · [`TaskConfigChange`](schemas.md#taskconfigchange) · [`TaskCounts`](schemas.md#taskcounts) · [`TaskDetail`](schemas.md#taskdetail) · [`TaskNote`](schemas.md#tasknote) · [`Todo`](schemas.md#todo) · [`Trend`](schemas.md#trend) · [`Turn`](schemas.md#turn) · [`Verdict`](schemas.md#verdict) · [`VerdictRecord`](schemas.md#verdictrecord)

**分页结构**　[`ActivityPage`](schemas.md#activitypage) · [`ApprovalPage`](schemas.md#approvalpage) · [`AttachmentPage`](schemas.md#attachmentpage) · [`DocumentPage`](schemas.md#documentpage) · [`EngagementChangePage`](schemas.md#engagementchangepage) · [`EngagementPage`](schemas.md#engagementpage) · [`EvidencePage`](schemas.md#evidencepage) · [`FactPage`](schemas.md#factpage) · [`FindingPage`](schemas.md#findingpage) · [`IntentPage`](schemas.md#intentpage) · [`MessagePage`](schemas.md#messagepage) · [`NodeRecordPage`](schemas.md#noderecordpage) · [`NotificationPage`](schemas.md#notificationpage) · [`ReportHeadPage`](schemas.md#reportheadpage) · [`RevisionPage`](schemas.md#revisionpage) · [`SearchHitPage`](schemas.md#searchhitpage) · [`SessionPage`](schemas.md#sessionpage) · [`TaskPage`](schemas.md#taskpage) · [`TodoPage`](schemas.md#todopage)

**事件载荷与信封**　[`EventEnvelope`](schemas.md#eventenvelope) · [`ActivityCreatedEvent`](schemas.md#activitycreatedevent) · [`ApprovalDecidedEvent`](schemas.md#approvaldecidedevent) · [`ApprovalRequestedEvent`](schemas.md#approvalrequestedevent) · [`AssistantDeltaEvent`](schemas.md#assistantdeltaevent) · [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) · [`AssistantMessageEvent`](schemas.md#assistantmessageevent) · [`AttachmentUpdatedEvent`](schemas.md#attachmentupdatedevent) · [`BudgetUpdatedEvent`](schemas.md#budgetupdatedevent) · [`EngagementUpdatedEvent`](schemas.md#engagementupdatedevent) · [`EvidenceCreatedEvent`](schemas.md#evidencecreatedevent) · [`ExecutionMessageEvent`](schemas.md#executionmessageevent) · [`ExecutionNodeUpdatedEvent`](schemas.md#executionnodeupdatedevent) · [`FactCreatedEvent`](schemas.md#factcreatedevent) · [`FindingUpdatedEvent`](schemas.md#findingupdatedevent) · [`IntentUpdatedEvent`](schemas.md#intentupdatedevent) · [`KnowledgeUpdatedEvent`](schemas.md#knowledgeupdatedevent) · [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata) · [`LoopFinishedEvent`](schemas.md#loopfinishedevent) · [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) · [`NotificationCreatedEvent`](schemas.md#notificationcreatedevent) · [`NotificationReadEvent`](schemas.md#notificationreadevent) · [`ReportUpdatedEvent`](schemas.md#reportupdatedevent) · [`SessionFocusChangedEvent`](schemas.md#sessionfocuschangedevent) · [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) · [`SessionTaskBoundEvent`](schemas.md#sessiontaskboundevent) · [`SessionUpdatedEvent`](schemas.md#sessionupdatedevent) · [`SettingsUpdatedEvent`](schemas.md#settingsupdatedevent) · [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata) · [`StreamResetEvent`](schemas.md#streamresetevent) · [`StreamResetEventData`](schemas.md#streamreseteventdata) · [`TaskUpdatedEvent`](schemas.md#taskupdatedevent) · [`ToolFinishedEvent`](schemas.md#toolfinishedevent) · [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) · [`ToolStartedEvent`](schemas.md#toolstartedevent) · [`ToolStartedEventData`](schemas.md#toolstartedeventdata) · [`TurnFinishedEvent`](schemas.md#turnfinishedevent) · [`TurnStartedEvent`](schemas.md#turnstartedevent) · [`UserMessageEvent`](schemas.md#usermessageevent)

## 共享对象与业务数据

<a id="activity"></a>

### Activity

任务活动

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `kind` | `string` | 是 | `task` / `node` / `approval` / `intent` / `evidence` / `finding` / `report` / `note` | 记录类别 |
| `actor` | `string` | 是 | 非空 | 来源展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏内容 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |


<a id="allocation"></a>

### Allocation

模型选择方案

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `mode` | `string` | 是 | `shared` / `separate` | 统一模型或按模块分配 |
| `assignment` | [`Assignments`](schemas.md#assignments) | 是 | — | 保留非当前模式的备用方案 |
| `options` | [`Parameters`](schemas.md#parameters) | 是 | — | 按分配槽记录模型参数 |


<a id="approval"></a>

### Approval

审批详情与最新状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `approvalId` | `string` | 是 | 1–128 字符 | 审批请求编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `engagementVersion` | `integer` | 是 | ≥ 1 | 发起时的业务授权版本 |
| `title` | `string` | 是 | 非空 | 审批事项 |
| `initiator` | `string` | 是 | 非空 | 发起模块 |
| `scope` | `string` | 是 | 非空 | 操作范围 |
| `preview` | `string` | 是 | 非空 | 脱敏预览 |
| `status` | `string` | 是 | `pending` / `approved` / `denied` / `expired` / `cancelled` | 待审、批准、拒绝、过期或撤回 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `expiresAt` | `date-time` | 是 | — | 决定截止时间 |
| `serverTime` | `date-time` | 是 | — | 计算剩余时间的服务端基准 |
| `result` | [`DecisionRecord`](schemas.md#decisionrecord) 或 `null` | 是 | — | 待审为空，终态给出来源与效果 |


<a id="archiveflag"></a>

### ArchiveFlag

知识归档标记

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `archived` | `boolean` | 是 | — | true 归档，false 恢复 |


<a id="assignments"></a>

### Assignments

模型分配与备用方案

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `shared` | `string` | 是 | 1–128 字符 | 统一分配 |
| `pi` | `string` | 是 | 1–128 字符 | Pi 会话与调度模型 |
| `planner` | `string` | 是 | 1–128 字符 | Planner 规划模型 |
| `worker` | `string` | 是 | 1–128 字符 | Worker 默认模型 |


<a id="attachment"></a>

### Attachment

会话附件

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `attachmentId` | `string` | 是 | 1–128 字符 | 会话附件编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件信息 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="bookmark"></a>

### Bookmark

收藏状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `starred` | `boolean` | 是 | — | true 收藏，false 取消收藏 |


<a id="budget"></a>

### Budget

任务预算上限

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `workers` | `integer` | 是 | 1–8 | 并行 Worker 上限 |
| `turns` | `integer` | 是 | 3–1000 | 可用轮次 |
| `calls` | `integer` | 是 | 1–10000 | 调用次数上限 |


<a id="budgetbounds"></a>

### BudgetBounds

预算范围

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `min` | [`Budget`](schemas.md#budget) | 是 | — | 各预算下界 |
| `max` | [`Budget`](schemas.md#budget) | 是 | — | 各预算上界 |


<a id="budgetoverrides"></a>

### BudgetOverrides

按预算项覆盖，至少一项。至少传 1 项。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `workers` | `integer` | 否 | 1–8 | 并行 Worker 上限 |
| `turns` | `integer` | 否 | 3–1000 | 可用轮次 |
| `calls` | `integer` | 否 | 1–10000 | 调用次数上限 |


<a id="budgetusage"></a>

### BudgetUsage

预算用量

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `limits` | [`Budget`](schemas.md#budget) | 是 | — | 预算上限 |
| `activeWorkers` | `integer` | 是 | ≥ 0 | 当前并发数 |
| `usedTurns` | `integer` | 是 | ≥ 0 | 累计使用轮次 |
| `usedCalls` | `integer` | 是 | ≥ 0 | 累计调用次数 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="category"></a>

### Category

知识分类

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| `name` | `string` | 是 | 1–40 字符 | 分类名，同名需提示 |
| `count` | `integer` | 是 | ≥ 0 | 未归档文档数 |


<a id="categoryinput"></a>

### CategoryInput

新增分类

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `name` | `string` | 是 | 1–40 字符 | 分类名，同名需提示 |


<a id="citation"></a>

### Citation

知识引用快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 发送时绑定的修订号 |
| `title` | `string` | 是 | 非空 | 引用时标题 |
| `latestRevision` | `integer` | 是 | ≥ 1 | 当前最新修订号 |
| `archived` | `boolean` | 是 | — | 当前是否归档 |
| `available` | `boolean` | 是 | — | 历史正文是否仍在 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 正文缺失原因 |


<a id="citeinput"></a>

### CiteInput

待发送的知识引用

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 选定的已保存修订号 |


<a id="configoverrides"></a>

### ConfigOverrides

任务自定义项，至少一项。至少传 1 项。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `models` | [`ModelOverrides`](schemas.md#modeloverrides) | 否 | — | 仅填写需覆盖的模块 |
| `budget` | [`BudgetOverrides`](schemas.md#budgetoverrides) | 否 | — | 仅填写需覆盖的预算项 |
| `parameters` | [`RoleParameters`](schemas.md#roleparameters) | 否 | — | 本任务模型参数 |


<a id="createoptions"></a>

### CreateOptions

创建任务所需选项

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagements` | 数组〈[`EngagementOption`](schemas.md#engagementoption)〉 | 是 | — | 含不可选授权及原因 |
| `models` | 数组〈[`ModelOption`](schemas.md#modeloption)〉 | 是 | — | 可展示模型 |
| `defaults` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 有效默认配置及其版本 |
| `bounds` | [`BudgetBounds`](schemas.md#budgetbounds) | 是 | — | 允许范围 |
| `kinds` | 数组〈`string`〉 | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 当前支持的任务类型 |


<a id="creationstatus"></a>

### CreationStatus

创建请求核对结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `status` | `string` | 是 | `processing` / `created` / `not_created` | 处理中、已创建或确定未创建 |
| `result` | [`TaskDetail`](schemas.md#taskdetail) 或 `null` | 是 | — | 仅 created 返回首次成功快照 |
| `retryAfterMs` | `integer` 或 `null` | 是 | ≥ 500 | 处理中再次查询前的等待毫秒数 |


<a id="dailypoint"></a>

### DailyPoint

采集趋势日统计

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `date` | `date` | 是 | — | 工作空间自然日 |
| `evidence` | `integer` | 是 | ≥ 0 | 当日新增证据 |
| `facts` | `integer` | 是 | ≥ 0 | 当日新增事实 |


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
| `recentTasks` | 数组〈[`Task`](schemas.md#task)〉 | 是 | — | 最近任务，按更新时间倒序 |
| `recentSessions` | 数组〈[`Session`](schemas.md#session)〉 | 是 | — | 最近会话 |
| `asOf` | `date-time` | 是 | — | 统计截至时间 |


<a id="decision"></a>

### Decision

审批提交内容

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `decision` | `string` | 是 | `approved` / `denied` | 批准或拒绝 |
| `note` | `string` | 否 | 1–260 字符 | 处理意见，省略表示无意见 |


<a id="decisionrecord"></a>

### DecisionRecord

已生效的处理结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `source` | `string` | 是 | `operator` / `timeout` / `withdrawn` | 人工处理、超时或撤回 |
| `actor` | `string` 或 `null` | 是 | 非空 | 处理人，自动变化可为空 |
| `decidedAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `note` | `string` 或 `null` | 是 | 1–260 字符 | 已提交的意见，未填为空 |
| `effect` | `string` | 是 | 非空 | 对当前步骤的影响 |


<a id="document"></a>

### Document

知识详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |


<a id="documentinput"></a>

### DocumentInput

知识文档完整内容

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| `tags` | 数组〈`string`〉 | 是 | 不可重复，每项最多 70 字符 | 标签去重，用逗号连接后不超过 70 字符 |
| `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| `sources` | 数组〈[`DocumentSource`](schemas.md#documentsource)〉 | 是 | — | 原始来源，无来源传 [] |


<a id="documentsource"></a>

### DocumentSource

知识来源

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `type` | `string` | 是 | `evidence` / `finding` | 证据或发现 |
| `id` | `string` | 是 | 非空 | 来源记录编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |


<a id="edge"></a>

### Edge

节点连接

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `from` | `string` | 是 | 1–128 字符 | 起点节点 |
| `to` | `string` | 是 | 非空 | 终点节点 |
| `label` | `string` | 是 | 非空 | 连接含义 |


<a id="editsession"></a>

### EditSession

局部修改会话。至少传 1 项。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 否 | 1–60 字符 | 会话标题 |
| `pinned` | `boolean` | 否 | — | 是否置顶 |
| `state` | `string` | 否 | `open` / `archived` | 正常或归档 |


<a id="enabled"></a>

### Enabled

启用状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `enabled` | `boolean` | 是 | — | true 恢复，false 停用 |


<a id="endtask"></a>

### EndTask

提前结束说明

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reason` | `string` | 否 | 1–500 字符 | 操作员补充说明，省略时记录主动结束 |


<a id="engagement"></a>

### Engagement

业务授权详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 1–500 字符 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | `scheduled` / `active` / `expiring` / `expired` / `disabled` | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用时的解释 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |


<a id="engagementchange"></a>

### EngagementChange

授权变更历史

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `snapshot` | [`Engagement`](schemas.md#engagement) | 是 | — | 该版本完整数据 |
| `action` | `string` | 是 | `created` / `edited` / `disabled` / `enabled` | 变化类型 |
| `actor` | `string` | 是 | 非空 | 登记人展示名 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |


<a id="engagementinput"></a>

### EngagementInput

业务授权登记内容

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 1–500 字符 | 授权说明 |


<a id="engagementoption"></a>

### EngagementOption

创建时可选的授权

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `snapshot` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 授权版本和范围 |
| `usable` | `boolean` | 是 | — | 当前能否使用 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用原因 |


<a id="engagementsnapshot"></a>

### EngagementSnapshot

业务授权版本快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |


<a id="evidence"></a>

### Evidence

证据元数据

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `title` | `string` | 是 | 非空 | 证据标题 |
| `type` | `string` | 是 | `snapshot` / `document` / `log` / `structured` | 归档类型 |
| `source` | `string` | 是 | 非空 | 来源说明 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件名、类型、大小、摘要 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏摘要 |
| `collectedAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `findingIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 安全发现编号列表 |
| `starred` | `boolean` | 是 | — | 收藏标记 |
| `state` | `string` | 是 | `ready` / `unsupported` / `missing` / `expired` | 预览可用状态 |
| `downloadable` | `boolean` | 是 | — | 是否有可供下载的归档副本 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="execution"></a>

### Execution

执行快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `task` | [`Task`](schemas.md#task) | 是 | — | 状态、阶段、进度及等待原因 |
| `nodes` | 数组〈[`Node`](schemas.md#node)〉 | 是 | — | 当前拓扑全部节点 |
| `edges` | 数组〈[`Edge`](schemas.md#edge)〉 | 是 | — | 节点间连接 |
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
| `factId` | `string` | 是 | 1–128 字符 | 事实编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `title` | `string` | 是 | 1–60 字符 | 标题 |
| `summary` | `string` | 是 | 1–500 字符 | 内容摘要 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `source` | `string` | 是 | `target_response` / `tool_output` / `third_party_intel` / `operator_input` / `inference` | 事实来源类别 |
| `confidence` | `string` | 是 | `observed` / `inferred` | 观测或推断 |
| `evidenceIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 证据编号列表 |


<a id="fielderror"></a>

### FieldError

单个错误字段

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `field` | `string` | 是 | 非空 | 路径、查询、表单或 JSON 字段名 |
| `reason` | `string` | 是 | 非空 | 修正建议 |


<a id="filemeta"></a>

### FileMeta

归档文件元数据

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `name` | `string` | 是 | 1–255 字符 | 展示文件名 |
| `mediaType` | `string` | 是 | 非空 | 原内容类型 |
| `bytes` | `integer` | 是 | ≥ 0 | 文件长度，单位字节 |
| `sha256` | `string` | 是 | `^[a-f0-9]{64}$` | 原始文件的摘要，小写十六进制 |


<a id="fileupload"></a>

### FileUpload

会话上传表单

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `file` | `binary` | 是 | — | 单个原文件，1 字节至 20 MiB，保留原文件名 |


<a id="finding"></a>

### Finding

发现详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `findingId` | `string` | 是 | 1–128 字符 | 安全发现编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `title` | `string` | 是 | 非空 | 发现标题 |
| `severity` | `string` | 是 | `info` / `low` / `medium` / `high` / `critical` | 严重程度 |
| `status` | `string` | 是 | `candidate` / `verified` / `rejected` | 待验证、已验证或已驳回 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏说明 |
| `advice` | `string` | 是 | 非空 | 建议 |
| `evidenceIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 证据编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `history` | 数组〈[`VerdictRecord`](schemas.md#verdictrecord)〉 | 是 | — | 已提交的复核，最新在前 |
| `staleReportIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 报告编号列表 |


<a id="impactinput"></a>

### ImpactInput

待预检的配置变化

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `action` | `string` | 是 | `save` / `remove` / `allocate` / `reset` | 变更服务商、移除、分配、重置 |
| `provider` | [`Provider`](schemas.md#provider) | 否 | — | save 时必填，使用完整新值 |
| `providerId` | `string` | 否 | 1–128 字符 | remove 时必填，要删除的服务商编号 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 否 | — | allocate 时必填 |


<a id="importeddraft"></a>

### ImportedDraft

导入预览

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| `warnings` | 数组〈`string`〉 | 是 | 每项最多 500 字符 | 待处理提示 |


<a id="intent"></a>

### Intent

规划意图

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `intentId` | `string` | 是 | 1–128 字符 | 执行意图编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `title` | `string` | 是 | 1–60 字符 | 标题 |
| `summary` | `string` | 是 | 1–500 字符 | 内容摘要 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `status` | `string` | 是 | `pending` / `ready` / `running` / `done` / `blocked` / `exhausted` / `failed` / `cancelled` | 规划状态 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 阻塞或终止原因 |
| `dependsOn` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 执行意图编号列表 |


<a id="markread"></a>

### MarkRead

标记已读范围

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationIds` | 数组〈`string`〉 | 是 | 至少 1 项，至多 100 项，不可重复，每项最多 128 字符 | 一条或多条已加载编号，每次最多 100 条 |


<a id="markdownimport"></a>

### MarkdownImport

导入表单

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `file` | `binary` | 是 | — | UTF-8 的 .md、.markdown 或 .txt 文件，1 字节至 1 MiB，正文非空且最多 40000 字符 |


<a id="message"></a>

### Message

已保存的会话消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `messageId` | `string` | 是 | 1–128 字符 | 消息编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| `sequence` | `integer` | 是 | ≥ 1 | 会话内递增的消息顺序 |
| `role` | `string` | 是 | `user` / `assistant` / `system` | 发送方 |
| `text` | `string` | 是 | 可为空串 | 当前完整内容，可含保留的半条回复 |
| `state` | `string` | 是 | `streaming` / `complete` / `stopped` / `interrupted` / `failed` | 消息状态 |
| `lastIndex` | `integer` | 是 | ≥ 0 | 最后保存的增量位置，尚无增量为 0 |
| `replyTo` | `string` 或 `null` | 是 | 1–128 字符 | 原消息编号 |
| `citations` | 数组〈[`Citation`](schemas.md#citation)〉 | 是 | — | 引用时快照及当前可用性 |
| `attachmentIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 会话附件编号列表 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 关联记录 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="modeloption"></a>

### ModelOption

可选模型

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| `modelId` | `string` | 是 | 1–128 字符 | 模型配置编号 |
| `label` | `string` | 是 | 非空 | 显示名 |
| `available` | `boolean` | 是 | — | 是否可选 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用原因 |


<a id="modeloverrides"></a>

### ModelOverrides

按 AI 模块覆盖，至少一项。至少传 1 项。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `pi` | `string` | 否 | 1–128 字符 | Pi 会话与调度模型 |
| `planner` | `string` | 否 | 1–128 字符 | Planner 规划模型 |
| `worker` | `string` | 否 | 1–128 字符 | Worker 默认模型 |


<a id="modelparameters"></a>

### ModelParameters

模型生成参数

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `temperature` | `number` | 是 | 0–1 | 采样温度 |
| `maxTokens` | `integer` | 是 | 128–131072 | 单次输出上限，单位 token |


<a id="modelsnapshot"></a>

### ModelSnapshot

任务创建或重新分配时的显示信息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| `modelId` | `string` | 是 | 1–128 字符 | 模型配置编号 |
| `providerName` | `string` | 是 | 非空 | 当时的服务商名 |
| `modelName` | `string` | 是 | 非空 | 当时的模型名 |


<a id="newsession"></a>

### NewSession

新建空会话

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 否 | 默认 `"新会话"`，1–60 字符 | 省略时使用默认标题 |


<a id="newtask"></a>

### NewTask

任务创建确认

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `sessionId` | `string` 或 `null` | 是 | 1–128 字符 | 已有会话编号，显式 null 表示同时新建会话 |
| `sourceMessageId` | `string` | 否 | 1–128 字符 | 由已有会话内的用户消息发起时传入 |
| `attachmentIds` | 数组〈`string`〉 | 是 | 不可重复，每项最多 128 字符 | 同会话附件，创建新会话时为 [] |
| `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| `objective` | `string` | 是 | 1–500 字符 | 目标，去除首尾空白后计长 |
| `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `engagementVersion` | `integer` | 是 | ≥ 1 | 确认时的有效授权版本 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |
| `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | — | 省略则采用默认配置 |


<a id="node"></a>

### Node

AI 执行节点

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `role` | `string` | 是 | `pi` / `planner` / `worker` | 节点类型 |
| `label` | `string` | 是 | 非空 | 展示名 |
| `modelId` | `string` | 是 | 1–128 字符 | 模型配置编号 |
| `assignment` | `string` | 是 | 1–500 字符 | 当前分工 |
| `status` | `string` | 是 | `idle` / `queued` / `running` / `waiting` / `paused` / `completed` / `failed` / `cancelled` | 节点状态 |
| `waitReason` | `string` 或 `null` | 是 | 非空 | 无等待时为空 |
| `approvalId` | `string` 或 `null` | 是 | 1–128 字符 | 可定位的待审请求 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |


<a id="noderecord"></a>

### NodeRecord

只读节点消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `round` | `integer` | 是 | ≥ 1 | 当前任务内执行轮次 |
| `sequence` | `integer` | 是 | ≥ 1 | 任务内执行顺序，跨节点可比较 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sender` | `string` | 是 | 非空 | 发出方展示名 |
| `receiver` | `string` | 是 | 非空 | 接收方展示名 |
| `kind` | `string` | 是 | `assignment` / `progress` / `feedback` / `approval` / `result` / `error` | 分工、进度、反馈、审批、返回、异常 |
| `summary` | `string` | 是 | 非空 | 展示用执行摘要 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |


<a id="notification"></a>

### Notification

通知条目

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationId` | `string` | 是 | 1–128 字符 | 通知编号 |
| `kind` | `string` | 是 | `approval` / `finding` / `expiry` | 审批、发现或业务授权到期 |
| `title` | `string` | 是 | 非空 | 通知标题 |
| `target` | [`ResourceRef`](schemas.md#resourceref) | 是 | — | 关联详情入口 |
| `read` | `boolean` | 是 | — | 是否已读 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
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
| `start` | `string` | 是 | `dash` / `sessions` / `tasks` / `access` / `reviews` / `library` / `issues` / `wiki` / `reports` / `settings` | 启动时显示的一级页面 |
| `motion` | `boolean` | 是 | — | 界面动效 |
| `chatOpen` | `boolean` | 是 | — | 宽屏默认展开对话 |
| `recents` | `boolean` | 是 | — | 显示最近访问 |
| `shortcut` | `string` | 是 | `enter` / `ctrl` | Enter 或 Ctrl/Command + Enter 发送 |
| `notifyReview` | `boolean` | 是 | — | 待审批通知 |
| `notifyIssue` | `boolean` | 是 | — | 发现复核通知 |
| `notifyExpiry` | `boolean` | 是 | — | 业务授权剩余 7 日内提醒 |
| `badge` | `boolean` | 是 | — | 显示未读角标 |


<a id="preview"></a>

### Preview

脱敏预览

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `state` | `string` | 是 | `ready` / `unsupported` / `missing` / `expired` | 可预览、格式不支持、来源缺失、已失效 |
| `text` | `string` 或 `null` | 是 | 非空 | 仅 ready 时提供文字，其他状态为 null |
| `truncated` | `boolean` | 是 | — | 是否截断 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可预览时的可展示原因 |


<a id="problem"></a>

### Problem

所有非成功响应使用的错误结构

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `code` | `string` | 是 | 非空 | 稳定业务错误码，见通用约定 |
| `message` | `string` | 是 | 非空 | 可展示的脱敏说明 |
| `requestId` | `string` | 是 | 非空 | 对应请求的跟踪编号 |
| `retryable` | `boolean` | 是 | — | 是否允许在原条件下重试 |
| `fields` | 数组〈[`FieldError`](schemas.md#fielderror)〉 | 否 | — | 各字段错误 |
| `currentVersion` | `integer` | 否 | ≥ 1 | 冲突时的当前版本 |
| `currentApproval` | [`Approval`](schemas.md#approval) | 否 | — | 审批冲突时必返的生效记录，包括撤回和过期 |
| `latestReportVersion` | `integer` | 否 | ≥ 1 | 仍可使用的报告版本 |
| `activeTurnId` | `string` | 否 | 1–128 字符 | 会话已有回复时返回 |


<a id="provider"></a>

### Provider

服务商配置

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| `name` | `string` | 是 | 1–80 字符 | 服务商名称，全局唯一 |
| `protocol` | `string` | 是 | `openai_compatible` / `openai_responses` / `anthropic_messages` / `ollama` | 请求协议类型 |
| `endpoint` | `uri` | 是 | 1–512 字符，`^https?://[^?#@]+$` | HTTP(S) 基础地址，不带账号、查询串或片段 |
| `credentialRef` | `string` 或 `null` | 是 | 1–128 字符 | 已有模型凭据的引用名，无需配置时为 null |
| `enabled` | `boolean` | 是 | — | 是否启用服务商 |
| `models` | 数组〈[`ProviderModel`](schemas.md#providermodel)〉 | 是 | 至少 1 项 | 完整模型列表，至少一个，移除前先看影响 |


<a id="providercheck"></a>

### ProviderCheck

格式校验反馈

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `valid` | `boolean` | 是 | — | 配置格式是否有效 |
| `fields` | 数组〈[`FieldError`](schemas.md#fielderror)〉 | 是 | — | 按表单字段定位错误，合法时为空数组 |


<a id="providermodel"></a>

### ProviderModel

服务商下的模型

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `modelId` | `string` | 是 | 1–128 字符 | 模型配置编号 |
| `name` | `string` | 是 | 1–80 字符 | 展示名，同服务商内唯一 |
| `remoteName` | `string` | 是 | 1–128 字符，`^\S+$` | 上游模型标识，同服务商内唯一 |
| `enabled` | `boolean` | 是 | — | 能否用于新分配 |


<a id="readresult"></a>

### ReadResult

已读结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 通知编号列表 |
| `unreadCount` | `integer` | 是 | ≥ 0 | 剩余未读总数 |


<a id="removeprovider"></a>

### RemoveProvider

移除及替换方案

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `replacements` | [`Assignments`](schemas.md#assignments) | 否 | — | 移除会影响分配时必填，无影响则传空对象作为请求体 |


<a id="reporthead"></a>

### ReportHead

任务报告入口

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `taskName` | `string` | 是 | 1–60 字符 | 用于切换任务 |
| `reportId` | `string` 或 `null` | 是 | 1–128 字符 | 首次生成前可为空 |
| `latestVersion` | `integer` 或 `null` | 是 | ≥ 1 | 最近成功的版本 |
| `stale` | `boolean` | 是 | — | 来源变更且需重新生成 |
| `asOf` | `date-time` 或 `null` | 是 | — | 上次成功的数据截止时间 |
| `jobId` | `string` 或 `null` | 是 | 1–128 字符 | 最近作业，未提交过则为空 |
| `canGenerate` | `boolean` | 是 | — | 当前任务是否达到生成条件 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不能生成时的解释 |


<a id="reportjob"></a>

### ReportJob

报告生成状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `jobId` | `string` | 是 | 1–128 字符 | 生成作业编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `status` | `string` | 是 | `queued` / `running` / `succeeded` / `failed` | 排队、生成中、已完成或失败 |
| `version` | `integer` 或 `null` | 是 | ≥ 1 | 本次成功的版本，其他状态为空 |
| `previousVersion` | `integer` 或 `null` | 是 | ≥ 1 | 提交前最近成功的版本 |
| `retryable` | `boolean` | 是 | — | 失败后能否新建作业 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 失败原因 |
| `updatedAt` | `date-time` | 是 | — | 状态更新时间 |


<a id="reportsnapshot"></a>

### ReportSnapshot

报告固定版本

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `version` | `integer` | 是 | ≥ 1 | 只增的版本编号 |
| `asOf` | `date-time` | 是 | — | 输入数据截止时间 |
| `generatedAt` | `date-time` | 是 | — | 完成时间 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务状态快照 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 当时的业务授权 |
| `sections` | 数组〈[`Section`](schemas.md#section)〉 | 是 | — | 按展示顺序排列 |
| `approvals` | 数组〈[`Approval`](schemas.md#approval)〉 | 是 | — | 审批记录快照 |
| `findings` | 数组〈[`Finding`](schemas.md#finding)〉 | 是 | — | 按状态分别展示候选与已复核结论 |
| `evidence` | 数组〈[`Evidence`](schemas.md#evidence)〉 | 是 | — | 证据元数据与版本 |
| `formats` | 数组〈`string`〉 | 是 | `json` / `md` | 可下载格式 |


<a id="resolvedconfig"></a>

### ResolvedConfig

生效的任务配置

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 任务采用的默认配置版本 |
| `modelSnapshots` | 数组〈[`ModelSnapshot`](schemas.md#modelsnapshot)〉 | 是 | — | 按所用模型编号去重，服务商移除后仍可回看 |
| `source` | `string` | 是 | `inherited` / `custom` | 创建或恢复时继承 / 任务自定义 |
| `models` | [`RoleModels`](schemas.md#rolemodels) | 是 | — | 解析后的分配 |
| `parameters` | [`RoleParameters`](schemas.md#roleparameters) | 是 | — | 生成参数 |
| `budget` | [`Budget`](schemas.md#budget) | 是 | — | 预算上限 |
| `unavailableModelIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 当前不可用的模型，空数组表示全部可用 |


<a id="resourceref"></a>

### ResourceRef

可定位的关联记录

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `type` | `string` | 是 | `task` / `engagement` / `approval` / `intent` / `evidence` / `fact` / `finding` / `document` / `message` / `node` / `report` / `attachment` | 资源种类 |
| `id` | `string` | 是 | 非空 | 对应种类的稳定编号 |
| `label` | `string` | 是 | 非空 | 显示名 |
| `taskId` | `string` | 否 | 1–128 字符 | 记录归属的任务 |
| `revision` | `integer` | 否 | ≥ 1 | 文档引用的固定修订号 |


<a id="revision"></a>

### Revision

历史修订

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 内容修订号 |
| `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| `tags` | 数组〈`string`〉 | 是 | 不可重复，每项最多 70 字符 | 标签去重，用逗号连接后不超过 70 字符 |
| `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| `sources` | 数组〈[`DocumentSource`](schemas.md#documentsource)〉 | 是 | — | 原始来源，无来源传 [] |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `restoredFrom` | `integer` 或 `null` | 是 | ≥ 1 | 从历史恢复时的来源修订号 |


<a id="rolemodels"></a>

### RoleModels

三类 AI 模块的模型分配

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `pi` | `string` | 是 | 1–128 字符 | Pi 会话与调度模型 |
| `planner` | `string` | 是 | 1–128 字符 | Planner 规划模型 |
| `worker` | `string` | 是 | 1–128 字符 | Worker 默认模型 |


<a id="roleparameters"></a>

### RoleParameters

实际使用的各模块参数

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Pi 参数 |
| `planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Planner 参数 |
| `worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | — | Worker 参数 |


<a id="saveprovider"></a>

### SaveProvider

服务商与替换方案

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `provider` | [`Provider`](schemas.md#provider) | 是 | — | 完整服务商和模型清单，编号必须等于路径编号 |
| `replacements` | [`Assignments`](schemas.md#assignments) | 否 | — | 存在失效分配时必填，覆盖全部槽位 |


<a id="searchhit"></a>

### SearchHit

全局搜索结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `type` | `string` | 是 | `session` / `task` / `engagement` / `approval` / `evidence` / `finding` / `document` / `node` / `fact` / `report` / `settings` | 用于路由的结果类型 |
| `id` | `string` | 是 | 1–128 字符 | 资源编号或设置页签名 |
| `title` | `string` | 是 | 1–60 字符 | 结果标题 |
| `snippet` | `string` | 是 | 1–500 字符 | 匹配内容摘要 |
| `taskId` | `string` | 否 | 1–128 字符 | 节点与事实需要父任务编号 |
| `sessionId` | `string` | 否 | 1–128 字符 | 会话内定位时使用 |


<a id="section"></a>

### Section

报告章节

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 是 | 非空 | 章节标题 |
| `body` | `string` | 是 | 非空 | 章节正文 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |


<a id="sendmessage"></a>

### SendMessage

发送消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| `text` | `string` | 是 | 1–1800 字符 | 去除首尾空白后的用户消息 |
| `replyTo` | `string` | 否 | 1–128 字符 | 同会话、相同目标的原消息编号 |
| `citations` | 数组〈[`CiteInput`](schemas.md#citeinput)〉 | 否 | 默认 `[]` | 知识引用，按选择顺序传入 |
| `attachmentIds` | 数组〈`string`〉 | 否 | 默认 `[]`，每项最多 128 字符 | 当前会话的附件，编号不可重复 |


<a id="session"></a>

### Session

会话摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `title` | `string` | 是 | 1–60 字符 | 会话标题 |
| `state` | `string` | 是 | `open` / `archived` | 正常或归档 |
| `pinned` | `boolean` | 是 | — | 是否置顶 |
| `activeTaskId` | `string` 或 `null` | 是 | 1–128 字符 | Pi 当前关注的关联任务，可为空 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `lastActivityAt` | `date-time` | 是 | — | 最后活动时间 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="sessiondetail"></a>

### SessionDetail

会话详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `session` | [`Session`](schemas.md#session) | 是 | — | 会话及 Pi 关注任务 |
| `tasks` | 数组〈[`Task`](schemas.md#task)〉 | 是 | — | 同会话任务摘要 |
| `activeTurn` | [`Turn`](schemas.md#turn) 或 `null` | 是 | — | 尚未结束的回复，无则为空 |
| `attachmentCount` | `integer` | 是 | ≥ 0 | 附件总数 |


<a id="settings"></a>

### Settings

设置快照

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |


<a id="settingsimpact"></a>

### SettingsImpact

配置影响预览

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 提交时用于 If-Match 的设置版本 |
| `affectedSlots` | 数组〈`string`〉 | 是 | `shared` / `pi` / `planner` / `worker` | 受影响的统一或模块分配 |
| `affectedTaskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `alternatives` | 数组〈[`ModelOption`](schemas.md#modeloption)〉 | 是 | — | 变更后仍可选的替代项 |
| `blockingReasons` | 数组〈`string`〉 | 是 | 每项最多 500 字符 | 无法保存的原因，空数组表示可以提交 |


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
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `engagementName` | `string` | 是 | 非空 | 关联授权名称 |
| `pendingApprovalIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 非空 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 非空 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| `status` | `string` | 是 | `draft` / `active` / `paused` / `closing` / `completed` / `failed` / `cancelled` | 生命周期状态 |
| `progress` | `integer` | 是 | 0–100 | 完成百分比 |
| `phase` | `string` | 是 | 非空 | 当前阶段 |
| `waitReason` | `string` 或 `null` | 是 | 1–500 字符 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待处理审批数 |
| `actions` | 数组〈`string`〉 | 是 | `start` / `pause` / `resume` / `end` / `configure` | 当前状态允许的任务操作 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 最近变更时间 |


<a id="taskbindings"></a>

### TaskBindings

附件引用集合

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskIds` | 数组〈`string`〉 | 是 | 不可重复，每项最多 128 字符 | 同一会话的全部目标任务，传 [] 清空引用 |


<a id="taskconfigchange"></a>

### TaskConfigChange

修改或恢复任务配置

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `mode` | `string` | 是 | `custom` / `inherit` | custom 覆盖，inherit 重新采用当前默认值 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |
| `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | — | custom 必传，inherit 禁传 |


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
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 1–500 字符 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 会话附件编号列表 |
| `sourceMessageId` | `string` 或 `null` | 是 | 1–128 字符 | 来源消息，独立创建为空 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `endedAt` | `date-time` 或 `null` | 是 | — | 结束时间，未结束为空 |
| `endReason` | `string` 或 `null` | 是 | 1–500 字符 | 提前结束或失败的原因 |


<a id="tasknote"></a>

### TaskNote

任务备注

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `text` | `string` | 是 | 1–500 字符 | 记录在任务时间线的说明 |


<a id="todo"></a>

### Todo

待办事项

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `kind` | `string` | 是 | `approval` / `finding` / `expiry` | 待审批、待复核或即将到期 |
| `title` | `string` | 是 | 非空 | 待办说明 |
| `target` | [`ResourceRef`](schemas.md#resourceref) | 是 | — | 业务对象 |
| `dueAt` | `date-time` 或 `null` | 是 | — | 无截止时间为空 |


<a id="trend"></a>

### Trend

完整趋势序列

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `points` | 数组〈[`DailyPoint`](schemas.md#dailypoint)〉 | 是 | — | 按日期升序，空日补 0 |
| `evidence` | `integer` | 是 | ≥ 0 | 区间新增证据总数 |
| `facts` | `integer` | 是 | ≥ 0 | 区间新增事实总数 |


<a id="turn"></a>

### Turn

单次 Pi 回复

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| `userMessageId` | `string` | 是 | 1–128 字符 | 原问题编号，重试保持不变 |
| `assistantMessageId` | `string` | 是 | 1–128 字符 | 本次回复预留的编号 |
| `attempt` | `integer` | 是 | ≥ 1 | 从 1 开始计数 |
| `status` | `string` | 是 | `queued` / `streaming` / `completed` / `stopped` / `interrupted` / `failed` | 回复状态 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 停止、中断或失败原因 |
| `retryable` | `boolean` | 是 | — | 能否再次生成 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="verdict"></a>

### Verdict

复核决定

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `status` | `string` | 是 | `verified` / `rejected` | 验证通过或驳回 |
| `note` | `string` | 是 | 1–500 字符 | 必填复核依据，不能仅为空白 |
| `evidenceIds` | 数组〈`string`〉 | 是 | 至少 1 项，不可重复，每项最多 128 字符 | 同任务已归档证据，至少一项 |


<a id="verdictrecord"></a>

### VerdictRecord

已生效的复核

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `status` | `string` | 是 | `verified` / `rejected` | 验证通过或驳回 |
| `note` | `string` | 是 | 1–500 字符 | 必填复核依据，不能仅为空白 |
| `evidenceIds` | 数组〈`string`〉 | 是 | 至少 1 项，不可重复，每项最多 128 字符 | 同任务已归档证据，至少一项 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `actor` | `string` | 是 | 非空 | 处理人展示名 |
| `reviewedAt` | `date-time` | 是 | — | 提交时间 |



## 分页结构

<a id="activitypage"></a>

### ActivityPage

分页结果 · 任务活动

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Activity`](schemas.md#activity)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="approvalpage"></a>

### ApprovalPage

分页结果 · 审批详情与最新状态

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Approval`](schemas.md#approval)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="attachmentpage"></a>

### AttachmentPage

分页结果 · 会话附件

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Attachment`](schemas.md#attachment)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="documentpage"></a>

### DocumentPage

分页结果 · 知识详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Document`](schemas.md#document)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="engagementchangepage"></a>

### EngagementChangePage

分页结果 · 授权变更历史

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`EngagementChange`](schemas.md#engagementchange)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="engagementpage"></a>

### EngagementPage

分页结果 · 业务授权详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Engagement`](schemas.md#engagement)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="evidencepage"></a>

### EvidencePage

分页结果 · 证据元数据

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Evidence`](schemas.md#evidence)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="factpage"></a>

### FactPage

分页结果 · 任务事实

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Fact`](schemas.md#fact)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="findingpage"></a>

### FindingPage

分页结果 · 发现详情

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Finding`](schemas.md#finding)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |
| `counts` | [`SeverityCounts`](schemas.md#severitycounts) | 是 | — | 保持其他筛选条件，忽略等级和分页后的计数 |


<a id="intentpage"></a>

### IntentPage

分页结果 · 规划意图

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Intent`](schemas.md#intent)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="messagepage"></a>

### MessagePage

分页结果 · 已保存的会话消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Message`](schemas.md#message)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="noderecordpage"></a>

### NodeRecordPage

分页结果 · 只读节点消息

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`NodeRecord`](schemas.md#noderecord)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="notificationpage"></a>

### NotificationPage

分页结果 · 通知条目

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Notification`](schemas.md#notification)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |
| `unreadCount` | `integer` | 是 | ≥ 0 | 全部未读总数，独立于当前分页和条件 |


<a id="reportheadpage"></a>

### ReportHeadPage

分页结果 · 任务报告入口

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`ReportHead`](schemas.md#reporthead)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="revisionpage"></a>

### RevisionPage

分页结果 · 历史修订

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Revision`](schemas.md#revision)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="searchhitpage"></a>

### SearchHitPage

分页结果 · 全局搜索结果

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`SearchHit`](schemas.md#searchhit)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="sessionpage"></a>

### SessionPage

分页结果 · 会话摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Session`](schemas.md#session)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |


<a id="taskpage"></a>

### TaskPage

分页结果 · 任务摘要

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Task`](schemas.md#task)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |
| `counts` | [`TaskCounts`](schemas.md#taskcounts) | 是 | — | 不随查询条件、游标变化 |


<a id="todopage"></a>

### TodoPage

分页结果 · 待办事项

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Todo`](schemas.md#todo)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |



## 事件载荷与信封

<a id="eventenvelope"></a>

### EventEnvelope

一帧 SSE data 的 JSON，按 type 精确区分

| type | 事件结构 | payload |
| --- | --- | --- |
| `turn.started` | [`TurnStartedEvent`](schemas.md#turnstartedevent) | [`Turn`](schemas.md#turn) |
| `user.message` | [`UserMessageEvent`](schemas.md#usermessageevent) | [`Message`](schemas.md#message) |
| `assistant.delta` | [`AssistantDeltaEvent`](schemas.md#assistantdeltaevent) | [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) |
| `assistant.message` | [`AssistantMessageEvent`](schemas.md#assistantmessageevent) | [`Message`](schemas.md#message) |
| `tool.started` | [`ToolStartedEvent`](schemas.md#toolstartedevent) | [`ToolStartedEventData`](schemas.md#toolstartedeventdata) |
| `tool.finished` | [`ToolFinishedEvent`](schemas.md#toolfinishedevent) | [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) |
| `turn.finished` | [`TurnFinishedEvent`](schemas.md#turnfinishedevent) | [`Turn`](schemas.md#turn) |
| `loop.finished` | [`LoopFinishedEvent`](schemas.md#loopfinishedevent) | [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) |
| `session.updated` | [`SessionUpdatedEvent`](schemas.md#sessionupdatedevent) | [`Session`](schemas.md#session) |
| `session.task_bound` | [`SessionTaskBoundEvent`](schemas.md#sessiontaskboundevent) | [`Task`](schemas.md#task) |
| `session.focus_changed` | [`SessionFocusChangedEvent`](schemas.md#sessionfocuschangedevent) | [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) |
| `attachment.updated` | [`AttachmentUpdatedEvent`](schemas.md#attachmentupdatedevent) | [`Attachment`](schemas.md#attachment) |
| `task.updated` | [`TaskUpdatedEvent`](schemas.md#taskupdatedevent) | [`Task`](schemas.md#task) |
| `execution.node_updated` | [`ExecutionNodeUpdatedEvent`](schemas.md#executionnodeupdatedevent) | [`Node`](schemas.md#node) |
| `execution.message` | [`ExecutionMessageEvent`](schemas.md#executionmessageevent) | [`NodeRecord`](schemas.md#noderecord) |
| `intent.updated` | [`IntentUpdatedEvent`](schemas.md#intentupdatedevent) | [`Intent`](schemas.md#intent) |
| `fact.created` | [`FactCreatedEvent`](schemas.md#factcreatedevent) | [`Fact`](schemas.md#fact) |
| `budget.updated` | [`BudgetUpdatedEvent`](schemas.md#budgetupdatedevent) | [`BudgetUsage`](schemas.md#budgetusage) |
| `activity.created` | [`ActivityCreatedEvent`](schemas.md#activitycreatedevent) | [`Activity`](schemas.md#activity) |
| `approval.requested` | [`ApprovalRequestedEvent`](schemas.md#approvalrequestedevent) | [`Approval`](schemas.md#approval) |
| `approval.decided` | [`ApprovalDecidedEvent`](schemas.md#approvaldecidedevent) | [`Approval`](schemas.md#approval) |
| `evidence.created` | [`EvidenceCreatedEvent`](schemas.md#evidencecreatedevent) | [`Evidence`](schemas.md#evidence) |
| `finding.updated` | [`FindingUpdatedEvent`](schemas.md#findingupdatedevent) | [`Finding`](schemas.md#finding) |
| `report.updated` | [`ReportUpdatedEvent`](schemas.md#reportupdatedevent) | [`ReportJob`](schemas.md#reportjob) |
| `notification.created` | [`NotificationCreatedEvent`](schemas.md#notificationcreatedevent) | [`Notification`](schemas.md#notification) |
| `notification.read` | [`NotificationReadEvent`](schemas.md#notificationreadevent) | [`ReadResult`](schemas.md#readresult) |
| `engagement.updated` | [`EngagementUpdatedEvent`](schemas.md#engagementupdatedevent) | [`Engagement`](schemas.md#engagement) |
| `knowledge.updated` | [`KnowledgeUpdatedEvent`](schemas.md#knowledgeupdatedevent) | [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata) |
| `settings.updated` | [`SettingsUpdatedEvent`](schemas.md#settingsupdatedevent) | [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata) |
| `stream.reset` | [`StreamResetEvent`](schemas.md#streamresetevent) | [`StreamResetEventData`](schemas.md#streamreseteventdata) |


<a id="activitycreatedevent"></a>

### ActivityCreatedEvent

activity.created · 追加任务活动，按载荷中的记录编号去重。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `activity.created` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Activity`](schemas.md#activity) | 是 | — | 追加任务活动，按载荷中的记录编号去重。 |


<a id="approvaldecidedevent"></a>

### ApprovalDecidedEvent

approval.decided · 同步已批准、已拒绝、过期或撤回，关闭旧确认框。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `approval.decided` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`Approval`](schemas.md#approval) | 是 | — | 同步已批准、已拒绝、过期或撤回，关闭旧确认框。 |


<a id="approvalrequestedevent"></a>

### ApprovalRequestedEvent

approval.requested · 显示待审，刷新节点与待办总数。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `approval.requested` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`Approval`](schemas.md#approval) | 是 | — | 显示待审，刷新节点与待办总数。 |


<a id="assistantdeltaevent"></a>

### AssistantDeltaEvent

assistant.delta · 按消息编号和 index 追加内容，从 1 连续增长。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `assistant.delta` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) | 是 | — | 按消息编号和 index 追加内容，从 1 连续增长。 |


<a id="assistantdeltaeventdata"></a>

### AssistantDeltaEventData

assistant.delta 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `messageId` | `string` | 是 | 1–128 字符 | 消息编号 |
| `index` | `integer` | 是 | ≥ 1 | 该消息内增量序号 |
| `text` | `string` | 是 | 非空 | 新增文本片段 |


<a id="assistantmessageevent"></a>

### AssistantMessageEvent

assistant.message · 用完整消息替换临时正文，保留引用。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `assistant.message` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Message`](schemas.md#message) | 是 | — | 用完整消息替换临时正文，保留引用。 |


<a id="attachmentupdatedevent"></a>

### AttachmentUpdatedEvent

attachment.updated · 更新文件清单和绑定任务。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `attachment.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Attachment`](schemas.md#attachment) | 是 | — | 更新文件清单和绑定任务。 |


<a id="budgetupdatedevent"></a>

### BudgetUpdatedEvent

budget.updated · 同步用量，保留已结束的历史记录。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `budget.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`BudgetUsage`](schemas.md#budgetusage) | 是 | — | 同步用量，保留已结束的历史记录。 |


<a id="engagementupdatedevent"></a>

### EngagementUpdatedEvent

engagement.updated · 刷新授权选项和待办，保留历史任务快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `engagement.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Engagement`](schemas.md#engagement) | 是 | — | 刷新授权选项和待办，保留历史任务快照。 |


<a id="evidencecreatedevent"></a>

### EvidenceCreatedEvent

evidence.created · 更新归档清单和计数。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `evidence.created` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`Evidence`](schemas.md#evidence) | 是 | — | 更新归档清单和计数。 |


<a id="executionmessageevent"></a>

### ExecutionMessageEvent

execution.message · 按执行顺序合入只读窗口，内外 eventId 相同。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `execution.message` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`NodeRecord`](schemas.md#noderecord) | 是 | — | 按执行顺序合入只读窗口，内外 eventId 相同。 |


<a id="executionnodeupdatedevent"></a>

### ExecutionNodeUpdatedEvent

execution.node_updated · 按节点版本更新状态，未知节点重取拓扑。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `execution.node_updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`Node`](schemas.md#node) | 是 | — | 按节点版本更新状态，未知节点重取拓扑。 |


<a id="factcreatedevent"></a>

### FactCreatedEvent

fact.created · 补充事实并刷新统计。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `fact.created` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`Fact`](schemas.md#fact) | 是 | — | 补充事实并刷新统计。 |


<a id="findingupdatedevent"></a>

### FindingUpdatedEvent

finding.updated · 刷新复核与受影响的报告。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `finding.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Finding`](schemas.md#finding) | 是 | — | 刷新复核与受影响的报告。 |


<a id="intentupdatedevent"></a>

### IntentUpdatedEvent

intent.updated · 更新意图、依赖与阻塞说明。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `intent.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `string` | 是 | 1–128 字符 | 执行节点编号 |
| `payload` | [`Intent`](schemas.md#intent) | 是 | — | 更新意图、依赖与阻塞说明。 |


<a id="knowledgeupdatedevent"></a>

### KnowledgeUpdatedEvent

knowledge.updated · 刷新知识列表，历史引用仍使用原修订号。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `knowledge.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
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
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 最新文档修订号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `archived` | `boolean` | 是 | — | 是否归档 |


<a id="loopfinishedevent"></a>

### LoopFinishedEvent

loop.finished · 本轮调度收尾，核对关联任务快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `loop.finished` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) | 是 | — | 本轮调度收尾，核对关联任务快照。 |


<a id="loopfinishedeventdata"></a>

### LoopFinishedEventData

loop.finished 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `status` | `string` | 是 | `completed` / `failed` / `cancelled` / `blocked` / `max-iterations` / `aborted` | 调度终态 |
| `iterations` | `integer` | 是 | ≥ 0 | 实际迭代次数 |
| `reason` | `string` | 否 | 1–500 字符 | 收尾原因 |


<a id="notificationcreatedevent"></a>

### NotificationCreatedEvent

notification.created · 更新通知与角标。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `notification.created` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Notification`](schemas.md#notification) | 是 | — | 更新通知与角标。 |


<a id="notificationreadevent"></a>

### NotificationReadEvent

notification.read · 合并已读结果并更新未读总数。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `notification.read` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `null` | 是 | — | 所属会话，本事件固定 null |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ReadResult`](schemas.md#readresult) | 是 | — | 合并已读结果并更新未读总数。 |


<a id="reportupdatedevent"></a>

### ReportUpdatedEvent

report.updated · 同步作业状态，成功后按版本读取快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `report.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ReportJob`](schemas.md#reportjob) | 是 | — | 同步作业状态，成功后按版本读取快照。 |


<a id="sessionfocuschangedevent"></a>

### SessionFocusChangedEvent

session.focus_changed · 只更新 Pi 的关注标记，不改变浏览或发送目标。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `session.focus_changed` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) | 是 | — | 只更新 Pi 的关注标记，不改变浏览或发送目标。 |


<a id="sessionfocuschangedeventdata"></a>

### SessionFocusChangedEventData

session.focus_changed 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `activeTaskId` | `string` 或 `null` | 是 | 1–128 字符 | Pi 当前关注的关联任务，可为空 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |


<a id="sessiontaskboundevent"></a>

### SessionTaskBoundEvent

session.task_bound · 合并关联任务，刷新会话内可选对象。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `session.task_bound` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Task`](schemas.md#task) | 是 | — | 合并关联任务，刷新会话内可选对象。 |


<a id="sessionupdatedevent"></a>

### SessionUpdatedEvent

session.updated · 刷新标题、置顶、归档和任务清单。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `session.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `null` | 是 | — | 所属任务，本事件固定 null |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Session`](schemas.md#session) | 是 | — | 刷新标题、置顶、归档和任务清单。 |


<a id="settingsupdatedevent"></a>

### SettingsUpdatedEvent

settings.updated · 重新读取设置和创建选项，保留未提交内容。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `settings.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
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

stream.reset · 游标过期或不可识别，关闭连接并重新读取快照。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `stream.reset` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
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
| `reason` | `string` | 是 | `expired` / `unknown` / `gap` | 超出保留窗口、未知游标或记录缺失 |


<a id="taskupdatedevent"></a>

### TaskUpdatedEvent

task.updated · 更新列表、详情、阶段和可用操作。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `task.updated` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 所属任务编号 |
| `turnId` | `null` | 是 | — | 回复轮次，本事件固定 null |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Task`](schemas.md#task) | 是 | — | 更新列表、详情、阶段和可用操作。 |


<a id="toolfinishedevent"></a>

### ToolFinishedEvent

tool.finished · 按 stepId 更新结果摘要。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `tool.finished` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) | 是 | — | 按 stepId 更新结果摘要。 |


<a id="toolfinishedeventdata"></a>

### ToolFinishedEventData

tool.finished 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `stepId` | `string` | 是 | 非空 | 同一轮调用的关联编号 |
| `label` | `string` | 是 | 非空 | 展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 可展示阶段摘要 |
| `success` | `boolean` | 是 | — | 是否成功 |


<a id="toolstartedevent"></a>

### ToolStartedEvent

tool.started · 显示当前步骤与等待原因。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `tool.started` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`ToolStartedEventData`](schemas.md#toolstartedeventdata) | 是 | — | 显示当前步骤与等待原因。 |


<a id="toolstartedeventdata"></a>

### ToolStartedEventData

tool.started 载荷

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `stepId` | `string` | 是 | 非空 | 同一轮调用的关联编号 |
| `label` | `string` | 是 | 非空 | 展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 可展示阶段摘要 |


<a id="turnfinishedevent"></a>

### TurnFinishedEvent

turn.finished · 设置结束状态并开放后续输入。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `turn.finished` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Turn`](schemas.md#turn) | 是 | — | 设置结束状态并开放后续输入。 |


<a id="turnstartedevent"></a>

### TurnStartedEvent

turn.started · 创建或恢复回复气泡，按轮次定位。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `turn.started` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Turn`](schemas.md#turn) | 是 | — | 创建或恢复回复气泡，按轮次定位。 |


<a id="usermessageevent"></a>

### UserMessageEvent

user.message · 以服务端编号替换用户消息占位。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `type` | `string` | 是 | `user.message` | 与 SSE event 行完全一致 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `sessionId` | `string` | 是 | 1–128 字符 | 所属会话编号 |
| `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 所属任务，会话级回复为 null |
| `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `nodeId` | `null` | 是 | — | 执行节点，本事件固定 null |
| `payload` | [`Message`](schemas.md#message) | 是 | — | 以服务端编号替换用户消息占位。 |


