# 实时事件与断线恢复

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　全部一级页面、通知、任务对话与只读执行窗口

独立前端每个标签页维持一条工作空间级 SSE 连接。所有命令经普通 HTTP 提交。这条连接只接收变化。启动先读取 [DSH-01](dashboard.md#dsh-01) 的 `X-Event-Cursor`。回看节点过程使用 [EXE-02](execution.md#exe-02) 的 JSON 分页。

| 第五阶段接入情况 | 事件 | 后端联调提示 |
| --- | --- | --- |
| 已模拟发布和接收，共 24 种 | 下文 30 种事件中除以下 6 种外的全部，含 `stream.reset` | 对照具体帧验证断线补发、去重和快照恢复 |
| 兼容接收，1 种 | `loop.finished` | 前端有执行状态恢复处理，当前模拟服务未主动发送 |
| 已登记名称，5 种 | `session.task_bound`、`attachment.updated`、`engagement.updated`、`knowledge.updated`、`settings.updated` | 当前页面依靠 HTTP 写入结果和重查。仅发送这些事件还不能完成跨页面刷新 |

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [SSE-01](events.md#sse-01) | 订阅工作空间变更 | `GET /api/events` | SSE · text/event-stream | 连接后按游标顺序接续读取，支持断线补发。每帧 data 的结构见 EventEnvelope。 |

<a id="sse-01"></a>

## SSE-01　订阅工作空间变更

`GET /api/events`　SSE · text/event-stream　`subscribeEvents`

连接后按游标顺序接续读取，支持断线补发。每帧 data 的结构见 EventEnvelope。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `after` | `string` | 否 | 1–128 字符 | 从快照或最后已处理事件之后开始，省略从连接建立时开始 |
| `header` | `Last-Event-ID` | `string` | 否 | 1–128 字符 | 自动重连由浏览器发送，优先于 after |

### 成功响应

`200` · `text/event-stream` · `string`

每个 data 行是 [`EventEnvelope`](schemas.md#eventenvelope)，见下方逐事件说明。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/events?after=evt-108 HTTP/1.1
Host: ui.example.test
Accept: text/event-stream
```

```http
HTTP/1.1 200 OK
Content-Type: text/event-stream
X-Request-Id: req-7

id: evt-111
event: assistant.delta
data: {"eventId":"evt-111","type":"assistant.delta","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-13","index":1,"text":"已核对"}}


```

</details>


## 订阅与恢复

1. 在首次工作空间查询成功时保存响应头 `X-Event-Cursor`。用 `GET /api/events?after=evt-108` 接收该位置之后的事件。每次加载新窗口时先缓存到达的事件，快照就绪后按版本和事件编号合并。后续请求返回的游标不能直接推进整条连接。

2. 服务端按提交顺序发送 UTF-8 文本，每帧以空行结束。`id` 等于 JSON 的 `eventId`，`event` 等于 `type`。浏览器对下表中的每个命名事件注册监听。空闲时每 15 秒发送注释心跳 `: keepalive`，不占事件编号。

3. 只在事件成功合入本地状态后记住游标。编号不透明，禁止比较字典序或自行加一。断线显示最后同步时间，保留草稿。浏览器自动重连带 `Last-Event-ID`，该头优先于 after。若上一帧尚未处理成功，关闭原连接，用已确认游标建新连接。按 1、2、4、8 秒退避，最长 30 秒。

4. 重复事件按 eventId 忽略。相同资源只接受更高 version。发现版本跳跃、节点未知或增量断档，重新读取对应快照与历史。若游标不存在、过期或服务端发现缺口，发送 `stream.reset` 并关闭旧连接。客户端丢弃旧游标，以工作空间和当前页面快照重新建立连接。恢复时不自动重放决定、消息、生成或创建请求。

5. 消息增量按 sessionId、taskId、turnId、messageId 归类。index 由 1 开始，跳过已保存的 lastIndex 及更小值。完整消息以 messageId 覆盖气泡，终态后迟到的片段忽略。重试产生新 turnId。任务快照、回看节点和消息轮次使用各自的顺序字段。

6. 只读执行记录按 taskId、nodeId 和执行 round 分组。历史与实时记录用同一 eventId 去重，按 sequence 排列。切换节点不会触发任何调度。收到审批更新先替换记录，再重查任务、节点、待办和通知各自的计数。

## 事件目录

每一种事件都可单独解析。下表列出必须有值的关联编号，其他关联键仍需发送，值为 null。所有帧均含 eventId、type、occurredAt 和 payload。示例相互独立，时间与编号用于展示格式。

| 事件名 | 关联编号 | 载荷类型 | 前端行为 |
| --- | --- | --- | --- |
| [`turn.started`](#turnstartedevent) | 会话、回复，任务可空 | [`Turn`](schemas.md#turn) | 创建或恢复回复气泡，按轮次定位。 |
| [`user.message`](#usermessageevent) | 会话、回复，任务可空 | [`Message`](schemas.md#message) | 以服务端编号替换用户消息占位。 |
| [`assistant.delta`](#assistantdeltaevent) | 会话、回复，任务可空 | [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) | 按消息编号和 index 追加内容，从 1 连续增长。 |
| [`assistant.message`](#assistantmessageevent) | 会话、回复，任务可空 | [`Message`](schemas.md#message) | 用完整消息替换临时正文，保留引用。 |
| [`tool.started`](#toolstartedevent) | 会话、回复，任务可空 | [`ToolStartedEventData`](schemas.md#toolstartedeventdata) | 显示当前步骤与等待原因。 |
| [`tool.finished`](#toolfinishedevent) | 会话、回复，任务可空 | [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) | 按 stepId 更新结果摘要。 |
| [`turn.finished`](#turnfinishedevent) | 会话、回复，任务可空 | [`Turn`](schemas.md#turn) | 设置结束状态并开放后续输入。 |
| [`loop.finished`](#loopfinishedevent) | 会话、回复，任务可空 | [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) | 本轮调度收尾，核对关联任务快照。 |
| [`session.updated`](#sessionupdatedevent) | 会话 | [`Session`](schemas.md#session) | 刷新标题、置顶、归档和任务清单。 |
| [`session.task_bound`](#sessiontaskboundevent) | 会话、任务 | [`Task`](schemas.md#task) | 合并关联任务，刷新会话内可选对象。 |
| [`session.focus_changed`](#sessionfocuschangedevent) | 会话 | [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) | 只更新 Pi 的关注标记，不改变浏览或发送目标。 |
| [`attachment.updated`](#attachmentupdatedevent) | 会话 | [`Attachment`](schemas.md#attachment) | 更新文件清单和绑定任务。 |
| [`task.updated`](#taskupdatedevent) | 会话、任务 | [`Task`](schemas.md#task) | 更新列表、详情、阶段和可用操作。 |
| [`execution.node_updated`](#executionnodeupdatedevent) | 会话、任务、节点 | [`Node`](schemas.md#node) | 按节点版本更新状态，未知节点重取拓扑。 |
| [`execution.message`](#executionmessageevent) | 会话、任务、节点 | [`NodeRecord`](schemas.md#noderecord) | 按执行顺序合入只读窗口，内外 eventId 相同。 |
| [`intent.updated`](#intentupdatedevent) | 会话、任务、节点 | [`Intent`](schemas.md#intent) | 更新意图、依赖与阻塞说明。 |
| [`fact.created`](#factcreatedevent) | 会话、任务、节点 | [`Fact`](schemas.md#fact) | 补充事实并刷新统计。 |
| [`budget.updated`](#budgetupdatedevent) | 会话、任务 | [`BudgetUsage`](schemas.md#budgetusage) | 同步用量，保留已结束的历史记录。 |
| [`activity.created`](#activitycreatedevent) | 会话、任务 | [`Activity`](schemas.md#activity) | 追加任务活动，按载荷中的记录编号去重。 |
| [`approval.requested`](#approvalrequestedevent) | 会话、任务、节点 | [`Approval`](schemas.md#approval) | 显示待审，刷新节点与待办总数。 |
| [`approval.decided`](#approvaldecidedevent) | 会话、任务、节点 | [`Approval`](schemas.md#approval) | 同步已批准、已拒绝、过期或撤回，关闭旧确认框。 |
| [`evidence.created`](#evidencecreatedevent) | 会话、任务、节点 | [`Evidence`](schemas.md#evidence) | 更新归档清单和计数。 |
| [`finding.updated`](#findingupdatedevent) | 会话、任务 | [`Finding`](schemas.md#finding) | 刷新复核与受影响的报告。 |
| [`report.updated`](#reportupdatedevent) | 会话、任务 | [`ReportJob`](schemas.md#reportjob) | 同步作业状态，成功后按版本读取快照。 |
| [`notification.created`](#notificationcreatedevent) | 工作空间 | [`Notification`](schemas.md#notification) | 更新通知与角标。 |
| [`notification.read`](#notificationreadevent) | 工作空间 | [`ReadResult`](schemas.md#readresult) | 合并已读结果并更新未读总数。 |
| [`engagement.updated`](#engagementupdatedevent) | 工作空间 | [`Engagement`](schemas.md#engagement) | 刷新授权选项和待办，保留历史任务快照。 |
| [`knowledge.updated`](#knowledgeupdatedevent) | 工作空间 | [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata) | 刷新知识列表，历史引用仍使用原修订号。 |
| [`settings.updated`](#settingsupdatedevent) | 工作空间 | [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata) | 重新读取设置和创建选项，保留未提交内容。 |
| [`stream.reset`](#streamresetevent) | 工作空间 | [`StreamResetEventData`](schemas.md#streamreseteventdata) | 游标过期或不可识别，关闭连接并重新读取快照。 |

<a id="turnstartedevent"></a>

### turn.started

创建或恢复回复气泡，按轮次定位。　完整结构见 [`TurnStartedEvent`](schemas.md#turnstartedevent)，载荷字段如下。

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

```text
id: evt-109
event: turn.started
data: {"eventId":"evt-109","type":"turn.started","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"turnId":"turn-7","sessionId":"ses-01","taskId":"TSK-2026-048","userMessageId":"msg-12","assistantMessageId":"msg-13","attempt":1,"status":"streaming","reason":null,"retryable":false,"version":3}}

```


<a id="usermessageevent"></a>

### user.message

以服务端编号替换用户消息占位。　完整结构见 [`UserMessageEvent`](schemas.md#usermessageevent)，载荷字段如下。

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

```text
id: evt-110
event: user.message
data: {"eventId":"evt-110","type":"user.message","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-12","sessionId":"ses-01","turnId":"turn-7","taskId":"TSK-2026-048","sequence":12,"role":"user","text":"请汇总本次归档记录。","state":"complete","lastIndex":0,"replyTo":null,"citations":[{"documentId":"doc-7","revision":2,"title":"归档规范","latestRevision":3,"archived":false,"available":true,"reason":null}],"attachmentIds":["file-02"],"links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"createdAt":"2026-12-26T14:32:18+08:00","version":3}}

```


<a id="assistantdeltaevent"></a>

### assistant.delta

按消息编号和 index 追加内容，从 1 连续增长。　完整结构见 [`AssistantDeltaEvent`](schemas.md#assistantdeltaevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `messageId` | `string` | 是 | 1–128 字符 | 消息编号 |
| `index` | `integer` | 是 | ≥ 1 | 该消息内增量序号 |
| `text` | `string` | 是 | 非空 | 新增文本片段 |

```text
id: evt-111
event: assistant.delta
data: {"eventId":"evt-111","type":"assistant.delta","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-13","index":1,"text":"已核对"}}

```


<a id="assistantmessageevent"></a>

### assistant.message

用完整消息替换临时正文，保留引用。　完整结构见 [`AssistantMessageEvent`](schemas.md#assistantmessageevent)，载荷字段如下。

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

```text
id: evt-112
event: assistant.message
data: {"eventId":"evt-112","type":"assistant.message","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-13","sessionId":"ses-01","turnId":"turn-7","taskId":"TSK-2026-048","sequence":13,"role":"assistant","text":"已核对。","state":"complete","lastIndex":2,"replyTo":"msg-12","citations":[{"documentId":"doc-7","revision":2,"title":"归档规范","latestRevision":3,"archived":false,"available":true,"reason":null}],"attachmentIds":["file-02"],"links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"createdAt":"2026-12-26T14:32:18+08:00","version":4}}

```


<a id="toolstartedevent"></a>

### tool.started

显示当前步骤与等待原因。　完整结构见 [`ToolStartedEvent`](schemas.md#toolstartedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `stepId` | `string` | 是 | 非空 | 同一轮调用的关联编号 |
| `label` | `string` | 是 | 非空 | 展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 可展示阶段摘要 |

```text
id: evt-113
event: tool.started
data: {"eventId":"evt-113","type":"tool.started","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"stepId":"step-3","label":"读取归档摘要","summary":"记录说明"}}

```


<a id="toolfinishedevent"></a>

### tool.finished

按 stepId 更新结果摘要。　完整结构见 [`ToolFinishedEvent`](schemas.md#toolfinishedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `stepId` | `string` | 是 | 非空 | 同一轮调用的关联编号 |
| `label` | `string` | 是 | 非空 | 展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 可展示阶段摘要 |
| `success` | `boolean` | 是 | — | 是否成功 |

```text
id: evt-114
event: tool.finished
data: {"eventId":"evt-114","type":"tool.finished","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"stepId":"step-3","label":"读取归档摘要","summary":"记录说明","success":true}}

```


<a id="turnfinishedevent"></a>

### turn.finished

设置结束状态并开放后续输入。　完整结构见 [`TurnFinishedEvent`](schemas.md#turnfinishedevent)，载荷字段如下。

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

```text
id: evt-115
event: turn.finished
data: {"eventId":"evt-115","type":"turn.finished","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"turnId":"turn-7","sessionId":"ses-01","taskId":"TSK-2026-048","userMessageId":"msg-12","assistantMessageId":"msg-13","attempt":1,"status":"completed","reason":null,"retryable":false,"version":4}}

```


<a id="loopfinishedevent"></a>

### loop.finished

本轮调度收尾，核对关联任务快照。　完整结构见 [`LoopFinishedEvent`](schemas.md#loopfinishedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `status` | `string` | 是 | `completed` / `failed` / `cancelled` / `blocked` / `max-iterations` / `aborted` | 调度终态 |
| `iterations` | `integer` | 是 | ≥ 0 | 实际迭代次数 |
| `reason` | `string` | 否 | 1–500 字符 | 收尾原因 |

```text
id: evt-116
event: loop.finished
data: {"eventId":"evt-116","type":"loop.finished","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"status":"completed","iterations":1}}

```


<a id="sessionupdatedevent"></a>

### session.updated

刷新标题、置顶、归档和任务清单。　完整结构见 [`SessionUpdatedEvent`](schemas.md#sessionupdatedevent)，载荷字段如下。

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

```text
id: evt-117
event: session.updated
data: {"eventId":"evt-117","type":"session.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":null,"turnId":null,"nodeId":null,"payload":{"sessionId":"ses-01","title":"文档复核","state":"open","pinned":true,"activeTaskId":"TSK-2026-048","taskIds":["TSK-2026-048"],"lastActivityAt":"2026-12-26T14:35:00+08:00","version":3}}

```


<a id="sessiontaskboundevent"></a>

### session.task_bound

合并关联任务，刷新会话内可选对象。　完整结构见 [`SessionTaskBoundEvent`](schemas.md#sessiontaskboundevent)，载荷字段如下。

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

```text
id: evt-118
event: session.task_bound
data: {"eventId":"evt-118","type":"session.task_bound","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"taskId":"TSK-2026-048","sessionId":"ses-01","engagementId":"AUTH-048","engagementName":"内部资料复核","pendingApprovalIds":[],"lastActivity":"已整理归档记录","progressBasis":"已完成步骤占已规划步骤比例","name":"文档站基线复核","kind":"general","status":"draft","progress":0,"phase":"待开始","waitReason":null,"pendingApprovals":0,"actions":["start","configure"],"version":1,"updatedAt":"2026-12-26T14:35:00+08:00"}}

```


<a id="sessionfocuschangedevent"></a>

### session.focus_changed

只更新 Pi 的关注标记，不改变浏览或发送目标。　完整结构见 [`SessionFocusChangedEvent`](schemas.md#sessionfocuschangedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `activeTaskId` | `string` 或 `null` | 是 | 1–128 字符 | Pi 当前关注的关联任务，可为空 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

```text
id: evt-119
event: session.focus_changed
data: {"eventId":"evt-119","type":"session.focus_changed","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":null,"turnId":null,"nodeId":null,"payload":{"activeTaskId":"TSK-2026-048","version":3}}

```


<a id="attachmentupdatedevent"></a>

### attachment.updated

更新文件清单和绑定任务。　完整结构见 [`AttachmentUpdatedEvent`](schemas.md#attachmentupdatedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `attachmentId` | `string` | 是 | 1–128 字符 | 会话附件编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件信息 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

```text
id: evt-120
event: attachment.updated
data: {"eventId":"evt-120","type":"attachment.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":null,"turnId":null,"nodeId":null,"payload":{"attachmentId":"file-02","sessionId":"ses-01","file":{"name":"review.md","mediaType":"text/markdown","bytes":1536,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"taskIds":["TSK-2026-048"],"createdAt":"2026-12-26T14:32:18+08:00","version":3}}

```


<a id="taskupdatedevent"></a>

### task.updated

更新列表、详情、阶段和可用操作。　完整结构见 [`TaskUpdatedEvent`](schemas.md#taskupdatedevent)，载荷字段如下。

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

```text
id: evt-121
event: task.updated
data: {"eventId":"evt-121","type":"task.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"taskId":"TSK-2026-048","sessionId":"ses-01","engagementId":"AUTH-048","engagementName":"内部资料复核","pendingApprovalIds":["APR-012"],"lastActivity":"已整理归档记录","progressBasis":"已完成步骤占已规划步骤比例","name":"文档站基线复核","kind":"general","status":"active","progress":42,"phase":"整理记录","waitReason":null,"pendingApprovals":1,"actions":["pause","end"],"version":3,"updatedAt":"2026-12-26T14:35:00+08:00"}}

```


<a id="executionnodeupdatedevent"></a>

### execution.node_updated

按节点版本更新状态，未知节点重取拓扑。　完整结构见 [`ExecutionNodeUpdatedEvent`](schemas.md#executionnodeupdatedevent)，载荷字段如下。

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

```text
id: evt-122
event: execution.node_updated
data: {"eventId":"evt-122","type":"execution.node_updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"role":"pi","label":"Worker 03","modelId":"local.a","assignment":"记录说明","status":"waiting","waitReason":"等待确认","approvalId":"APR-012","version":3,"updatedAt":"2026-12-26T14:32:18+08:00"}}

```


<a id="executionmessageevent"></a>

### execution.message

按执行顺序合入只读窗口，内外 eventId 相同。　完整结构见 [`ExecutionMessageEvent`](schemas.md#executionmessageevent)，载荷字段如下。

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

```text
id: evt-123
event: execution.message
data: {"eventId":"evt-123","type":"execution.message","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"eventId":"evt-123","taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"sequence":9,"occurredAt":"2026-12-26T14:32:18+08:00","sender":"Worker 03","receiver":"Planner","kind":"feedback","summary":"归档目录已核对，等待确认摘要。","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}]}}

```


<a id="intentupdatedevent"></a>

### intent.updated

更新意图、依赖与阻塞说明。　完整结构见 [`IntentUpdatedEvent`](schemas.md#intentupdatedevent)，载荷字段如下。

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

```text
id: evt-124
event: intent.updated
data: {"eventId":"evt-124","type":"intent.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"intentId":"INT-011","taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"title":"文档站基线复核","summary":"记录说明","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"version":3,"updatedAt":"2026-12-26T14:32:18+08:00","status":"blocked","reason":"记录说明","dependsOn":[]}}

```


<a id="factcreatedevent"></a>

### fact.created

补充事实并刷新统计。　完整结构见 [`FactCreatedEvent`](schemas.md#factcreatedevent)，载荷字段如下。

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

```text
id: evt-125
event: fact.created
data: {"eventId":"evt-125","type":"fact.created","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"factId":"FACT-016","taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"title":"文档站基线复核","summary":"记录说明","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"version":3,"updatedAt":"2026-12-26T14:32:18+08:00","source":"operator_input","confidence":"observed","evidenceIds":["EV-034"]}}

```


<a id="budgetupdatedevent"></a>

### budget.updated

同步用量，保留已结束的历史记录。　完整结构见 [`BudgetUpdatedEvent`](schemas.md#budgetupdatedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `limits` | [`Budget`](schemas.md#budget) | 是 | — | 预算上限 |
| `activeWorkers` | `integer` | 是 | ≥ 0 | 当前并发数 |
| `usedTurns` | `integer` | 是 | ≥ 0 | 累计使用轮次 |
| `usedCalls` | `integer` | 是 | ≥ 0 | 累计调用次数 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

```text
id: evt-126
event: budget.updated
data: {"eventId":"evt-126","type":"budget.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"limits":{"workers":3,"turns":40,"calls":100},"activeWorkers":1,"usedTurns":2,"usedCalls":3,"version":3}}

```


<a id="activitycreatedevent"></a>

### activity.created

追加任务活动，按载荷中的记录编号去重。　完整结构见 [`ActivityCreatedEvent`](schemas.md#activitycreatedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `kind` | `string` | 是 | `task` / `node` / `approval` / `intent` / `evidence` / `finding` / `report` / `note` | 记录类别 |
| `actor` | `string` | 是 | 非空 | 来源展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏内容 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |

```text
id: evt-127
event: activity.created
data: {"eventId":"evt-127","type":"activity.created","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"taskId":"TSK-2026-048","eventId":"evt-109","kind":"note","actor":"操作员","summary":"记录说明","occurredAt":"2026-12-26T14:32:18+08:00","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}]}}

```


<a id="approvalrequestedevent"></a>

### approval.requested

显示待审，刷新节点与待办总数。　完整结构见 [`ApprovalRequestedEvent`](schemas.md#approvalrequestedevent)，载荷字段如下。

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

```text
id: evt-128
event: approval.requested
data: {"eventId":"evt-128","type":"approval.requested","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"approvalId":"APR-012","sessionId":"ses-01","taskId":"TSK-2026-048","nodeId":"node-w03","engagementId":"AUTH-048","version":3,"engagementVersion":3,"title":"写入审计摘要","initiator":"Worker 03","scope":"归档目录","preview":"归档摘要，共 3 项。","status":"pending","createdAt":"2026-12-26T14:32:18+08:00","expiresAt":"2026-12-26T15:00:00+08:00","serverTime":"2026-12-26T14:35:00+08:00","result":null}}

```


<a id="approvaldecidedevent"></a>

### approval.decided

同步已批准、已拒绝、过期或撤回，关闭旧确认框。　完整结构见 [`ApprovalDecidedEvent`](schemas.md#approvaldecidedevent)，载荷字段如下。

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

```text
id: evt-129
event: approval.decided
data: {"eventId":"evt-129","type":"approval.decided","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"approvalId":"APR-012","sessionId":"ses-01","taskId":"TSK-2026-048","nodeId":"node-w03","engagementId":"AUTH-048","version":4,"engagementVersion":3,"title":"写入审计摘要","initiator":"Worker 03","scope":"归档目录","preview":"归档摘要，共 3 项。","status":"approved","createdAt":"2026-12-26T14:32:18+08:00","expiresAt":"2026-12-26T15:00:00+08:00","serverTime":"2026-12-26T14:35:00+08:00","result":{"source":"operator","actor":"复核员","decidedAt":"2026-12-26T14:35:00+08:00","note":"核对完成","effect":"步骤已确认，等待任务继续。"}}}

```


<a id="evidencecreatedevent"></a>

### evidence.created

更新归档清单和计数。　完整结构见 [`EvidenceCreatedEvent`](schemas.md#evidencecreatedevent)，载荷字段如下。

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

```text
id: evt-130
event: evidence.created
data: {"eventId":"evt-130","type":"evidence.created","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"evidenceId":"EV-034","taskId":"TSK-2026-048","nodeId":"node-w03","title":"脱敏审计日志","type":"log","source":"Worker 03","file":{"name":"review.md","mediaType":"text/markdown","bytes":1536,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"summary":"记录说明","collectedAt":"2026-12-26T14:32:18+08:00","findingIds":["F-001"],"starred":false,"state":"ready","downloadable":true,"version":3}}

```


<a id="findingupdatedevent"></a>

### finding.updated

刷新复核与受影响的报告。　完整结构见 [`FindingUpdatedEvent`](schemas.md#findingupdatedevent)，载荷字段如下。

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

```text
id: evt-131
event: finding.updated
data: {"eventId":"evt-131","type":"finding.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"findingId":"F-001","taskId":"TSK-2026-048","title":"归档说明缺项","severity":"medium","status":"candidate","summary":"记录说明","advice":"补齐复核记录。","evidenceIds":["EV-034"],"createdAt":"2026-12-26T14:32:18+08:00","version":3,"history":[],"staleReportIds":[]}}

```


<a id="reportupdatedevent"></a>

### report.updated

同步作业状态，成功后按版本读取快照。　完整结构见 [`ReportUpdatedEvent`](schemas.md#reportupdatedevent)，载荷字段如下。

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

```text
id: evt-132
event: report.updated
data: {"eventId":"evt-132","type":"report.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"jobId":"gen-17","taskId":"TSK-2026-048","reportId":"rpt-48","status":"succeeded","version":3,"previousVersion":2,"retryable":false,"reason":null,"updatedAt":"2026-12-26T14:35:00+08:00"}}

```


<a id="notificationcreatedevent"></a>

### notification.created

更新通知与角标。　完整结构见 [`NotificationCreatedEvent`](schemas.md#notificationcreatedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationId` | `string` | 是 | 1–128 字符 | 通知编号 |
| `kind` | `string` | 是 | `approval` / `finding` / `expiry` | 审批、发现或业务授权到期 |
| `title` | `string` | 是 | 非空 | 通知标题 |
| `target` | [`ResourceRef`](schemas.md#resourceref) | 是 | — | 关联详情入口 |
| `read` | `boolean` | 是 | — | 是否已读 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

```text
id: evt-133
event: notification.created
data: {"eventId":"evt-133","type":"notification.created","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"notificationId":"nt-80","kind":"approval","title":"待审批 · 写入审计摘要","target":{"type":"approval","id":"APR-012","label":"写入审计摘要"},"read":false,"createdAt":"2026-12-26T14:32:18+08:00","version":3}}

```


<a id="notificationreadevent"></a>

### notification.read

合并已读结果并更新未读总数。　完整结构见 [`NotificationReadEvent`](schemas.md#notificationreadevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 通知编号列表 |
| `unreadCount` | `integer` | 是 | ≥ 0 | 剩余未读总数 |

```text
id: evt-134
event: notification.read
data: {"eventId":"evt-134","type":"notification.read","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"notificationIds":["nt-80"],"unreadCount":0}}

```


<a id="engagementupdatedevent"></a>

### engagement.updated

刷新授权选项和待办，保留历史任务快照。　完整结构见 [`EngagementUpdatedEvent`](schemas.md#engagementupdatedevent)，载荷字段如下。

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

```text
id: evt-135
event: engagement.updated
data: {"eventId":"evt-135","type":"engagement.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"engagementId":"AUTH-048","name":"内部资料复核","owner":"文档组","scope":"已归档文档集合","exclusions":["未发布资料"],"validFrom":"2026-12-01","validTo":"2026-12-31","policy":"confirm_write","version":3,"status":"active","usable":true,"reason":null,"taskIds":["TSK-2026-048"],"updatedAt":"2026-12-26T14:32:18+08:00"}}

```


<a id="knowledgeupdatedevent"></a>

### knowledge.updated

刷新知识列表，历史引用仍使用原修订号。　完整结构见 [`KnowledgeUpdatedEvent`](schemas.md#knowledgeupdatedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 最新文档修订号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `archived` | `boolean` | 是 | — | 是否归档 |

```text
id: evt-136
event: knowledge.updated
data: {"eventId":"evt-136","type":"knowledge.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"documentId":"doc-7","revision":2,"version":3,"archived":false}}

```


<a id="settingsupdatedevent"></a>

### settings.updated

重新读取设置和创建选项，保留未提交内容。　完整结构见 [`SettingsUpdatedEvent`](schemas.md#settingsupdatedevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |

```text
id: evt-137
event: settings.updated
data: {"eventId":"evt-137","type":"settings.updated","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"version":3,"defaultsVersion":3}}

```


<a id="streamresetevent"></a>

### stream.reset

游标过期或不可识别，关闭连接并重新读取快照。　完整结构见 [`StreamResetEvent`](schemas.md#streamresetevent)，载荷字段如下。

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reason` | `string` | 是 | `expired` / `unknown` / `gap` | 超出保留窗口、未知游标或记录缺失 |

```text
id: evt-138
event: stream.reset
data: {"eventId":"evt-138","type":"stream.reset","occurredAt":"2026-12-26T14:32:18+08:00","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"reason":"expired"}}

```

