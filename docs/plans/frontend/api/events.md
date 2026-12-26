# 实时事件与断线恢复

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

`GET /api/events` 是唯一的实时流。每个浏览器标签页建立一条工作空间连接。首版 **22 种 MUST，8 种 RESERVED**。下表与 OpenAPI 的 `x-mvp-events` 和每帧的 `x-mvp-status` 对应。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [SSE-01](events.md#sse-01) | 订阅工作空间变更 | `GET /api/events` | SSE · 22 MUST + 8 RESERVED | `200` [`EventEnvelope`](schemas.md#eventenvelope) |

<a id="sse-01"></a>

## SSE-01　订阅工作空间变更

`GET /api/events`　SSE · 22 MUST + 8 RESERVED　`subscribeEvents`

单向工作空间事件流。22 种 MUST 按触发条件推送，8 种 RESERVED 不要求发送。保留至少 24 小时，空闲 15 秒注释心跳。Last-Event-ID 优先于 after。游标失效发送 stream.reset 后关闭。 工作空间单向长连接。Last-Event-ID 优先于 after，二者都省略时从当前开始。逐帧解析 data，游标失效时处理 stream.reset。

### 请求参数

[含嵌套字段的参数表](parameters.md#sse-01)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| query | `after` | `string` | 否 | 从快照或最后已处理事件之后开始，省略从连接建立时开始 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Last-Event-ID` | `string` | 否 | 自动重连由浏览器发送，优先于 after · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `text/event-stream` · [`EventEnvelope`](schemas.md#eventenvelope)

按 `type` 区分 30 种帧，见 [SSE 事件表](events.md#event-list)。每种帧的关联字段不可省略，具体类型可为固定 `null`。

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
data: {"eventId":"evt-111","type":"assistant.delta","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-13","index":1,"text":"已核对"}}

```

</details>

## 订阅与恢复

1. DSH-01 快照包含 `X-Event-Cursor`。从 `after` 之后按提交顺序补发，`Last-Event-ID` 优先，二者均无时从连接建立时开始。后续资源查询不能直接推进工作空间游标。
2. UTF-8 文本逐帧刷新，`id` 与 `eventId` 相同，`event` 与 `type` 相同，单行 `data` 是完整 JSON，空行结束。每 15 秒空闲时发送一次 `: keepalive` 注释和空行。
3. 至少保留 24 小时。消费后按 `eventId` 去重并推进游标，增量按 `messageId + index` 拼接。遇到未知游标、过期或缺口，发送 `stream.reset` 并关闭，客户端重新获取快照，保留草稿且不自动重放写请求。
4. MUST 表示服务端支持并在相应条件出现时发送。`loop.finished` 只适用于存在循环结果的情况，`single` 的普通回复以 `turn.finished` 收尾。RESERVED 只保留帧结构，首版不依赖其到达。
5. 第五阶段模拟端的事件消费范围不同。首次真实联调需补测 `session.task_bound`、`attachment.updated` 和 `loop.finished`。

<a id="event-list"></a>

## 事件分级与样例

| 级别 | 名称 | payload | 触发语义 |
| --- | --- | --- | --- |
| MUST | [`turn.started`](#turnstartedevent) | [`Turn`](schemas.md#turn) | 创建或恢复回复气泡，按轮次定位。 |
| MUST | [`user.message`](#usermessageevent) | [`Message`](schemas.md#message) | 以服务端编号替换用户消息占位。 |
| MUST | [`assistant.delta`](#assistantdeltaevent) | [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata) | 按消息编号和 index 追加内容，从 1 连续增长。 |
| MUST | [`assistant.message`](#assistantmessageevent) | [`Message`](schemas.md#message) | 用完整消息替换临时正文，保留引用。 |
| MUST | [`tool.started`](#toolstartedevent) | [`ToolStartedEventData`](schemas.md#toolstartedeventdata) | 显示当前步骤与等待原因。 |
| MUST | [`tool.finished`](#toolfinishedevent) | [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata) | 按 stepId 更新结果摘要。 |
| MUST | [`turn.finished`](#turnfinishedevent) | [`Turn`](schemas.md#turn) | 设置结束状态并开放后续输入。 |
| MUST | [`loop.finished`](#loopfinishedevent) | [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata) | 本轮调度收尾，核对关联任务快照。 |
| MUST | [`session.updated`](#sessionupdatedevent) | [`Session`](schemas.md#session) | 刷新标题、置顶、归档和任务清单。 |
| MUST | [`session.task_bound`](#sessiontaskboundevent) | [`Task`](schemas.md#task) | 合并关联任务，刷新会话内可选对象。 |
| MUST | [`session.focus_changed`](#sessionfocuschangedevent) | [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata) | 只更新 Pi 的关注标记，不改变浏览或发送目标。 |
| MUST | [`attachment.updated`](#attachmentupdatedevent) | [`Attachment`](schemas.md#attachment) | 更新文件清单和绑定任务。 |
| MUST | [`task.updated`](#taskupdatedevent) | [`Task`](schemas.md#task) | 更新列表、详情、阶段和可用操作。 |
| MUST | [`execution.node_updated`](#executionnodeupdatedevent) | [`Node`](schemas.md#node) | 按节点版本更新状态，未知节点重取拓扑。 |
| MUST | [`execution.message`](#executionmessageevent) | [`NodeRecord`](schemas.md#noderecord) | 按执行顺序合入只读窗口，内外 eventId 相同。 |
| MUST | [`intent.updated`](#intentupdatedevent) | [`Intent`](schemas.md#intent) | 更新意图、依赖与阻塞说明。 |
| MUST | [`fact.created`](#factcreatedevent) | [`Fact`](schemas.md#fact) | 补充事实并刷新统计。 |
| MUST | [`budget.updated`](#budgetupdatedevent) | [`BudgetUsage`](schemas.md#budgetusage) | 同步用量，保留已结束的历史记录。 |
| MUST | [`activity.created`](#activitycreatedevent) | [`Activity`](schemas.md#activity) | 追加任务活动，按载荷中的记录编号去重。 |
| MUST | [`approval.requested`](#approvalrequestedevent) | [`Approval`](schemas.md#approval) | 显示待审，刷新节点与待办总数。 |
| MUST | [`approval.decided`](#approvaldecidedevent) | [`Approval`](schemas.md#approval) | 同步已批准、已拒绝、过期或撤回，关闭旧确认框。 |
| RESERVED | [`evidence.created`](#evidencecreatedevent) | [`Evidence`](schemas.md#evidence) | 更新归档清单和计数。 |
| RESERVED | [`finding.updated`](#findingupdatedevent) | [`Finding`](schemas.md#finding) | 刷新复核与受影响的报告。 |
| RESERVED | [`report.updated`](#reportupdatedevent) | [`ReportJob`](schemas.md#reportjob) | 同步作业状态，成功后按版本读取快照。 |
| RESERVED | [`notification.created`](#notificationcreatedevent) | [`Notification`](schemas.md#notification) | 更新通知与角标。 |
| RESERVED | [`notification.read`](#notificationreadevent) | [`ReadResult`](schemas.md#readresult) | 合并已读结果并更新未读总数。 |
| RESERVED | [`engagement.updated`](#engagementupdatedevent) | [`Engagement`](schemas.md#engagement) | 刷新授权选项和待办，保留历史任务快照。 |
| RESERVED | [`knowledge.updated`](#knowledgeupdatedevent) | [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata) | 刷新知识列表，历史引用仍使用原修订号。 |
| RESERVED | [`settings.updated`](#settingsupdatedevent) | [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata) | 重新读取设置和创建选项，保留未提交内容。 |
| MUST | [`stream.reset`](#streamresetevent) | [`StreamResetEventData`](schemas.md#streamreseteventdata) | 游标过期或不可识别，关闭连接并重新读取快照。 |

<a id="turnstartedevent"></a>

### turn.started · MUST

创建或恢复回复气泡，按轮次定位。　完整帧 [`TurnStartedEvent`](schemas.md#turnstartedevent)，载荷 [`Turn`](schemas.md#turn)。

```text
id: evt-109
event: turn.started
data: {"eventId":"evt-109","type":"turn.started","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"turnId":"turn-7","sessionId":"ses-01","taskId":"TSK-2026-048","userMessageId":"msg-12","assistantMessageId":"msg-13","attempt":1,"status":"streaming","reason":null,"retryable":false,"version":3}}
```


<a id="usermessageevent"></a>

### user.message · MUST

以服务端编号替换用户消息占位。　完整帧 [`UserMessageEvent`](schemas.md#usermessageevent)，载荷 [`Message`](schemas.md#message)。

```text
id: evt-110
event: user.message
data: {"eventId":"evt-110","type":"user.message","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-12","sessionId":"ses-01","turnId":"turn-7","taskId":"TSK-2026-048","sequence":12,"role":"user","text":"请汇总本次归档记录。","state":"complete","lastIndex":0,"replyTo":null,"citations":[{"documentId":"doc-7","revision":2,"title":"归档规范","latestRevision":3,"archived":false,"available":true,"reason":null}],"attachmentIds":["file-02"],"links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"createdAt":"2026-12-26T06:32:18Z","version":3}}
```


<a id="assistantdeltaevent"></a>

### assistant.delta · MUST

按消息编号和 index 追加内容，从 1 连续增长。　完整帧 [`AssistantDeltaEvent`](schemas.md#assistantdeltaevent)，载荷 [`AssistantDeltaEventData`](schemas.md#assistantdeltaeventdata)。

```text
id: evt-111
event: assistant.delta
data: {"eventId":"evt-111","type":"assistant.delta","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-13","index":1,"text":"已核对"}}
```


<a id="assistantmessageevent"></a>

### assistant.message · MUST

用完整消息替换临时正文，保留引用。　完整帧 [`AssistantMessageEvent`](schemas.md#assistantmessageevent)，载荷 [`Message`](schemas.md#message)。

```text
id: evt-112
event: assistant.message
data: {"eventId":"evt-112","type":"assistant.message","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"messageId":"msg-13","sessionId":"ses-01","turnId":"turn-7","taskId":"TSK-2026-048","sequence":13,"role":"assistant","text":"已核对。","state":"complete","lastIndex":2,"replyTo":"msg-12","citations":[{"documentId":"doc-7","revision":2,"title":"归档规范","latestRevision":3,"archived":false,"available":true,"reason":null}],"attachmentIds":["file-02"],"links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"createdAt":"2026-12-26T06:32:18Z","version":4}}
```


<a id="toolstartedevent"></a>

### tool.started · MUST

显示当前步骤与等待原因。　完整帧 [`ToolStartedEvent`](schemas.md#toolstartedevent)，载荷 [`ToolStartedEventData`](schemas.md#toolstartedeventdata)。

```text
id: evt-113
event: tool.started
data: {"eventId":"evt-113","type":"tool.started","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"stepId":"step-3","label":"读取归档摘要","summary":"记录说明"}}
```


<a id="toolfinishedevent"></a>

### tool.finished · MUST

按 stepId 更新结果摘要。　完整帧 [`ToolFinishedEvent`](schemas.md#toolfinishedevent)，载荷 [`ToolFinishedEventData`](schemas.md#toolfinishedeventdata)。

```text
id: evt-114
event: tool.finished
data: {"eventId":"evt-114","type":"tool.finished","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"stepId":"step-3","label":"读取归档摘要","summary":"记录说明","success":true}}
```


<a id="turnfinishedevent"></a>

### turn.finished · MUST

设置结束状态并开放后续输入。　完整帧 [`TurnFinishedEvent`](schemas.md#turnfinishedevent)，载荷 [`Turn`](schemas.md#turn)。

```text
id: evt-115
event: turn.finished
data: {"eventId":"evt-115","type":"turn.finished","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"turnId":"turn-7","sessionId":"ses-01","taskId":"TSK-2026-048","userMessageId":"msg-12","assistantMessageId":"msg-13","attempt":1,"status":"completed","reason":null,"retryable":false,"version":4}}
```


<a id="loopfinishedevent"></a>

### loop.finished · MUST

本轮调度收尾，核对关联任务快照。　完整帧 [`LoopFinishedEvent`](schemas.md#loopfinishedevent)，载荷 [`LoopFinishedEventData`](schemas.md#loopfinishedeventdata)。

```text
id: evt-116
event: loop.finished
data: {"eventId":"evt-116","type":"loop.finished","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":"turn-7","nodeId":null,"payload":{"status":"completed","iterations":1}}
```


<a id="sessionupdatedevent"></a>

### session.updated · MUST

刷新标题、置顶、归档和任务清单。　完整帧 [`SessionUpdatedEvent`](schemas.md#sessionupdatedevent)，载荷 [`Session`](schemas.md#session)。

```text
id: evt-117
event: session.updated
data: {"eventId":"evt-117","type":"session.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":null,"turnId":null,"nodeId":null,"payload":{"sessionId":"ses-01","title":"文档复核","state":"open","pinned":true,"activeTaskId":"TSK-2026-048","taskIds":["TSK-2026-048"],"lastActivityAt":"2026-12-26T06:35:00Z","version":3,"approvalMode":"human","loopMode":"single","maxLoopIterations":8,"budgetEnvelope":{"maxTotalTurns":45,"maxTotalToolCalls":240,"maxTopups":2}}}
```


<a id="sessiontaskboundevent"></a>

### session.task_bound · MUST

合并关联任务，刷新会话内可选对象。　完整帧 [`SessionTaskBoundEvent`](schemas.md#sessiontaskboundevent)，载荷 [`Task`](schemas.md#task)。

```text
id: evt-118
event: session.task_bound
data: {"eventId":"evt-118","type":"session.task_bound","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"taskId":"TSK-2026-048","sessionId":"ses-01","engagementId":"AUTH-048","engagementName":"内部资料复核","pendingApprovalIds":[],"lastActivity":"已整理归档记录","progressBasis":"已完成步骤占已规划步骤比例","name":"文档站基线复核","kind":"general","status":"draft","progress":0,"phase":"待开始","waitReason":null,"pendingApprovals":0,"actions":["start"],"version":1,"updatedAt":"2026-12-26T06:35:00Z"}}
```


<a id="sessionfocuschangedevent"></a>

### session.focus_changed · MUST

只更新 Pi 的关注标记，不改变浏览或发送目标。　完整帧 [`SessionFocusChangedEvent`](schemas.md#sessionfocuschangedevent)，载荷 [`SessionFocusChangedEventData`](schemas.md#sessionfocuschangedeventdata)。

```text
id: evt-119
event: session.focus_changed
data: {"eventId":"evt-119","type":"session.focus_changed","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":null,"turnId":null,"nodeId":null,"payload":{"activeTaskId":"TSK-2026-048","version":3}}
```


<a id="attachmentupdatedevent"></a>

### attachment.updated · MUST

更新文件清单和绑定任务。　完整帧 [`AttachmentUpdatedEvent`](schemas.md#attachmentupdatedevent)，载荷 [`Attachment`](schemas.md#attachment)。

```text
id: evt-120
event: attachment.updated
data: {"eventId":"evt-120","type":"attachment.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":null,"turnId":null,"nodeId":null,"payload":{"attachmentId":"file-02","sessionId":"ses-01","file":{"name":"review.md","mediaType":"text/markdown","bytes":1536,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"taskIds":["TSK-2026-048"],"createdAt":"2026-12-26T06:32:18Z","version":3}}
```


<a id="taskupdatedevent"></a>

### task.updated · MUST

更新列表、详情、阶段和可用操作。　完整帧 [`TaskUpdatedEvent`](schemas.md#taskupdatedevent)，载荷 [`Task`](schemas.md#task)。

```text
id: evt-121
event: task.updated
data: {"eventId":"evt-121","type":"task.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"taskId":"TSK-2026-048","sessionId":"ses-01","engagementId":"AUTH-048","engagementName":"内部资料复核","pendingApprovalIds":["APR-012"],"lastActivity":"已整理归档记录","progressBasis":"已完成步骤占已规划步骤比例","name":"文档站基线复核","kind":"general","status":"active","progress":42,"phase":"整理记录","waitReason":null,"pendingApprovals":1,"actions":["pause","end"],"version":3,"updatedAt":"2026-12-26T06:35:00Z"}}
```


<a id="executionnodeupdatedevent"></a>

### execution.node_updated · MUST

按节点版本更新状态，未知节点重取拓扑。　完整帧 [`ExecutionNodeUpdatedEvent`](schemas.md#executionnodeupdatedevent)，载荷 [`Node`](schemas.md#node)。

```text
id: evt-122
event: execution.node_updated
data: {"eventId":"evt-122","type":"execution.node_updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"role":"pi","label":"Worker 03","modelId":"local.a","assignment":"记录说明","status":"waiting","waitReason":"等待确认","approvalId":"APR-012","version":3,"updatedAt":"2026-12-26T06:32:18Z"}}
```


<a id="executionmessageevent"></a>

### execution.message · MUST

按执行顺序合入只读窗口，内外 eventId 相同。　完整帧 [`ExecutionMessageEvent`](schemas.md#executionmessageevent)，载荷 [`NodeRecord`](schemas.md#noderecord)。

```text
id: evt-123
event: execution.message
data: {"eventId":"evt-123","type":"execution.message","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"eventId":"evt-123","taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"sequence":9,"occurredAt":"2026-12-26T06:32:18Z","sender":"Worker 03","receiver":"Planner","kind":"feedback","summary":"归档目录已核对，等待确认摘要。","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}]}}
```


<a id="intentupdatedevent"></a>

### intent.updated · MUST

更新意图、依赖与阻塞说明。　完整帧 [`IntentUpdatedEvent`](schemas.md#intentupdatedevent)，载荷 [`Intent`](schemas.md#intent)。

```text
id: evt-124
event: intent.updated
data: {"eventId":"evt-124","type":"intent.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"intentId":"INT-011","taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"title":"文档站基线复核","summary":"记录说明","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"version":3,"updatedAt":"2026-12-26T06:32:18Z","status":"blocked","reason":"记录说明","dependsOn":[]}}
```


<a id="factcreatedevent"></a>

### fact.created · MUST

补充事实并刷新统计。　完整帧 [`FactCreatedEvent`](schemas.md#factcreatedevent)，载荷 [`Fact`](schemas.md#fact)。

```text
id: evt-125
event: fact.created
data: {"eventId":"evt-125","type":"fact.created","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"factId":"FACT-016","taskId":"TSK-2026-048","nodeId":"node-w03","round":2,"title":"文档站基线复核","summary":"记录说明","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}],"version":3,"updatedAt":"2026-12-26T06:32:18Z","source":"operator_input","confidence":"observed","evidenceIds":["EV-034"]}}
```


<a id="budgetupdatedevent"></a>

### budget.updated · MUST

同步用量，保留已结束的历史记录。　完整帧 [`BudgetUpdatedEvent`](schemas.md#budgetupdatedevent)，载荷 [`BudgetUsage`](schemas.md#budgetusage)。

```text
id: evt-126
event: budget.updated
data: {"eventId":"evt-126","type":"budget.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"limits":{"workers":3,"turns":15,"calls":70},"activeWorkers":1,"usedTurns":2,"usedCalls":3,"version":3,"allocatedTurns":15,"allocatedToolCalls":70,"reservedTurns":1,"reservedCalls":1,"topups":0}}
```


<a id="activitycreatedevent"></a>

### activity.created · MUST

追加任务活动，按载荷中的记录编号去重。　完整帧 [`ActivityCreatedEvent`](schemas.md#activitycreatedevent)，载荷 [`Activity`](schemas.md#activity)。

```text
id: evt-127
event: activity.created
data: {"eventId":"evt-127","type":"activity.created","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"taskId":"TSK-2026-048","eventId":"evt-109","kind":"note","actor":"操作员","summary":"记录说明","occurredAt":"2026-12-26T06:32:18Z","links":[{"type":"task","id":"TSK-2026-048","label":"文档站基线复核"}]}}
```


<a id="approvalrequestedevent"></a>

### approval.requested · MUST

显示待审，刷新节点与待办总数。　完整帧 [`ApprovalRequestedEvent`](schemas.md#approvalrequestedevent)，载荷 [`Approval`](schemas.md#approval)。

```text
id: evt-128
event: approval.requested
data: {"eventId":"evt-128","type":"approval.requested","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"approvalId":"APR-012","sessionId":"ses-01","taskId":"TSK-2026-048","nodeId":"node-w03","engagementId":"AUTH-048","version":3,"engagementVersion":3,"title":"写入审计摘要","initiator":"Worker 03","scope":"归档目录","preview":"归档摘要，共 3 项。","status":"pending","createdAt":"2026-12-26T06:32:18Z","expiresAt":"2026-12-26T07:00:00Z","serverTime":"2026-12-26T06:35:00Z","result":null}}
```


<a id="approvaldecidedevent"></a>

### approval.decided · MUST

同步已批准、已拒绝、过期或撤回，关闭旧确认框。　完整帧 [`ApprovalDecidedEvent`](schemas.md#approvaldecidedevent)，载荷 [`Approval`](schemas.md#approval)。

```text
id: evt-129
event: approval.decided
data: {"eventId":"evt-129","type":"approval.decided","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"approvalId":"APR-012","sessionId":"ses-01","taskId":"TSK-2026-048","nodeId":"node-w03","engagementId":"AUTH-048","version":4,"engagementVersion":3,"title":"写入审计摘要","initiator":"Worker 03","scope":"归档目录","preview":"归档摘要，共 3 项。","status":"approved","createdAt":"2026-12-26T06:32:18Z","expiresAt":"2026-12-26T07:00:00Z","serverTime":"2026-12-26T06:35:00Z","result":{"source":"operator","actor":"复核员","decidedAt":"2026-12-26T06:35:00Z","note":"核对完成","effect":"步骤已确认，等待任务继续。"}}}
```


<a id="evidencecreatedevent"></a>

### evidence.created · RESERVED

更新归档清单和计数。　完整帧 [`EvidenceCreatedEvent`](schemas.md#evidencecreatedevent)，载荷 [`Evidence`](schemas.md#evidence)。

```text
id: evt-130
event: evidence.created
data: {"eventId":"evt-130","type":"evidence.created","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":"node-w03","payload":{"evidenceId":"EV-034","taskId":"TSK-2026-048","nodeId":"node-w03","title":"脱敏审计日志","type":"log","source":"Worker 03","file":{"name":"review.md","mediaType":"text/markdown","bytes":1536,"sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"},"summary":"记录说明","collectedAt":"2026-12-26T06:32:18Z","findingIds":["F-001"],"starred":false,"state":"ready","downloadable":true,"version":3}}
```


<a id="findingupdatedevent"></a>

### finding.updated · RESERVED

刷新复核与受影响的报告。　完整帧 [`FindingUpdatedEvent`](schemas.md#findingupdatedevent)，载荷 [`Finding`](schemas.md#finding)。

```text
id: evt-131
event: finding.updated
data: {"eventId":"evt-131","type":"finding.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"findingId":"F-001","taskId":"TSK-2026-048","title":"归档说明缺项","severity":"medium","status":"candidate","summary":"记录说明","advice":"补齐复核记录。","evidenceIds":["EV-034"],"createdAt":"2026-12-26T06:32:18Z","version":3,"history":[],"staleReportIds":[]}}
```


<a id="reportupdatedevent"></a>

### report.updated · RESERVED

同步作业状态，成功后按版本读取快照。　完整帧 [`ReportUpdatedEvent`](schemas.md#reportupdatedevent)，载荷 [`ReportJob`](schemas.md#reportjob)。

```text
id: evt-132
event: report.updated
data: {"eventId":"evt-132","type":"report.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":"ses-01","taskId":"TSK-2026-048","turnId":null,"nodeId":null,"payload":{"jobId":"gen-17","taskId":"TSK-2026-048","reportId":"rpt-48","status":"succeeded","version":3,"previousVersion":2,"retryable":false,"reason":null,"updatedAt":"2026-12-26T06:35:00Z"}}
```


<a id="notificationcreatedevent"></a>

### notification.created · RESERVED

更新通知与角标。　完整帧 [`NotificationCreatedEvent`](schemas.md#notificationcreatedevent)，载荷 [`Notification`](schemas.md#notification)。

```text
id: evt-133
event: notification.created
data: {"eventId":"evt-133","type":"notification.created","occurredAt":"2026-12-26T06:32:18Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"notificationId":"nt-80","kind":"approval","title":"待审批 · 写入审计摘要","target":{"type":"approval","id":"APR-012","label":"写入审计摘要"},"read":false,"createdAt":"2026-12-26T06:32:18Z","version":3}}
```


<a id="notificationreadevent"></a>

### notification.read · RESERVED

合并已读结果并更新未读总数。　完整帧 [`NotificationReadEvent`](schemas.md#notificationreadevent)，载荷 [`ReadResult`](schemas.md#readresult)。

```text
id: evt-134
event: notification.read
data: {"eventId":"evt-134","type":"notification.read","occurredAt":"2026-12-26T06:32:18Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"notificationIds":["nt-80"],"unreadCount":0}}
```


<a id="engagementupdatedevent"></a>

### engagement.updated · RESERVED

刷新授权选项和待办，保留历史任务快照。　完整帧 [`EngagementUpdatedEvent`](schemas.md#engagementupdatedevent)，载荷 [`Engagement`](schemas.md#engagement)。

```text
id: evt-135
event: engagement.updated
data: {"eventId":"evt-135","type":"engagement.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"engagementId":"AUTH-048","name":"内部资料复核","owner":"文档组","scope":"已归档文档集合","exclusions":["未发布资料"],"validFrom":"2026-12-01","validTo":"2026-12-31","policy":"confirm_write","version":3,"status":"active","usable":true,"reason":null,"taskIds":["TSK-2026-048"],"updatedAt":"2026-12-26T06:32:18Z"}}
```


<a id="knowledgeupdatedevent"></a>

### knowledge.updated · RESERVED

刷新知识列表，历史引用仍使用原修订号。　完整帧 [`KnowledgeUpdatedEvent`](schemas.md#knowledgeupdatedevent)，载荷 [`KnowledgeUpdatedEventData`](schemas.md#knowledgeupdatedeventdata)。

```text
id: evt-136
event: knowledge.updated
data: {"eventId":"evt-136","type":"knowledge.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"documentId":"doc-7","revision":2,"version":3,"archived":false}}
```


<a id="settingsupdatedevent"></a>

### settings.updated · RESERVED

重新读取设置和创建选项，保留未提交内容。　完整帧 [`SettingsUpdatedEvent`](schemas.md#settingsupdatedevent)，载荷 [`SettingsUpdatedEventData`](schemas.md#settingsupdatedeventdata)。

```text
id: evt-137
event: settings.updated
data: {"eventId":"evt-137","type":"settings.updated","occurredAt":"2026-12-26T06:32:18Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"version":3,"defaultsVersion":3}}
```


<a id="streamresetevent"></a>

### stream.reset · MUST

游标过期或不可识别，关闭连接并重新读取快照。　完整帧 [`StreamResetEvent`](schemas.md#streamresetevent)，载荷 [`StreamResetEventData`](schemas.md#streamreseteventdata)。

```text
id: evt-138
event: stream.reset
data: {"eventId":"evt-138","type":"stream.reset","occurredAt":"2026-12-26T06:32:18Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"reason":"expired"}}
```
