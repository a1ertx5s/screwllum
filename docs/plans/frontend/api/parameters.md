# Web API 请求参数全表

[接口索引](README.md) · [后端开发指导](backend-guide.md) · [通用约定](conventions.md) · [返回字段](schemas.md) · [SSE 帧](events.md) · [OpenAPI](openapi.yaml)

**Web API · 0.3.0-mvp.1 · MVP 冻结 · 待真实服务联调**

本表只列 30 个 MVP 操作。全量规划见[历史契约](full/README.md)。下列路径已含 `/api`。启动标识包含首屏侧栏依赖。调用文件相对 `screwllum-ui/`，不含模拟处理器。点击各接口的“示例与响应”可查请求示例、成功体与错误处理。

- `path` 为路径变量，`query` 为查询串，`header` 为请求头。`body` 是 JSON，`form-data` 为上传表单。类型中标明 binary 的文件部件传原始字节。
- `$` 代表整个请求体，无须传入这个键。点号表示嵌套，`[]` 表示逐个数组元素。必填以父对象已提交为前提。条件字段按该接口的组合规则提交。可空和可省略分别标出。
- 除表内参数外无需自定义请求字段。请求体需使用标注的 Content-Type，上传边界由浏览器生成。错误响应统一为 [Problem](schemas.md#problem)。202 仅表明已受理。

| 模块 | 按编号定位 |
| --- | --- |
| 工作台概览 | [DSH-01](#dsh-01) |
| 会话、消息与附件 | [SES-01](#ses-01) · [SES-02](#ses-02) · [SES-03](#ses-03) · [SES-05](#ses-05) · [SES-06](#ses-06) · [SES-07](#ses-07) · [SES-08](#ses-08) · [SES-09](#ses-09) · [SES-10](#ses-10) · [SES-11](#ses-11) · [SES-12](#ses-12) |
| 任务与创建 | [TSK-01](#tsk-01) · [TSK-02](#tsk-02) · [TSK-03](#tsk-03) · [TSK-04](#tsk-04) · [TSK-05](#tsk-05) · [TSK-06](#tsk-06) · [TSK-07](#tsk-07) · [TSK-08](#tsk-08) · [TSK-09](#tsk-09) |
| 执行过程与任务数据 | [EXE-01](#exe-01) · [EXE-02](#exe-02) |
| 业务授权登记 | [ENG-02](#eng-02) |
| 审批与待办 | [APR-01](#apr-01) · [APR-02](#apr-02) · [APR-03](#apr-03) |
| 设置与模型快照 | [SET-01](#set-01) |
| 只读通知 | [NTF-01](#ntf-01) |
| 实时事件与断线恢复 | [SSE-01](#sse-01) |

## 工作台概览

<a id="dsh-01"></a>

### DSH-01　工作台概览

`GET /api/dashboard`　**REST · 启动**　`getDashboard`　[示例与响应](dashboard.md#dsh-01)

读取初始工作空间快照，空库也返回 X-Event-Cursor。由此游标接续 SSE。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`Dashboard`](schemas.md#dashboard)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`、`src/api/events.ts`

## 会话、消息与附件

<a id="ses-01"></a>

### SES-01　检索会话

`GET /api/sessions`　**REST · 启动**　`listSessions`　[示例与响应](sessions.md#ses-01)

返回置顶优先、其余按最近活动倒序的会话。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `state` | `string` | 否 | 正常、归档或全部 · 默认 "open"，枚举 open / archived / all |
| query | `pinned` | `boolean` | 否 | 按置顶状态筛选 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`SessionPage`](schemas.md#sessionpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

<a id="ses-02"></a>

### SES-02　创建空会话

`POST /api/sessions`　**REST · MVP**　`createSession`　[示例与响应](sessions.md#ses-02)

创建空会话。空对象默认 human + single、8 次循环和每任务 45 轮 / 240 次工具调用 / 2 次追加。请求 self-approve 或 autonomous 返回 422 POLICY_UNSUPPORTED，禁止静默降级。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`NewSession`](schemas.md#newsession) | 是 | 新建空会话 |
| body | `title` | `string` | 否 | 省略时使用默认标题 · 默认 "新会话"，字符 ≥ 1，字符 ≤ 60 |
| body | `approvalMode` | `string` | 否 | Web 首版仅允许 human，不支持的历史策略值返回 422 POLICY_UNSUPPORTED · 默认 "human"，枚举 human |
| body | `loopMode` | `string` | 否 | Web 首版仅允许 single，不支持的历史策略值返回 422 POLICY_UNSUPPORTED · 默认 "single"，枚举 single |
| body | `maxLoopIterations` | `integer` | 否 | 一次外层目标允许的最大内部循环次数 · 默认 8，≥ 1，≤ 100 |
| body | `budgetEnvelope` | [`BudgetEnvelopeInput`](schemas.md#budgetenvelopeinput) | 否 | 省略整体或子字段时应用默认值 · 默认 {"maxTotalTurns":45,"maxTotalToolCalls":240,"maxTopups":2} |
| body | `budgetEnvelope.maxTotalTurns` | `integer` | 否 | 每个任务可累计分配的轮次上限 · 默认 45，≥ 1 |
| body | `budgetEnvelope.maxTotalToolCalls` | `integer` | 否 | 每个任务可累计分配的工具调用上限 · 默认 240，≥ 1 |
| body | `budgetEnvelope.maxTopups` | `integer` | 否 | 单个任务的追加次数上限，0 表示禁止追加 · 默认 2，≥ 0 |

- 成功返回 `201` `application/json` → [`Session`](schemas.md#session)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED / POLICY_UNSUPPORTED，`503` UNAVAILABLE
- 前端入口 `src/pages/Sessions.tsx`

<a id="ses-03"></a>

### SES-03　打开会话

`GET /api/sessions/{sessionId}`　**REST · MVP**　`getSession`　[示例与响应](sessions.md#ses-03)

读取会话实际策略、关联任务和活动 Web Turn。兼容历史策略值。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`SessionDetail`](schemas.md#sessiondetail)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="ses-05"></a>

### SES-05　回看历史消息

`GET /api/sessions/{sessionId}/messages`　**REST · MVP**　`listMessages`　[示例与响应](sessions.md#ses-05)

先取最近一页，向前翻页。页内按 sequence 升序。任务对话只取指定任务。 仅 scope=task 时必须传 taskId，其余范围禁止传入。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `scope` | `string` | 否 | all 含全部任务，session 仅无任务目标的消息，task 仅指定任务 · 默认 "all"，枚举 all / session / task |
| query | `taskId` | `string` | 条件 | scope=task 时必填，其他范围禁传 · 字符 ≥ 1，字符 ≤ 128 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`MessagePage`](schemas.md#messagepage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/Chat.tsx`、`src/pages/NewTask.tsx`

<a id="ses-06"></a>

### SES-06　向 Pi 发送消息

`POST /api/sessions/{sessionId}/messages`　**REST · 异步受理 · MVP**　`sendMessage`　[示例与响应](sessions.md#ses-06)

一个 Web Turn 对应一次用户发送。single 走一次 send()。taskId 显式为 null 或同会话任务，回复与原消息同目标。用返回的外层 turnId 匹配 SSE。 taskId 必须显式给出，null 指会话。replyTo 须同会话且同目标。回复按 turnId 在 SSE-01 接收。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`SendMessage`](schemas.md#sendmessage) | 是 | 发送消息 |
| body | `taskId` | `string / null` | 是 | 明确传 null 表示整个会话，传任务编号表示指定任务 · 字符 ≥ 1，字符 ≤ 128 |
| body | `text` | `string` | 是 | 去除首尾空白后的用户消息 · 字符 ≥ 1，字符 ≤ 1800 |
| body | `replyTo` | `string` | 否 | 同会话、相同目标的原消息编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `citations` | [`CiteInput[]`](schemas.md#citeinput) | 否 | 知识引用暂缓，首版省略或传空数组 · 默认 []，项数 ≤ 0 |
| body | `citations[].documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `citations[].revision` | `integer` | 是 | 选定的已保存修订号 · ≥ 1 |
| body | `attachmentIds` | `string[]` | 否 | 当前会话的附件，编号不可重复 · 默认 []，元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `202` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / TURN_BUSY，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/components/Chat.tsx`

<a id="ses-07"></a>

### SES-07　核对回复

`GET /api/sessions/{sessionId}/turns/{turnId}`　**REST · MVP**　`getTurn`　[示例与响应](sessions.md#ses-07)

按外层 turnId 核对本次完整回复，内部轮次结束不提前结束外层 Turn。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/api/turnEvents.ts`

<a id="ses-08"></a>

### SES-08　停止本次回复

`POST /api/sessions/{sessionId}/turns/{turnId}/stop`　**REST · MVP**　`stopTurn`　[示例与响应](sessions.md#ses-08)

只终止匹配的外层 Web Turn，保留已有文字，独立后台任务继续运行。已完成时返回实际终态。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/components/TurnControls.tsx`

<a id="ses-09"></a>

### SES-09　重试或重新生成

`POST /api/sessions/{sessionId}/turns/{turnId}/retry`　**REST · 异步受理 · MVP**　`retryTurn`　[示例与响应](sessions.md#ses-09)

复用原问题、目标和引用，另建回复编号，保留上次尝试。 新尝试产生新 turnId。原记录保留，后续事件按新轮次接收。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `202` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / TURN_BUSY，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/components/TurnControls.tsx`

<a id="ses-10"></a>

### SES-10　列出会话附件

`GET /api/sessions/{sessionId}/attachments`　**REST · MVP**　`listAttachments`　[示例与响应](sessions.md#ses-10)

列出本会话原文件及复用它的 taskIds，可按任务筛选。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`AttachmentPage`](schemas.md#attachmentpage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

<a id="ses-11"></a>

### SES-11　上传会话附件

`POST /api/sessions/{sessionId}/attachments`　**上传 · 单文件 · MVP**　`uploadAttachment`　[示例与响应](sessions.md#ses-11)

通过 multipart/form-data 单个 file 上传，返回 attachmentId。同会话多个任务可复用，Web 请求不接受本地路径。

请求体使用 `multipart/form-data`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| form-data | `$` | [`FileUpload`](schemas.md#fileupload) | 是 | 会话上传表单 |
| form-data | `file` | `string (binary)` | 是 | 单个原文件，1 字节至 20 MiB，保留原文件名 |

- 成功返回 `201` `application/json` → [`Attachment`](schemas.md#attachment)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`413` FILE_TOO_LARGE，`415` UNSUPPORTED_MEDIA，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/components/Attachments.tsx`

<a id="ses-12"></a>

### SES-12　预览会话附件

`GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview`　**REST · MVP**　`previewAttachment`　[示例与响应](sessions.md#ses-12)

读取脱敏文本和可用状态。不可预览时展示原因。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `attachmentId` | `string` | 是 | 会话附件编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Preview`](schemas.md#preview)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/Attachments.tsx`

## 任务与创建

<a id="tsk-01"></a>

### TSK-01　任务分页与概览

`GET /api/tasks`　**REST · MVP**　`listTasks`　[示例与响应](tasks.md#tsk-01)

筛选、排序任务并取得工作空间总数，供列表与状态卡使用。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `status` | `string` | 否 | 任务状态 · 默认 "all"，枚举 all / draft / active / paused / closing / completed / failed / cancelled |
| query | `engagementId` | `string` | 否 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `sessionId` | `string` | 否 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `pendingApproval` | `boolean` | 否 | true 有待审，false 无待审 |
| query | `sort` | `string` | 否 | 最近更新、最新创建或名称升序 · 默认 "updated_desc"，枚举 updated_desc / created_desc / name_asc |
| query | `limit` | `integer` | 否 | 任务每页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`TaskPage`](schemas.md#taskpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-02"></a>

### TSK-02　读取创建选项

`GET /api/tasks/create-options`　**REST · MVP**　`getCreateOptions`　[示例与响应](tasks.md#tsk-02)

读取授权选项、只读模型及参数、初始预算与边界。创建时再核对所选会话的每任务上限。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`CreateOptions`](schemas.md#createoptions)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

<a id="tsk-03"></a>

### TSK-03　确认创建任务

`POST /api/tasks`　**REST · MVP**　`createTask`　[示例与响应](tasks.md#tsk-03)

按 clientRequestId 原子创建草稿和附件引用。只允许 overrides.budget，模型及参数继承服务端默认值。sessionId=null 时按 Web 默认策略创建会话。 以正文 clientRequestId 去重。sessionId=null 时 attachmentIds 必为 []，禁止 sourceMessageId。结果不明先查 TSK-04。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| body | `$` | [`NewTask`](schemas.md#newtask) | 是 | 任务创建确认 |
| body | `clientRequestId` | `string` | 是 | 创建请求编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `sessionId` | `string / null` | 是 | 已有会话编号，显式 null 表示同时新建会话 · 字符 ≥ 1，字符 ≤ 128 |
| body | `sourceMessageId` | `string` | 否 | 由已有会话内的用户消息发起时传入 · 字符 ≥ 1，字符 ≤ 128 |
| body | `attachmentIds` | `string[]` | 是 | 同一会话可跨任务复用的附件编号。新建会话时为空数组 · 元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |
| body | `name` | `string` | 是 | 任务名称 · 字符 ≥ 1，字符 ≤ 60 |
| body | `objective` | `string` | 是 | 目标，去除首尾空白后计长 · 字符 ≥ 1，字符 ≤ 500 |
| body | `kind` | `string` | 是 | 任务类型 · 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc |
| body | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `engagementVersion` | `integer` | 是 | 确认时的有效授权版本 · ≥ 1 |
| body | `defaultsVersion` | `integer` | 是 | 确认时的默认配置版本 · ≥ 1 |
| body | `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | 仅允许 budget。省略时继承全部默认值。额外的 models 或 parameters 返回 422 VALIDATION_FAILED |
| body | `overrides.budget` | [`BudgetOverrides`](schemas.md#budgetoverrides) | 是 | 至少填写一项任务初始预算 · 至少 1 个字段 |
| body | `overrides.budget.workers` | `integer` | 否 | 任务并行 Worker 上限 · ≥ 1，≤ 8 |
| body | `overrides.budget.turns` | `integer` | 否 | 任务执行轮次额度 · ≥ 3，≤ 1000 |
| body | `overrides.budget.calls` | `integer` | 否 | 工具调用额度，对应 toolCalls · ≥ 1，≤ 10000 |

- 成功返回 `201` `application/json` → [`TaskDetail`](schemas.md#taskdetail)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/pages/NewTask.tsx`

<a id="tsk-04"></a>

### TSK-04　核对创建请求

`GET /api/task-requests/{clientRequestId}`　**REST · MVP**　`getTaskCreation`　[示例与响应](tasks.md#tsk-04)

创建请求记录至少保留 7 天，已创建结果随任务保留。超时先核对，只有 not_created 允许原内容原键重试。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `clientRequestId` | `string` | 是 | 创建请求编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`CreationStatus`](schemas.md#creationstatus)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/NewTask.tsx`

<a id="tsk-05"></a>

### TSK-05　打开任务

`GET /api/tasks/{taskId}`　**REST · MVP**　`getTask`　[示例与响应](tasks.md#tsk-05)

返回任务、关联会话的当前策略视图和创建时生效的配置。操作按钮以 task.actions 为准。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`TaskDetail`](schemas.md#taskdetail)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Sessions.tsx`、`src/pages/TaskDetail.tsx`

<a id="tsk-06"></a>

### TSK-06　开始任务

`POST /api/tasks/{taskId}/start`　**REST · MVP**　`startTask`　[示例与响应](tasks.md#tsk-06)

仅草稿可开始。后端复核并唯一调度，返回 active 快照。浏览器或 SSE 断开不停止后台任务。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |

- 成功返回 `200` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-07"></a>

### TSK-07　暂停任务

`POST /api/tasks/{taskId}/pause`　**REST · MVP**　`pauseTask`　[示例与响应](tasks.md#tsk-07)

停止调度新工作，已执行工作在安全边界收尾。保留节点、预算和对话，审批通过也不自动恢复暂停的任务。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |

- 成功返回 `200` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-08"></a>

### TSK-08　继续任务

`POST /api/tasks/{taskId}/resume`　**REST · MVP**　`resumeTask`　[示例与响应](tasks.md#tsk-08)

后端核对状态、预算及待审约束，从保留的执行状态继续，避免重复调度。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |

- 成功返回 `200` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-09"></a>

### TSK-09　提前结束

`POST /api/tasks/{taskId}/end`　**REST · 异步受理 · MVP**　`endTask`　[示例与响应](tasks.md#tsk-09)

受理提前结束，返回 202 和 closing 快照。后端完成收尾后转 cancelled，按 task.updated 或 TSK-05 核对。 即使省略 reason 也要发送 {}。通过 task.updated 或 TSK-05 确认终态。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |
| body | `$` | [`EndTask`](schemas.md#endtask) | 是 | 提前结束说明 |
| body | `reason` | `string` | 否 | 操作员补充说明，省略时记录主动结束 · 字符 ≥ 1，字符 ≤ 500 |

- 成功返回 `202` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

## 执行过程与任务数据

<a id="exe-01"></a>

### EXE-01　读取运行快照

`GET /api/tasks/{taskId}/execution`　**REST · MVP**　`getExecution`　[示例与响应](execution.md#exe-01)

读取拓扑、节点、每任务独立预算及相关数据的同一时点快照。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Execution`](schemas.md#execution)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Dashboard.tsx`、`src/pages/Sessions.tsx`、`src/pages/TaskDetail.tsx`

<a id="exe-02"></a>

### EXE-02　回看节点执行过程

`GET /api/tasks/{taskId}/nodes/{nodeId}/events`　**REST · MVP**　`listNodeRecords`　[示例与响应](execution.md#exe-02)

只读 JSON 分页，按节点和轮次查历史。记录按 sequence 升序，同 execution.message 共用 eventId。 只读 JSON 历史分页。实时新增记录来自 SSE-01 的 execution.message。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `nodeId` | `string` | 是 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `round` | `integer` | 否 | 指定执行轮次，省略取全部轮次 · ≥ 1 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`NodeRecordPage`](schemas.md#noderecordpage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/NodeConversation.tsx`

## 业务授权登记

<a id="eng-02"></a>

### ENG-02　登记业务授权

`POST /api/engagements`　**REST · MVP**　`createEngagement`　[示例与响应](authorizations.md#eng-02)

登记工作范围和有效期。截止日不得早于起始日。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`EngagementInput`](schemas.md#engagementinput) | 是 | 业务授权登记内容 |
| body | `name` | `string` | 是 | 授权名称 · 字符 ≥ 1，字符 ≤ 80 |
| body | `owner` | `string` | 是 | 负责团队或联系人展示名 · 字符 ≥ 1，字符 ≤ 80 |
| body | `scope` | `string` | 是 | 工作范围 · 字符 ≥ 1，字符 ≤ 2000 |
| body | `exclusions` | `string[]` | 是 | 明确排除的内容 · 每项 字符 ≥ 1，字符 ≤ 200 |
| body | `validFrom` | `string (date)` | 是 | 首个有效日 |
| body | `validTo` | `string (date)` | 是 | 最后有效日 |
| body | `policy` | `string` | 是 | 业务约束，仅读取或写入前确认 · 枚举 read_only / confirm_write |
| body | `target` | `string` | 否 | 工作对象，纯资料任务可省略 · 字符 ≥ 1，字符 ≤ 500 |
| body | `note` | `string` | 否 | 授权说明 · 字符 ≥ 1，字符 ≤ 500 |

- 成功返回 `201` `application/json` → [`Engagement`](schemas.md#engagement)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Access.tsx`

## 审批与待办

<a id="apr-01"></a>

### APR-01　查询待办与处理历史

`GET /api/approvals`　**REST · MVP**　`listApprovals`　[示例与响应](approvals.md#apr-01)

在待审批和各终态间查询，时间按申请日过滤。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `sessionId` | `string` | 否 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `nodeId` | `string` | 否 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `engagementId` | `string` | 否 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `status` | `string` | 否 | 审批状态，省略含所有状态 · 枚举 pending / approved / denied / expired / cancelled |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`ApprovalPage`](schemas.md#approvalpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Reviews.tsx`

<a id="apr-02"></a>

### APR-02　核对审批详情

`GET /api/approvals/{approvalId}`　**REST · MVP**　`getApproval`　[示例与响应](approvals.md#apr-02)

从任一关联入口打开同一份记录。以服务端时间判断截止状态。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `approvalId` | `string` | 是 | 审批请求编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Approval`](schemas.md#approval)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Reviews.tsx`、`src/pages/Workspace.tsx`

<a id="apr-03"></a>

### APR-03　提交决定

`POST /api/approvals/{approvalId}/decision`　**REST · MVP**　`decideApproval`　[示例与响应](approvals.md#apr-03)

按已读版本和截止时间原子判定。冲突时返回生效记录并关闭确认框。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `approvalId` | `string` | 是 | 审批请求编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |
| body | `$` | [`Decision`](schemas.md#decision) | 是 | 审批提交内容 |
| body | `decision` | `string` | 是 | 批准或拒绝 · 枚举 approved / denied |
| body | `note` | `string` | 否 | 处理意见，省略表示无意见 · 字符 ≥ 1，字符 ≤ 260 |

- 成功返回 `200` `application/json` → [`Approval`](schemas.md#approval)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / APPROVAL_CLOSED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Reviews.tsx`

## 设置与模型快照

<a id="set-01"></a>

### SET-01　载入系统设置

`GET /api/settings`　**REST · 启动**　`getSettings`　[示例与响应](settings.md#set-01)

读取服务端模型分配、任务预算与偏好。首版只读，配置写入暂缓。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

## 只读通知

<a id="ntf-01"></a>

### NTF-01　读取通知

`GET /api/notifications`　**REST · 启动**　`listNotifications`　[示例与响应](notifications.md#ntf-01)

读取铃铛与未读计数。MVP 无已读写入，通知变化可重查。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `unread` | `boolean` | 否 | 仅未读或仅读过的通知，省略取全部 |
| query | `kind` | `string` | 否 | 按提醒类型筛选 · 枚举 approval / finding / expiry |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`NotificationPage`](schemas.md#notificationpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/App.tsx`、`src/api/businessEvents.ts`、`src/pages/Settings.tsx`

## 实时事件与断线恢复

<a id="sse-01"></a>

### SSE-01　订阅工作空间变更

`GET /api/events`　**SSE · 22 MUST + 8 RESERVED · 启动**　`subscribeEvents`　[示例与响应](events.md#sse-01)

单向工作空间事件流。22 种 MUST 按触发条件推送，8 种 RESERVED 不要求发送。保留至少 24 小时，空闲 15 秒注释心跳。Last-Event-ID 优先于 after。游标失效发送 stream.reset 后关闭。 工作空间单向长连接。Last-Event-ID 优先于 after，二者都省略时从当前开始。逐帧解析 data，游标失效时处理 stream.reset。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `after` | `string` | 否 | 从快照或最后已处理事件之后开始，省略从连接建立时开始 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Last-Event-ID` | `string` | 否 | 自动重连由浏览器发送，优先于 after · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `text/event-stream` → [`EventEnvelope`](schemas.md#eventenvelope)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/events.ts`
