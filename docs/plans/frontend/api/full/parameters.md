# Web API 请求参数全表

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口索引](README.md) · [后端开发指导](backend-guide.md) · [通用约定](conventions.md) · [返回字段](schemas.md) · [SSE 帧](events.md) · [OpenAPI](openapi.yaml)

**第五阶段交接 · 0.2.0-draft.2 · 模拟数据 · 待真实服务联调**

共 87 个操作，84 个在独立前端有调用入口，另有 3 个预留。下列路径已含 `/api`。启动标识包含首屏侧栏依赖。调用文件相对 `screwllum-ui/`，不含模拟处理器。点击各接口的“示例与响应”可查请求示例、成功体与错误处理。

- `path` 为路径变量，`query` 为查询串，`header` 为请求头。`body` 是 JSON，`form-data` 为上传表单。类型中标明 binary 的文件部件传原始字节。
- `$` 代表整个请求体，无须传入这个键。点号表示嵌套，`[]` 表示逐个数组元素。必填以父对象已提交为前提。条件字段按该接口的组合规则提交。可空和可省略分别标出。
- 除表内参数外无需自定义请求字段。请求体需使用标注的 Content-Type，上传边界由浏览器生成。错误响应统一为 [Problem](schemas.md#problem)。下载需要读取 Content-Disposition，202 仅表明已受理。

| 模块 | 按编号定位 |
| --- | --- |
| 工作台与全局检索 | [DSH-01](#dsh-01) · [DSH-02](#dsh-02) · [DSH-03](#dsh-03) · [DSH-04](#dsh-04) |
| 会话、消息与附件 | [SES-01](#ses-01) · [SES-02](#ses-02) · [SES-03](#ses-03) · [SES-04](#ses-04) · [SES-05](#ses-05) · [SES-06](#ses-06) · [SES-07](#ses-07) · [SES-08](#ses-08) · [SES-09](#ses-09) · [SES-10](#ses-10) · [SES-11](#ses-11) · [SES-12](#ses-12) · [SES-13](#ses-13) |
| 任务与创建 | [TSK-01](#tsk-01) · [TSK-02](#tsk-02) · [TSK-03](#tsk-03) · [TSK-04](#tsk-04) · [TSK-05](#tsk-05) · [TSK-06](#tsk-06) · [TSK-07](#tsk-07) · [TSK-08](#tsk-08) · [TSK-09](#tsk-09) · [TSK-10](#tsk-10) |
| 执行过程与任务数据 | [EXE-01](#exe-01) · [EXE-02](#exe-02) · [EXE-03](#exe-03) · [EXE-04](#exe-04) · [EXE-05](#exe-05) · [EXE-06](#exe-06) · [EXE-07](#exe-07) · [EXE-08](#exe-08) |
| 业务授权 | [ENG-01](#eng-01) · [ENG-02](#eng-02) · [ENG-03](#eng-03) · [ENG-04](#eng-04) · [ENG-05](#eng-05) · [ENG-06](#eng-06) |
| 审批与待办 | [APR-01](#apr-01) · [APR-02](#apr-02) · [APR-03](#apr-03) · [APR-04](#apr-04) |
| 证据库 | [EVD-01](#evd-01) · [EVD-02](#evd-02) · [EVD-03](#evd-03) · [EVD-04](#evd-04) · [EVD-05](#evd-05) · [EVD-06](#evd-06) |
| 安全发现与复核 | [FND-01](#fnd-01) · [FND-02](#fnd-02) · [FND-03](#fnd-03) · [FND-04](#fnd-04) |
| 知识库 | [KB-01](#kb-01) · [KB-02](#kb-02) · [KB-03](#kb-03) · [KB-04](#kb-04) · [KB-05](#kb-05) · [KB-06](#kb-06) · [KB-07](#kb-07) · [KB-08](#kb-08) · [KB-09](#kb-09) · [KB-10](#kb-10) · [KB-11](#kb-11) · [KB-12](#kb-12) · [KB-13](#kb-13) |
| 报告中心 | [RPT-01](#rpt-01) · [RPT-02](#rpt-02) · [RPT-03](#rpt-03) · [RPT-04](#rpt-04) · [RPT-05](#rpt-05) |
| 系统设置与模型 | [SET-01](#set-01) · [SET-02](#set-02) · [SET-03](#set-03) · [SET-04](#set-04) · [SET-05](#set-05) · [SET-06](#set-06) · [SET-07](#set-07) · [SET-08](#set-08) · [SET-09](#set-09) · [SET-10](#set-10) · [SET-11](#set-11) |
| 通知 | [NTF-01](#ntf-01) · [NTF-02](#ntf-02) |
| 实时事件与断线恢复 | [SSE-01](#sse-01) |

## 工作台与全局检索

<a id="dsh-01"></a>

### DSH-01　工作台概览

`GET /api/dashboard`　**REST · 启动**　`getDashboard`　[示例与响应](dashboard.md#dsh-01)

返回统计卡、最近任务与会话、发现分布及待办数量。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`Dashboard`](schemas.md#dashboard)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`、`src/api/events.ts`

<a id="dsh-02"></a>

### DSH-02　切换采集趋势

`GET /api/dashboard/trend`　**REST · 已调用**　`getTrend`　[示例与响应](dashboard.md#dsh-02)

读取含今天在内的近 7 天或 14 天证据和事实序列。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `days` | `integer` | 否 | 窗口长度，单位天 · 默认 7，枚举 7 / 14 |

- 成功返回 `200` `application/json` → [`Trend`](schemas.md#trend)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Dashboard.tsx`

<a id="dsh-03"></a>

### DSH-03　查看我的待办

`GET /api/dashboard/todos`　**REST · 已调用**　`getTodos`　[示例与响应](dashboard.md#dsh-03)

汇总审批、候选发现和即将到期的业务授权。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `kind` | `string` | 否 | 仅显示指定类型 · 枚举 approval / finding / expiry |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`TodoPage`](schemas.md#todopage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Dashboard.tsx`、`src/pages/Settings.tsx`

<a id="dsh-04"></a>

### DSH-04　全局检索

`GET /api/search`　**REST · 已调用**　`searchWorkspace`　[示例与响应](dashboard.md#dsh-04)

聚合匹配记录，按相关性返回可直接定位的结果。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 是 | 非空关键词 · 字符 ≥ 1，字符 ≤ 120 |
| query | `type` | `string` | 否 | 限制结果类型 · 枚举 session / task / engagement / approval / evidence / finding / document / node / fact / report / settings |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`SearchHitPage`](schemas.md#searchhitpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/components/SearchBox.tsx`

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

`POST /api/sessions`　**REST · 已调用**　`createSession`　[示例与响应](sessions.md#ses-02)

取得稳定编号，初始无任务、无关注对象。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`NewSession`](schemas.md#newsession) | 是 | 新建空会话 |
| body | `title` | `string` | 否 | 省略时使用默认标题 · 默认 "新会话"，字符 ≥ 1，字符 ≤ 60 |

- 成功返回 `201` `application/json` → [`Session`](schemas.md#session)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Sessions.tsx`

<a id="ses-03"></a>

### SES-03　打开会话

`GET /api/sessions/{sessionId}`　**REST · 已调用**　`getSession`　[示例与响应](sessions.md#ses-03)

恢复会话上下文、任务选择器、附件数量和未完回复。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`SessionDetail`](schemas.md#sessiondetail)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="ses-04"></a>

### SES-04　修改会话

`PATCH /api/sessions/{sessionId}`　**REST · 已调用**　`updateSession`　[示例与响应](sessions.md#ses-04)

重命名、置顶、取消置顶、归档或恢复。至少传一项，其他字段保持不变。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`EditSession`](schemas.md#editsession) | 是 | 局部修改会话 · 至少 1 个字段 |
| body | `title` | `string` | 否 | 会话标题 · 字符 ≥ 1，字符 ≤ 60 |
| body | `pinned` | `boolean` | 否 | 是否置顶 |
| body | `state` | `string` | 否 | 正常或归档 · 枚举 open / archived |

- 成功返回 `200` `application/json` → [`Session`](schemas.md#session)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Sessions.tsx`

<a id="ses-05"></a>

### SES-05　回看历史消息

`GET /api/sessions/{sessionId}/messages`　**REST · 已调用**　`listMessages`　[示例与响应](sessions.md#ses-05)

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

`POST /api/sessions/{sessionId}/messages`　**REST · 异步受理 · 已调用**　`sendMessage`　[示例与响应](sessions.md#ses-06)

保存用户问题并排队生成回复。回复原消息时目标必须一致。用 turnId 订阅匹配的增量。 taskId 必须显式给出，null 指会话。replyTo 须同会话且同目标。回复按 turnId 在 SSE-01 接收。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`SendMessage`](schemas.md#sendmessage) | 是 | 发送消息 |
| body | `taskId` | `string / null` | 是 | 明确传 null 表示整个会话，传任务编号表示指定任务 · 字符 ≥ 1，字符 ≤ 128 |
| body | `text` | `string` | 是 | 去除首尾空白后的用户消息 · 字符 ≥ 1，字符 ≤ 1800 |
| body | `replyTo` | `string` | 否 | 同会话、相同目标的原消息编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `citations` | [`CiteInput[]`](schemas.md#citeinput) | 否 | 知识引用，按选择顺序传入 · 默认 [] |
| body | `citations[].documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `citations[].revision` | `integer` | 是 | 选定的已保存修订号 · ≥ 1 |
| body | `attachmentIds` | `string[]` | 否 | 当前会话的附件，编号不可重复 · 默认 []，每项 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `202` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / TURN_BUSY，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/components/Chat.tsx`

<a id="ses-07"></a>

### SES-07　核对回复

`GET /api/sessions/{sessionId}/turns/{turnId}`　**REST · 已调用**　`getTurn`　[示例与响应](sessions.md#ses-07)

刷新或中断时读取权威轮次和消息编号，再用消息历史补全正文。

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

`POST /api/sessions/{sessionId}/turns/{turnId}/stop`　**REST · 已调用**　`stopTurn`　[示例与响应](sessions.md#ses-08)

保留已生成文字，仅终止这一轮。若已完成则返回实际终态。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/components/TurnControls.tsx`

<a id="ses-09"></a>

### SES-09　重试或重新生成

`POST /api/sessions/{sessionId}/turns/{turnId}/retry`　**REST · 异步受理 · 已调用**　`retryTurn`　[示例与响应](sessions.md#ses-09)

复用原问题、目标和引用，另建回复编号，保留上次尝试。 新尝试产生新 turnId。原记录保留，后续事件按新轮次接收。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `202` `application/json` → [`Turn`](schemas.md#turn)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / TURN_BUSY，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/components/TurnControls.tsx`

<a id="ses-10"></a>

### SES-10　列出会话附件

`GET /api/sessions/{sessionId}/attachments`　**REST · 已调用**　`listAttachments`　[示例与响应](sessions.md#ses-10)

为上下文、创建确认页和引用管理提供文件与已绑定任务。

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

`POST /api/sessions/{sessionId}/attachments`　**上传 · 单文件 · 已调用**　`uploadAttachment`　[示例与响应](sessions.md#ses-11)

上传成功先归入会话，随后可在创建任务或管理引用时绑定。

请求体使用 `multipart/form-data`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| form-data | `$` | [`FileUpload`](schemas.md#fileupload) | 是 | 会话上传表单 |
| form-data | `file` | `string (binary)` | 是 | 单个原文件，1 字节至 20 MiB，保留原文件名 |

- 成功返回 `201` `application/json` → [`Attachment`](schemas.md#attachment)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`413` FILE_TOO_LARGE，`415` UNSUPPORTED_MEDIA，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/components/Attachments.tsx`

<a id="ses-12"></a>

### SES-12　预览会话附件

`GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview`　**REST · 已调用**　`previewAttachment`　[示例与响应](sessions.md#ses-12)

读取脱敏文本和可用状态。不可预览时展示原因。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `attachmentId` | `string` | 是 | 会话附件编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Preview`](schemas.md#preview)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/Attachments.tsx`

<a id="ses-13"></a>

### SES-13　保存附件引用

`PUT /api/sessions/{sessionId}/attachments/{attachmentId}/tasks`　**REST · 已调用**　`bindAttachment`　[示例与响应](sessions.md#ses-13)

整体替换引用任务。清空引用时保留文件。 taskIds 是完整替换集。[] 解除所有任务引用，保留会话中的原文件。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `attachmentId` | `string` | 是 | 会话附件编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`TaskBindings`](schemas.md#taskbindings) | 是 | 附件引用集合 |
| body | `taskIds` | `string[]` | 是 | 同一会话的全部目标任务，传 [] 清空引用 · 元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Attachment`](schemas.md#attachment)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/components/Attachments.tsx`

## 任务与创建

<a id="tsk-01"></a>

### TSK-01　任务分页与概览

`GET /api/tasks`　**REST · 已调用**　`listTasks`　[示例与响应](tasks.md#tsk-01)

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
| query | `limit` | `integer` | 否 | 任务每页条数 · 默认 8，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`TaskPage`](schemas.md#taskpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-02"></a>

### TSK-02　读取创建选项

`GET /api/tasks/create-options`　**REST · 已调用**　`getCreateOptions`　[示例与响应](tasks.md#tsk-02)

呈现业务授权的范围和有效期、允许的任务类型、模型与预算。提交时带回读取的两个版本。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`CreateOptions`](schemas.md#createoptions)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

<a id="tsk-03"></a>

### TSK-03　确认创建任务

`POST /api/tasks`　**REST · 已调用**　`createTask`　[示例与响应](tasks.md#tsk-03)

原子写入草稿与引用，返回实际所属会话、授权、配置与附件。clientRequestId 是本操作的幂等键。 以正文 clientRequestId 去重。sessionId=null 时 attachmentIds 必为 []，禁止 sourceMessageId。结果不明先查 TSK-04。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| body | `$` | [`NewTask`](schemas.md#newtask) | 是 | 任务创建确认 |
| body | `clientRequestId` | `string` | 是 | 创建请求编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `sessionId` | `string / null` | 是 | 已有会话编号，显式 null 表示同时新建会话 · 字符 ≥ 1，字符 ≤ 128 |
| body | `sourceMessageId` | `string` | 否 | 由已有会话内的用户消息发起时传入 · 字符 ≥ 1，字符 ≤ 128 |
| body | `attachmentIds` | `string[]` | 是 | 同会话附件，创建新会话时为 [] · 元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |
| body | `name` | `string` | 是 | 任务名称 · 字符 ≥ 1，字符 ≤ 60 |
| body | `objective` | `string` | 是 | 目标，去除首尾空白后计长 · 字符 ≥ 1，字符 ≤ 500 |
| body | `kind` | `string` | 是 | 任务类型 · 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc |
| body | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `engagementVersion` | `integer` | 是 | 确认时的有效授权版本 · ≥ 1 |
| body | `defaultsVersion` | `integer` | 是 | 确认时的默认配置版本 · ≥ 1 |
| body | `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | 省略则采用默认配置 · 至少 1 个字段 |
| body | `overrides.models` | [`ModelOverrides`](schemas.md#modeloverrides) | 否 | 仅填写需覆盖的模块 · 至少 1 个字段 |
| body | `overrides.models.pi` | `string` | 否 | Pi 会话与调度模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `overrides.models.planner` | `string` | 否 | Planner 规划模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `overrides.models.worker` | `string` | 否 | Worker 默认模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `overrides.budget` | [`BudgetOverrides`](schemas.md#budgetoverrides) | 否 | 仅填写需覆盖的预算项 · 至少 1 个字段 |
| body | `overrides.budget.workers` | `integer` | 否 | 并行 Worker 上限 · ≥ 1，≤ 8 |
| body | `overrides.budget.turns` | `integer` | 否 | 可用轮次 · ≥ 3，≤ 1000 |
| body | `overrides.budget.calls` | `integer` | 否 | 调用次数上限 · ≥ 1，≤ 10000 |
| body | `overrides.parameters` | [`RoleParameters`](schemas.md#roleparameters) | 否 | 本任务模型参数 |
| body | `overrides.parameters.pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Pi 参数 |
| body | `overrides.parameters.pi.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `overrides.parameters.pi.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `overrides.parameters.planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Planner 参数 |
| body | `overrides.parameters.planner.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `overrides.parameters.planner.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `overrides.parameters.worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Worker 参数 |
| body | `overrides.parameters.worker.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `overrides.parameters.worker.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |

- 成功返回 `201` `application/json` → [`TaskDetail`](schemas.md#taskdetail)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/pages/NewTask.tsx`

<a id="tsk-04"></a>

### TSK-04　核对创建请求

`GET /api/task-requests/{clientRequestId}`　**REST · 已调用**　`getTaskCreation`　[示例与响应](tasks.md#tsk-04)

超时后查询。处理中按提示继续核对，已创建跳转，仅确定未创建可重试。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `clientRequestId` | `string` | 是 | 创建请求编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`CreationStatus`](schemas.md#creationstatus)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/NewTask.tsx`

<a id="tsk-05"></a>

### TSK-05　打开任务

`GET /api/tasks/{taskId}`　**REST · 已调用**　`getTask`　[示例与响应](tasks.md#tsk-05)

按稳定编号恢复详情、对话归属、授权快照、配置与可执行操作。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`TaskDetail`](schemas.md#taskdetail)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Sessions.tsx`、`src/pages/TaskDetail.tsx`

<a id="tsk-06"></a>

### TSK-06　开始任务

`POST /api/tasks/{taskId}/start`　**REST · 已调用**　`startTask`　[示例与响应](tasks.md#tsk-06)

仅草稿可开始。重新核对授权期限、版本、模型和预算。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |

- 成功返回 `200` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-07"></a>

### TSK-07　暂停任务

`POST /api/tasks/{taskId}/pause`　**REST · 已调用**　`pauseTask`　[示例与响应](tasks.md#tsk-07)

仅运行中可暂停。保留节点、预算和对话。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |

- 成功返回 `200` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-08"></a>

### TSK-08　继续任务

`POST /api/tasks/{taskId}/resume`　**REST · 已调用**　`resumeTask`　[示例与响应](tasks.md#tsk-08)

从暂停点继续，先核对当前约束与待审情况。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |

- 成功返回 `200` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-09"></a>

### TSK-09　提前结束

`POST /api/tasks/{taskId}/end`　**REST · 异步受理 · 已调用**　`endTask`　[示例与响应](tasks.md#tsk-09)

运行中或暂停时确认结束，进入收尾后转 cancelled，保留已有进度。 即使省略 reason 也要发送 {}。通过 task.updated 或 TSK-05 确认终态。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`EndTask`](schemas.md#endtask) | 是 | 提前结束说明 |
| body | `reason` | `string` | 否 | 操作员补充说明，省略时记录主动结束 · 字符 ≥ 1，字符 ≤ 500 |

- 成功返回 `202` `application/json` → [`Task`](schemas.md#task)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/api/client.ts`

<a id="tsk-10"></a>

### TSK-10　调整或恢复任务配置

`PUT /api/tasks/{taskId}/config`　**REST · 已调用**　`updateTaskConfig`　[示例与响应](tasks.md#tsk-10)

按任务 actions 中的 configure 开放。只影响本任务后续轮次，保留已用预算。 mode=custom 必传 overrides，mode=inherit 禁传 overrides。两种模式均传 defaultsVersion。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`TaskConfigChange`](schemas.md#taskconfigchange) | 是 | 修改或恢复任务配置 |
| body | `mode` | `string` | 是 | custom 覆盖，inherit 重新采用当前默认值 · 枚举 custom / inherit |
| body | `defaultsVersion` | `integer` | 是 | 确认时的默认配置版本 · ≥ 1 |
| body | `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 条件 | custom 必传，inherit 禁传 · 至少 1 个字段 |
| body | `overrides.models` | [`ModelOverrides`](schemas.md#modeloverrides) | 否 | 仅填写需覆盖的模块 · 至少 1 个字段 |
| body | `overrides.models.pi` | `string` | 否 | Pi 会话与调度模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `overrides.models.planner` | `string` | 否 | Planner 规划模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `overrides.models.worker` | `string` | 否 | Worker 默认模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `overrides.budget` | [`BudgetOverrides`](schemas.md#budgetoverrides) | 否 | 仅填写需覆盖的预算项 · 至少 1 个字段 |
| body | `overrides.budget.workers` | `integer` | 否 | 并行 Worker 上限 · ≥ 1，≤ 8 |
| body | `overrides.budget.turns` | `integer` | 否 | 可用轮次 · ≥ 3，≤ 1000 |
| body | `overrides.budget.calls` | `integer` | 否 | 调用次数上限 · ≥ 1，≤ 10000 |
| body | `overrides.parameters` | [`RoleParameters`](schemas.md#roleparameters) | 否 | 本任务模型参数 |
| body | `overrides.parameters.pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Pi 参数 |
| body | `overrides.parameters.pi.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `overrides.parameters.pi.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `overrides.parameters.planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Planner 参数 |
| body | `overrides.parameters.planner.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `overrides.parameters.planner.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `overrides.parameters.worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Worker 参数 |
| body | `overrides.parameters.worker.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `overrides.parameters.worker.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |

- 成功返回 `200` `application/json` → [`TaskDetail`](schemas.md#taskdetail)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STALE_OPTIONS / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/components/Config.tsx`

## 执行过程与任务数据

<a id="exe-01"></a>

### EXE-01　读取运行快照

`GET /api/tasks/{taskId}/execution`　**REST · 已调用**　`getExecution`　[示例与响应](execution.md#exe-01)

渲染拓扑、阶段、用量与数据卡片计数。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Execution`](schemas.md#execution)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Dashboard.tsx`、`src/pages/Sessions.tsx`、`src/pages/TaskDetail.tsx`

<a id="exe-02"></a>

### EXE-02　回看节点执行过程

`GET /api/tasks/{taskId}/nodes/{nodeId}/events`　**REST · 已调用**　`listNodeRecords`　[示例与响应](execution.md#exe-02)

按节点读取只读对话。首屏取最近记录，向前翻页，页内按 sequence 升序，与实时消息按 eventId 合并。 只读 JSON 历史分页。实时新增记录来自 SSE-01 的 execution.message。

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

<a id="exe-03"></a>

### EXE-03　检索意图

`GET /api/tasks/{taskId}/intents`　**REST · 已调用**　`listIntents`　[示例与响应](execution.md#exe-03)

按状态、轮次和节点定位规划步骤。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `round` | `integer` | 否 | 指定执行轮次，省略取全部轮次 · ≥ 1 |
| query | `nodeId` | `string` | 否 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `status` | `string` | 否 | 规划状态 · 枚举 pending / ready / running / done / blocked / exhausted / failed / cancelled |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`IntentPage`](schemas.md#intentpage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Resources.tsx`

<a id="exe-04"></a>

### EXE-04　查看意图

`GET /api/tasks/{taskId}/intents/{intentId}`　**REST · 预留**　`getIntent`　[示例与响应](execution.md#exe-04)

查看该步骤的依赖、阻塞原因及关联记录。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `intentId` | `string` | 是 | 执行意图编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Intent`](schemas.md#intent)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 预留，暂无独立调用。

<a id="exe-05"></a>

### EXE-05　检索事实

`GET /api/tasks/{taskId}/facts`　**REST · 已调用**　`listFacts`　[示例与响应](execution.md#exe-05)

筛选观测或推断及其来源。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `round` | `integer` | 否 | 指定执行轮次，省略取全部轮次 · ≥ 1 |
| query | `nodeId` | `string` | 否 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `confidence` | `string` | 否 | 观测或推断 · 枚举 observed / inferred |
| query | `source` | `string` | 否 | 事实来源类别 · 枚举 target_response / tool_output / third_party_intel / operator_input / inference |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`FactPage`](schemas.md#factpage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Resources.tsx`

<a id="exe-06"></a>

### EXE-06　查看事实

`GET /api/tasks/{taskId}/facts/{factId}`　**REST · 预留**　`getFact`　[示例与响应](execution.md#exe-06)

展示事实出处并回查支撑证据。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `factId` | `string` | 是 | 事实编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Fact`](schemas.md#fact)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 预留，暂无独立调用。

<a id="exe-07"></a>

### EXE-07　读取活动与记录

`GET /api/tasks/{taskId}/activity`　**REST · 已调用**　`listActivity`　[示例与响应](execution.md#exe-07)

按发生时间倒序显示时间线、备注与关联记录。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `kind` | `string` | 否 | 仅指定类型记录 · 枚举 task / node / approval / intent / evidence / finding / report / note |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`ActivityPage`](schemas.md#activitypage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Resources.tsx`

<a id="exe-08"></a>

### EXE-08　添加任务备注

`POST /api/tasks/{taskId}/notes`　**REST · 预留**　`addTaskNote`　[示例与响应](execution.md#exe-08)

追加一条可回看的人工备注。备注不会发给 AI。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`TaskNote`](schemas.md#tasknote) | 是 | 任务备注 |
| body | `text` | `string` | 是 | 记录在任务时间线的说明 · 字符 ≥ 1，字符 ≤ 500 |

- 成功返回 `201` `application/json` → [`Activity`](schemas.md#activity)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 预留，暂无独立调用。

## 业务授权

<a id="eng-01"></a>

### ENG-01　查询业务授权

`GET /api/engagements`　**REST · 已调用**　`listEngagements`　[示例与响应](authorizations.md#eng-01)

按名称、编号、状态和有效期交集筛选，给授权表和日历提供数据。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `status` | `string` | 否 | 授权状态 · 枚举 scheduled / active / expiring / expired / disabled |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`EngagementPage`](schemas.md#engagementpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Access.tsx`

<a id="eng-02"></a>

### ENG-02　登记业务授权

`POST /api/engagements`　**REST · 已调用**　`createEngagement`　[示例与响应](authorizations.md#eng-02)

登记工作范围和有效期。截止日不得早于起始日。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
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

<a id="eng-03"></a>

### ENG-03　查看业务授权

`GET /api/engagements/{engagementId}`　**REST · 已调用**　`getEngagement`　[示例与响应](authorizations.md#eng-03)

查看关联任务、有效性和不可用原因。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Engagement`](schemas.md#engagement)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Access.tsx`

<a id="eng-04"></a>

### ENG-04　更新业务授权

`PUT /api/engagements/{engagementId}`　**REST · 已调用**　`updateEngagement`　[示例与响应](authorizations.md#eng-04)

整份替换可编辑字段，形成新版本。已绑定任务保留原快照。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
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

- 成功返回 `200` `application/json` → [`Engagement`](schemas.md#engagement)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Access.tsx`

<a id="eng-05"></a>

### ENG-05　停用或恢复

`PUT /api/engagements/{engagementId}/enabled`　**REST · 已调用**　`setEngagementEnabled`　[示例与响应](authorizations.md#eng-05)

恢复后仍按有效期计算可用状态，保留关联记录。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Enabled`](schemas.md#enabled) | 是 | 启用状态 |
| body | `enabled` | `boolean` | 是 | true 恢复，false 停用 |

- 成功返回 `200` `application/json` → [`Engagement`](schemas.md#engagement)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Access.tsx`

<a id="eng-06"></a>

### ENG-06　回查授权变更

`GET /api/engagements/{engagementId}/history`　**REST · 已调用**　`getEngagementHistory`　[示例与响应](authorizations.md#eng-06)

按版本倒序展示登记、修改、停用和恢复记录。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`EngagementChangePage`](schemas.md#engagementchangepage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Access.tsx`

## 审批与待办

<a id="apr-01"></a>

### APR-01　查询待办与处理历史

`GET /api/approvals`　**REST · 已调用**　`listApprovals`　[示例与响应](approvals.md#apr-01)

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

`GET /api/approvals/{approvalId}`　**REST · 已调用**　`getApproval`　[示例与响应](approvals.md#apr-02)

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

`POST /api/approvals/{approvalId}/decision`　**REST · 已调用**　`decideApproval`　[示例与响应](approvals.md#apr-03)

按已读版本和截止时间原子判定。冲突时返回生效记录并关闭确认框。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `approvalId` | `string` | 是 | 审批请求编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Decision`](schemas.md#decision) | 是 | 审批提交内容 |
| body | `decision` | `string` | 是 | 批准或拒绝 · 枚举 approved / denied |
| body | `note` | `string` | 否 | 处理意见，省略表示无意见 · 字符 ≥ 1，字符 ≤ 260 |

- 成功返回 `200` `application/json` → [`Approval`](schemas.md#approval)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / APPROVAL_CLOSED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Reviews.tsx`

<a id="apr-04"></a>

### APR-04　导出审批记录

`GET /api/approvals/export`　**下载 · 文件流 · 已调用**　`exportApprovals`　[示例与响应](approvals.md#apr-04)

导出全部命中记录及生效意见，忽略未提交的草稿。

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

- 成功返回 `200` `application/json` → [`Approval[]`](schemas.md#approval)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Reviews.tsx`

## 证据库

<a id="evd-01"></a>

### EVD-01　检索证据

`GET /api/evidence`　**REST · 已调用**　`listEvidence`　[示例与响应](evidence.md#evd-01)

按任务、来源节点、类型、收藏、关联发现和采集日期筛选。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `nodeId` | `string` | 否 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `findingId` | `string` | 否 | 安全发现编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `starred` | `boolean` | 否 | 省略不限，true 仅收藏，false 仅未收藏 |
| query | `type` | `string` | 否 | 快照、文档、日志或结构化数据 · 枚举 snapshot / document / log / structured |
| query | `linked` | `boolean` | 否 | 是否已关联发现 |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`EvidencePage`](schemas.md#evidencepage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/businessEvents.ts`、`src/components/ArchiveDetails.tsx`、`src/pages/Archive.tsx`、`src/pages/Resources.tsx`

<a id="evd-02"></a>

### EVD-02　查看证据

`GET /api/evidence/{evidenceId}`　**REST · 已调用**　`getEvidence`　[示例与响应](evidence.md#evd-02)

核对文件摘要、来源和发现链接。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `evidenceId` | `string` | 是 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Evidence`](schemas.md#evidence)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/ArchiveDetails.tsx`、`src/pages/Wiki.tsx`

<a id="evd-03"></a>

### EVD-03　预览证据

`GET /api/evidence/{evidenceId}/preview`　**REST · 已调用**　`previewEvidence`　[示例与响应](evidence.md#evd-03)

取得脱敏文字，截断或不可用时展示对应提示。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `evidenceId` | `string` | 是 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Preview`](schemas.md#preview)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/ArchiveDetails.tsx`

<a id="evd-04"></a>

### EVD-04　下载归档副本

`GET /api/evidence/{evidenceId}/file`　**下载 · 文件流 · 已调用**　`downloadEvidence`　[示例与响应](evidence.md#evd-04)

按证据编号取对应文件，保留原文件名。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `evidenceId` | `string` | 是 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/octet-stream` → `string (binary)`
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`410` SOURCE_GONE，`503` UNAVAILABLE
- 前端入口 `src/components/ArchiveDetails.tsx`

<a id="evd-05"></a>

### EVD-05　收藏或取消收藏

`PUT /api/evidence/{evidenceId}/bookmark`　**REST · 已调用**　`starEvidence`　[示例与响应](evidence.md#evd-05)

将证据收藏状态设为指定值。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `evidenceId` | `string` | 是 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Bookmark`](schemas.md#bookmark) | 是 | 收藏状态 |
| body | `starred` | `boolean` | 是 | true 收藏，false 取消收藏 |

- 成功返回 `200` `application/json` → [`Evidence`](schemas.md#evidence)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/components/ArchiveDetails.tsx`

<a id="evd-06"></a>

### EVD-06　导出证据清单

`GET /api/evidence/export`　**下载 · 文件流 · 已调用**　`exportEvidence`　[示例与响应](evidence.md#evd-06)

按筛选导出所有命中条目的元数据和来源。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `nodeId` | `string` | 否 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `findingId` | `string` | 否 | 安全发现编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `starred` | `boolean` | 否 | 省略不限，true 仅收藏，false 仅未收藏 |
| query | `type` | `string` | 否 | 快照、文档、日志或结构化数据 · 枚举 snapshot / document / log / structured |
| query | `linked` | `boolean` | 否 | 是否已关联发现 |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |

- 成功返回 `200` `application/json` → [`Evidence[]`](schemas.md#evidence)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Archive.tsx`

## 安全发现与复核

<a id="fnd-01"></a>

### FND-01　查询发现与统计

`GET /api/findings`　**REST · 已调用**　`listFindings`　[示例与响应](findings.md#fnd-01)

按任务、状态、等级、证据和登记日检索。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `evidenceId` | `string` | 否 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `severity` | `string` | 否 | 严重程度 · 枚举 info / low / medium / high / critical |
| query | `status` | `string` | 否 | 复核状态 · 枚举 candidate / verified / rejected |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`FindingPage`](schemas.md#findingpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/businessEvents.ts`、`src/pages/Archive.tsx`、`src/pages/Resources.tsx`

<a id="fnd-02"></a>

### FND-02　查看发现与历史

`GET /api/findings/{findingId}`　**REST · 已调用**　`getFinding`　[示例与响应](findings.md#fnd-02)

读取依据、建议、关联证据、复核记录及受影响报告。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `findingId` | `string` | 是 | 安全发现编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Finding`](schemas.md#finding)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/components/ArchiveDetails.tsx`、`src/pages/Wiki.tsx`

<a id="fnd-03"></a>

### FND-03　提交人工复核

`POST /api/findings/{findingId}/reviews`　**REST · 已调用**　`reviewFinding`　[示例与响应](findings.md#fnd-03)

只处理 candidate。成功后返回新版本、复核历史和需更新的报告。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `findingId` | `string` | 是 | 安全发现编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Verdict`](schemas.md#verdict) | 是 | 复核决定 |
| body | `status` | `string` | 是 | 验证通过或驳回 · 枚举 verified / rejected |
| body | `note` | `string` | 是 | 必填复核依据，不能仅为空白 · 字符 ≥ 1，字符 ≤ 500 |
| body | `evidenceIds` | `string[]` | 是 | 同任务已归档证据，至少一项 · 项数 ≥ 1，元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Finding`](schemas.md#finding)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/components/ArchiveDetails.tsx`

<a id="fnd-04"></a>

### FND-04　导出发现

`GET /api/findings/export`　**下载 · 文件流 · 已调用**　`exportFindings`　[示例与响应](findings.md#fnd-04)

导出当前条件下的发现、证据编号与复核历史。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `evidenceId` | `string` | 否 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `severity` | `string` | 否 | 严重程度 · 枚举 info / low / medium / high / critical |
| query | `status` | `string` | 否 | 复核状态 · 枚举 candidate / verified / rejected |
| query | `from` | `string (date)` | 否 | 起始日，含当天 |
| query | `to` | `string (date)` | 否 | 截止日，含当天 |

- 成功返回 `200` `application/json` → [`Finding[]`](schemas.md#finding)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Archive.tsx`

## 知识库

<a id="kb-01"></a>

### KB-01　载入分类

`GET /api/knowledge/categories`　**REST · 已调用**　`listCategories`　[示例与响应](knowledge.md#kb-01)

显示分类树和各分类文档数。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`Category[]`](schemas.md#category)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-02"></a>

### KB-02　创建分类

`POST /api/knowledge/categories`　**REST · 已调用**　`createCategory`　[示例与响应](knowledge.md#kb-02)

新增一个可供文档选择的分类。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`CategoryInput`](schemas.md#categoryinput) | 是 | 新增分类 |
| body | `name` | `string` | 是 | 分类名，同名需提示 · 字符 ≥ 1，字符 ≤ 40 |

- 成功返回 `201` `application/json` → [`Category`](schemas.md#category)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-03"></a>

### KB-03　检索文档

`GET /api/knowledge/documents`　**REST · 已调用**　`listDocuments`　[示例与响应](knowledge.md#kb-03)

按关键词、来源、引用任务、标签和收藏状态查找文档。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `categoryId` | `string` | 否 | 知识分类编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `findingId` | `string` | 否 | 安全发现编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `evidenceId` | `string` | 否 | 证据编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `starred` | `boolean` | 否 | 省略不限，true 仅收藏，false 仅未收藏 |
| query | `tag` | `string` | 否 | 精确标签 · 字符 ≥ 1，字符 ≤ 70 |
| query | `archived` | `boolean` | 否 | true 仅归档，false 仅在用 · 默认 false |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`DocumentPage`](schemas.md#documentpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

<a id="kb-04"></a>

### KB-04　导入 Markdown 草稿

`POST /api/knowledge/import`　**上传 · 单文件 · 已调用**　`parseMarkdown`　[示例与响应](knowledge.md#kb-04)

解析文件后返回编辑预览，确认保存才创建正式文档。

请求体使用 `multipart/form-data`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| form-data | `$` | [`MarkdownImport`](schemas.md#markdownimport) | 是 | 导入表单 |
| form-data | `file` | `string (binary)` | 是 | UTF-8 的 .md、.markdown 或 .txt 文件，1 字节至 1 MiB，正文非空且最多 40000 字符 |

- 成功返回 `200` `application/json` → [`ImportedDraft`](schemas.md#importeddraft)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`413` FILE_TOO_LARGE，`415` UNSUPPORTED_MEDIA，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-05"></a>

### KB-05　保存新文档

`POST /api/knowledge/documents`　**REST · 已调用**　`createDocument`　[示例与响应](knowledge.md#kb-05)

保存手工填写、导入或由证据与发现整理的内容。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`DocumentInput`](schemas.md#documentinput) | 是 | 知识文档完整内容 |
| body | `title` | `string` | 是 | 文档标题 · 字符 ≥ 1，字符 ≤ 120 |
| body | `categoryId` | `string` | 是 | 知识分类编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `tags` | `string[]` | 是 | 标签去重，用逗号连接后不超过 70 字符 · 元素唯一，每项 字符 ≥ 1，字符 ≤ 70 |
| body | `body` | `string` | 是 | Markdown 正文 · 字符 ≥ 1，字符 ≤ 40000 |
| body | `sources` | [`DocumentSource[]`](schemas.md#documentsource) | 是 | 原始来源，无来源传 [] |
| body | `sources[].type` | `string` | 是 | 证据或发现 · 枚举 evidence / finding |
| body | `sources[].id` | `string` | 是 | 来源记录编号 · 字符 ≥ 1 |
| body | `sources[].taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `201` `application/json` → [`Document`](schemas.md#document)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-06"></a>

### KB-06　阅读最新文档

`GET /api/knowledge/documents/{documentId}`　**REST · 已调用**　`getDocument`　[示例与响应](knowledge.md#kb-06)

取得当前正文、归档状态、来源和已引用任务。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Document`](schemas.md#document)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-07"></a>

### KB-07　保存文档修改

`PUT /api/knowledge/documents/{documentId}`　**REST · 已调用**　`editDocument`　[示例与响应](knowledge.md#kb-07)

整份保存并追加新修订。遇到冲突保留本地编辑文本。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`DocumentInput`](schemas.md#documentinput) | 是 | 知识文档完整内容 |
| body | `title` | `string` | 是 | 文档标题 · 字符 ≥ 1，字符 ≤ 120 |
| body | `categoryId` | `string` | 是 | 知识分类编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `tags` | `string[]` | 是 | 标签去重，用逗号连接后不超过 70 字符 · 元素唯一，每项 字符 ≥ 1，字符 ≤ 70 |
| body | `body` | `string` | 是 | Markdown 正文 · 字符 ≥ 1，字符 ≤ 40000 |
| body | `sources` | [`DocumentSource[]`](schemas.md#documentsource) | 是 | 原始来源，无来源传 [] |
| body | `sources[].type` | `string` | 是 | 证据或发现 · 枚举 evidence / finding |
| body | `sources[].id` | `string` | 是 | 来源记录编号 · 字符 ≥ 1 |
| body | `sources[].taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Document`](schemas.md#document)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED / REFERENCE_INVALID，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-08"></a>

### KB-08　查看修订历史

`GET /api/knowledge/documents/{documentId}/revisions`　**REST · 已调用**　`listRevisions`　[示例与响应](knowledge.md#kb-08)

按修订号倒序列出历史内容和恢复来源。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`RevisionPage`](schemas.md#revisionpage)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-09"></a>

### KB-09　打开历史引用

`GET /api/knowledge/documents/{documentId}/revisions/{revision}`　**REST · 已调用**　`getRevision`　[示例与响应](knowledge.md#kb-09)

按消息引用的固定修订号读取原文，缺失时保留引用标题。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `revision` | `integer` | 是 | 指定知识修订号 · ≥ 1 |

- 成功返回 `200` `application/json` → [`Revision`](schemas.md#revision)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`410` SOURCE_GONE，`503` UNAVAILABLE
- 前端入口 `src/components/Knowledge.tsx`

<a id="kb-10"></a>

### KB-10　从历史恢复

`POST /api/knowledge/documents/{documentId}/revisions/{revision}/restore`　**REST · 已调用**　`restoreRevision`　[示例与响应](knowledge.md#kb-10)

以指定内容追加新修订，保留原来的历史与来源。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `revision` | `integer` | 是 | 指定知识修订号 · ≥ 1 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |

- 成功返回 `200` `application/json` → [`Document`](schemas.md#document)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`410` SOURCE_GONE，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-11"></a>

### KB-11　归档或恢复文档

`PUT /api/knowledge/documents/{documentId}/archive`　**REST · 已调用**　`archiveDocument`　[示例与响应](knowledge.md#kb-11)

归档后停止新的引用，已有消息继续按修订号回看。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`ArchiveFlag`](schemas.md#archiveflag) | 是 | 知识归档标记 |
| body | `archived` | `boolean` | 是 | true 归档，false 恢复 |

- 成功返回 `200` `application/json` → [`Document`](schemas.md#document)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-12"></a>

### KB-12　切换知识收藏

`PUT /api/knowledge/documents/{documentId}/bookmark`　**REST · 已调用**　`starDocument`　[示例与响应](knowledge.md#kb-12)

将收藏标记设为目标值。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Bookmark`](schemas.md#bookmark) | 是 | 收藏状态 |
| body | `starred` | `boolean` | 是 | true 收藏，false 取消收藏 |

- 成功返回 `200` `application/json` → [`Document`](schemas.md#document)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Wiki.tsx`

<a id="kb-13"></a>

### KB-13　导出知识文档

`GET /api/knowledge/documents/{documentId}/revisions/{revision}/file`　**下载 · 文件流 · 已调用**　`downloadDocument`　[示例与响应](knowledge.md#kb-13)

导出所选修订的 Markdown 正文及标题。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `revision` | `integer` | 是 | 指定知识修订号 · ≥ 1 |

- 成功返回 `200` `text/markdown` → `string`
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`410` SOURCE_GONE，`503` UNAVAILABLE
- 前端入口 `src/components/Knowledge.tsx`

## 报告中心

<a id="rpt-01"></a>

### RPT-01　列出任务报告

`GET /api/reports`　**REST · 已调用**　`listReports`　[示例与响应](reports.md#rpt-01)

包含尚未生成的任务入口、更新标记和最近成功版本。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `stale` | `boolean` | 否 | 是否需要更新 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

- 成功返回 `200` `application/json` → [`ReportHeadPage`](schemas.md#reportheadpage)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Reports.tsx`

<a id="rpt-02"></a>

### RPT-02　生成或更新快照

`POST /api/tasks/{taskId}/reports`　**REST · 异步受理 · 已调用**　`generateReport`　[示例与响应](reports.md#rpt-02)

提交一次生成作业，返回作业编号。已有同任务作业运行时先核对。 按 jobId 匹配 report.updated，断线后通过 RPT-03 核对，预览与下载使用相同版本。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `202` `application/json` → [`ReportJob`](schemas.md#reportjob)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Reports.tsx`

<a id="rpt-03"></a>

### RPT-03　核对作业状态

`GET /api/report-jobs/{jobId}`　**REST · 已调用**　`getReportJob`　[示例与响应](reports.md#rpt-03)

按作业编号核对状态，供刷新或事件缺失后恢复。进度由 report.updated 推送，成功后按返回版本取预览。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `jobId` | `string` | 是 | 生成作业编号 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`ReportJob`](schemas.md#reportjob)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Reports.tsx`

<a id="rpt-04"></a>

### RPT-04　预览指定版本

`GET /api/reports/{reportId}/versions/{version}`　**REST · 已调用**　`getReport`　[示例与响应](reports.md#rpt-04)

读取固定章节、审批、证据和各状态发现。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `reportId` | `string` | 是 | 报告编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `version` | `integer` | 是 | 报告快照版本 · ≥ 1 |

- 成功返回 `200` `application/json` → [`ReportSnapshot`](schemas.md#reportsnapshot)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Reports.tsx`

<a id="rpt-05"></a>

### RPT-05　按预览版本下载

`GET /api/reports/{reportId}/versions/{version}/file`　**下载 · 文件流 · 已调用**　`downloadReport`　[示例与响应](reports.md#rpt-05)

按 format 返回 JSON 快照或 Markdown 文件，内容来自同一版。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `reportId` | `string` | 是 | 报告编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `version` | `integer` | 是 | 报告快照版本 · ≥ 1 |
| query | `format` | `string` | 是 | json 为结构化快照，md 为 Markdown · 枚举 json / md |

- 成功返回 `200` `application/json` → [`ReportSnapshot`](schemas.md#reportsnapshot)，`200` `text/markdown` → `string`
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`503` UNAVAILABLE
- 前端入口 `src/pages/Reports.tsx`

## 系统设置与模型

<a id="set-01"></a>

### SET-01　载入系统设置

`GET /api/settings`　**REST · 启动**　`getSettings`　[示例与响应](settings.md#set-01)

读取服务商、分配方案、参数、任务预算、通知和界面偏好。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/workspace.ts`

<a id="set-02"></a>

### SET-02　检查服务商草稿

`POST /api/settings/providers/validate`　**REST · 已调用**　`validateProvider`　[示例与响应](settings.md#set-02)

校验地址格式、模型名称和标识重复项，仅检查配置，不调用外部模型。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| body | `$` | [`Provider`](schemas.md#provider) | 是 | 服务商配置 |
| body | `providerId` | `string` | 是 | 模型服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `name` | `string` | 是 | 服务商名称，全局唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `protocol` | `string` | 是 | 请求协议类型 · 枚举 openai_compatible / openai_responses / anthropic_messages / ollama |
| body | `endpoint` | `string (uri)` | 是 | HTTP(S) 基础地址，不带账号、查询串或片段 · 字符 ≥ 1，字符 ≤ 512，正则 "^https?://[^?#@]+$" |
| body | `credentialRef` | `string / null` | 是 | 已有模型凭据的引用名，无需配置时为 null · 字符 ≥ 1，字符 ≤ 128 |
| body | `enabled` | `boolean` | 是 | 是否启用服务商 |
| body | `models` | [`ProviderModel[]`](schemas.md#providermodel) | 是 | 完整模型列表，至少一个，移除前先看影响 · 项数 ≥ 1 |
| body | `models[].modelId` | `string` | 是 | 模型配置编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `models[].name` | `string` | 是 | 展示名，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `models[].remoteName` | `string` | 是 | 上游模型标识，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 128，正则 "^\\S+$" |
| body | `models[].enabled` | `boolean` | 是 | 能否用于新分配 |

- 成功返回 `200` `application/json` → [`ProviderCheck`](schemas.md#providercheck)
- 失败返回 `400` BAD_REQUEST，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-03"></a>

### SET-03　预览设置变更

`POST /api/settings/impact`　**REST · 已调用**　`previewSettings`　[示例与响应](settings.md#set-03)

按候选配置列出受影响的模块、任务和替代模型。reset 仅需 action。 仅允许以下四种组合。save 配 provider，remove 配 providerId，allocate 配 allocation，reset 仅传 action。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| body | `$` | [`ImpactInput`](schemas.md#impactinput) | 是 | 待预检的配置变化 |
| body | `action` | `string` | 是 | 变更服务商、移除、分配、重置 · 枚举 save / remove / allocate / reset |
| body | `provider` | [`Provider`](schemas.md#provider) | 条件 | save 时必填，使用完整新值 |
| body | `provider.providerId` | `string` | 是 | 模型服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `provider.name` | `string` | 是 | 服务商名称，全局唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `provider.protocol` | `string` | 是 | 请求协议类型 · 枚举 openai_compatible / openai_responses / anthropic_messages / ollama |
| body | `provider.endpoint` | `string (uri)` | 是 | HTTP(S) 基础地址，不带账号、查询串或片段 · 字符 ≥ 1，字符 ≤ 512，正则 "^https?://[^?#@]+$" |
| body | `provider.credentialRef` | `string / null` | 是 | 已有模型凭据的引用名，无需配置时为 null · 字符 ≥ 1，字符 ≤ 128 |
| body | `provider.enabled` | `boolean` | 是 | 是否启用服务商 |
| body | `provider.models` | [`ProviderModel[]`](schemas.md#providermodel) | 是 | 完整模型列表，至少一个，移除前先看影响 · 项数 ≥ 1 |
| body | `provider.models[].modelId` | `string` | 是 | 模型配置编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `provider.models[].name` | `string` | 是 | 展示名，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `provider.models[].remoteName` | `string` | 是 | 上游模型标识，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 128，正则 "^\\S+$" |
| body | `provider.models[].enabled` | `boolean` | 是 | 能否用于新分配 |
| body | `providerId` | `string` | 条件 | remove 时必填，要删除的服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `allocation` | [`Allocation`](schemas.md#allocation) | 条件 | allocate 时必填 |
| body | `allocation.mode` | `string` | 是 | 统一模型或按模块分配 · 枚举 shared / separate |
| body | `allocation.assignment` | [`Assignments`](schemas.md#assignments) | 是 | 保留非当前模式的备用方案 |
| body | `allocation.assignment.shared` | `string` | 是 | 统一分配 · 字符 ≥ 1，字符 ≤ 128 |
| body | `allocation.assignment.pi` | `string` | 是 | Pi 会话与调度模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `allocation.assignment.planner` | `string` | 是 | Planner 规划模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `allocation.assignment.worker` | `string` | 是 | Worker 默认模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `allocation.options` | [`Parameters`](schemas.md#parameters) | 是 | 按分配槽记录模型参数 |
| body | `allocation.options.shared` | [`ModelParameters`](schemas.md#modelparameters) | 是 | 统一参数 |
| body | `allocation.options.shared.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `allocation.options.shared.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `allocation.options.pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Pi 参数 |
| body | `allocation.options.pi.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `allocation.options.pi.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `allocation.options.planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Planner 参数 |
| body | `allocation.options.planner.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `allocation.options.planner.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `allocation.options.worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Worker 参数 |
| body | `allocation.options.worker.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `allocation.options.worker.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |

- 成功返回 `200` `application/json` → [`SettingsImpact`](schemas.md#settingsimpact)
- 失败返回 `400` BAD_REQUEST，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-04"></a>

### SET-04　添加服务商

`POST /api/settings/providers`　**REST · 已调用**　`createProvider`　[示例与响应](settings.md#set-04)

使用前端生成的新服务商和模型稳定编号，保留其他分配。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Provider`](schemas.md#provider) | 是 | 服务商配置 |
| body | `providerId` | `string` | 是 | 模型服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `name` | `string` | 是 | 服务商名称，全局唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `protocol` | `string` | 是 | 请求协议类型 · 枚举 openai_compatible / openai_responses / anthropic_messages / ollama |
| body | `endpoint` | `string (uri)` | 是 | HTTP(S) 基础地址，不带账号、查询串或片段 · 字符 ≥ 1，字符 ≤ 512，正则 "^https?://[^?#@]+$" |
| body | `credentialRef` | `string / null` | 是 | 已有模型凭据的引用名，无需配置时为 null · 字符 ≥ 1，字符 ≤ 128 |
| body | `enabled` | `boolean` | 是 | 是否启用服务商 |
| body | `models` | [`ProviderModel[]`](schemas.md#providermodel) | 是 | 完整模型列表，至少一个，移除前先看影响 · 项数 ≥ 1 |
| body | `models[].modelId` | `string` | 是 | 模型配置编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `models[].name` | `string` | 是 | 展示名，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `models[].remoteName` | `string` | 是 | 上游模型标识，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 128，正则 "^\\S+$" |
| body | `models[].enabled` | `boolean` | 是 | 能否用于新分配 |

- 成功返回 `201` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT / STATE_CHANGED / MODEL_IN_USE，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-05"></a>

### SET-05　修改服务商与模型

`PUT /api/settings/providers/{providerId}`　**REST · 已调用**　`saveProvider`　[示例与响应](settings.md#set-05)

编辑、增删或停用模型，整体停用服务商时一并保存替换方案。 若影响已分配模型，必须一次提供全部四个槽位的 replacements。provider.providerId 须等于路径编号。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `providerId` | `string` | 是 | 模型服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`SaveProvider`](schemas.md#saveprovider) | 是 | 服务商与替换方案 |
| body | `provider` | [`Provider`](schemas.md#provider) | 是 | 完整服务商和模型清单，编号必须等于路径编号 |
| body | `provider.providerId` | `string` | 是 | 模型服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `provider.name` | `string` | 是 | 服务商名称，全局唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `provider.protocol` | `string` | 是 | 请求协议类型 · 枚举 openai_compatible / openai_responses / anthropic_messages / ollama |
| body | `provider.endpoint` | `string (uri)` | 是 | HTTP(S) 基础地址，不带账号、查询串或片段 · 字符 ≥ 1，字符 ≤ 512，正则 "^https?://[^?#@]+$" |
| body | `provider.credentialRef` | `string / null` | 是 | 已有模型凭据的引用名，无需配置时为 null · 字符 ≥ 1，字符 ≤ 128 |
| body | `provider.enabled` | `boolean` | 是 | 是否启用服务商 |
| body | `provider.models` | [`ProviderModel[]`](schemas.md#providermodel) | 是 | 完整模型列表，至少一个，移除前先看影响 · 项数 ≥ 1 |
| body | `provider.models[].modelId` | `string` | 是 | 模型配置编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `provider.models[].name` | `string` | 是 | 展示名，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 80 |
| body | `provider.models[].remoteName` | `string` | 是 | 上游模型标识，同服务商内唯一 · 字符 ≥ 1，字符 ≤ 128，正则 "^\\S+$" |
| body | `provider.models[].enabled` | `boolean` | 是 | 能否用于新分配 |
| body | `replacements` | [`Assignments`](schemas.md#assignments) | 条件 | 存在失效分配时必填，覆盖全部槽位 |
| body | `replacements.shared` | `string` | 是 | 统一分配 · 字符 ≥ 1，字符 ≤ 128 |
| body | `replacements.pi` | `string` | 是 | Pi 会话与调度模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `replacements.planner` | `string` | 是 | Planner 规划模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `replacements.worker` | `string` | 是 | Worker 默认模型 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / MODEL_IN_USE，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-06"></a>

### SET-06　移除服务商

`POST /api/settings/providers/{providerId}/remove`　**REST · 已调用**　`removeProvider`　[示例与响应](settings.md#set-06)

移除和替换分配一起提交。至少保留一个可用模型，已有任务配置保留原快照。 若影响已分配模型，必须一次提供全部四个槽位的 replacements。无影响时传 {}。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| path | `providerId` | `string` | 是 | 模型服务商编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`RemoveProvider`](schemas.md#removeprovider) | 是 | 移除及替换方案 |
| body | `replacements` | [`Assignments`](schemas.md#assignments) | 条件 | 移除会影响分配时必填，无影响则传空对象作为请求体 |
| body | `replacements.shared` | `string` | 是 | 统一分配 · 字符 ≥ 1，字符 ≤ 128 |
| body | `replacements.pi` | `string` | 是 | Pi 会话与调度模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `replacements.planner` | `string` | 是 | Planner 规划模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `replacements.worker` | `string` | 是 | Worker 默认模型 · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`404` NOT_FOUND，`409` IDEMPOTENCY_CONFLICT / MODEL_IN_USE，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-07"></a>

### SET-07　保存模型分配与参数

`PUT /api/settings/allocation`　**REST · 已调用**　`saveAllocation`　[示例与响应](settings.md#set-07)

确认统一模型或按模块分配，应用于后续新任务和显式恢复继承的任务。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Allocation`](schemas.md#allocation) | 是 | 模型选择方案 |
| body | `mode` | `string` | 是 | 统一模型或按模块分配 · 枚举 shared / separate |
| body | `assignment` | [`Assignments`](schemas.md#assignments) | 是 | 保留非当前模式的备用方案 |
| body | `assignment.shared` | `string` | 是 | 统一分配 · 字符 ≥ 1，字符 ≤ 128 |
| body | `assignment.pi` | `string` | 是 | Pi 会话与调度模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `assignment.planner` | `string` | 是 | Planner 规划模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `assignment.worker` | `string` | 是 | Worker 默认模型 · 字符 ≥ 1，字符 ≤ 128 |
| body | `options` | [`Parameters`](schemas.md#parameters) | 是 | 按分配槽记录模型参数 |
| body | `options.shared` | [`ModelParameters`](schemas.md#modelparameters) | 是 | 统一参数 |
| body | `options.shared.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `options.shared.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `options.pi` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Pi 参数 |
| body | `options.pi.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `options.pi.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `options.planner` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Planner 参数 |
| body | `options.planner.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `options.planner.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |
| body | `options.worker` | [`ModelParameters`](schemas.md#modelparameters) | 是 | Worker 参数 |
| body | `options.worker.temperature` | `number` | 是 | 采样温度 · ≥ 0，≤ 1 |
| body | `options.worker.maxTokens` | `integer` | 是 | 单次输出上限，单位 token · ≥ 128，≤ 131072 |

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT / MODEL_IN_USE，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-08"></a>

### SET-08　更新新任务默认预算

`PUT /api/settings/defaults`　**REST · 已调用**　`saveDefaults`　[示例与响应](settings.md#set-08)

同时保存并行数、轮次与调用上限，已有任务保持原预算。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Budget`](schemas.md#budget) | 是 | 任务预算上限 |
| body | `workers` | `integer` | 是 | 并行 Worker 上限 · ≥ 1，≤ 8 |
| body | `turns` | `integer` | 是 | 可用轮次 · ≥ 3，≤ 1000 |
| body | `calls` | `integer` | 是 | 调用次数上限 · ≥ 1，≤ 10000 |

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-09"></a>

### SET-09　更新界面与通知偏好

`PUT /api/settings/preferences`　**REST · 已调用**　`savePreferences`　[示例与响应](settings.md#set-09)

保存启动页、动效、对话快捷键和提醒选项，不影响任务配置版本。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |
| body | `$` | [`Preferences`](schemas.md#preferences) | 是 | 界面及通知偏好 |
| body | `start` | `string` | 是 | 启动时显示的一级页面 · 枚举 dash / sessions / tasks / access / reviews / library / issues / wiki / reports / settings |
| body | `motion` | `boolean` | 是 | 界面动效 |
| body | `chatOpen` | `boolean` | 是 | 宽屏默认展开对话 |
| body | `recents` | `boolean` | 是 | 显示最近访问 |
| body | `shortcut` | `string` | 是 | Enter 或 Ctrl/Command + Enter 发送 · 枚举 enter / ctrl |
| body | `notifyReview` | `boolean` | 是 | 待审批通知 |
| body | `notifyIssue` | `boolean` | 是 | 发现复核通知 |
| body | `notifyExpiry` | `boolean` | 是 | 业务授权剩余 7 日内提醒 |
| body | `badge` | `boolean` | 是 | 显示未读角标 |

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-10"></a>

### SET-10　恢复初始设置

`POST /api/settings/reset`　**REST · 已调用**　`resetSettings`　[示例与响应](settings.md#set-10)

确认影响后重置服务商、分配、参数、预算及偏好，保留任务、对话和知识文档。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1 |

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT / MODEL_IN_USE，`412` VERSION_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

<a id="set-11"></a>

### SET-11　导出设置副本

`GET /api/settings/export`　**下载 · 文件流 · 已调用**　`exportSettings`　[示例与响应](settings.md#set-11)

导出当前配置 JSON，模型凭据仅保留引用名。

无请求体。

没有路径、查询、请求头或正文参数。

- 成功返回 `200` `application/json` → [`Settings`](schemas.md#settings)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/pages/Settings.tsx`

## 通知

<a id="ntf-01"></a>

### NTF-01　读取通知

`GET /api/notifications`　**REST · 启动**　`listNotifications`　[示例与响应](notifications.md#ntf-01)

按新到旧分页，独立返回未读总数。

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

<a id="ntf-02"></a>

### NTF-02　标记已读

`POST /api/notifications/read`　**REST · 已调用**　`markRead`　[示例与响应](notifications.md#ntf-02)

提交一个或一批编号，重复提交维持已读，待办计数保持独立。

请求体使用 `application/json`。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次操作的唯一键，重查后重试沿用 · 字符 ≥ 1，字符 ≤ 128 |
| body | `$` | [`MarkRead`](schemas.md#markread) | 是 | 标记已读范围 |
| body | `notificationIds` | `string[]` | 是 | 一条或多条已加载编号，每次最多 100 条 · 项数 ≥ 1，项数 ≤ 100，元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `application/json` → [`ReadResult`](schemas.md#readresult)
- 失败返回 `400` BAD_REQUEST，`409` IDEMPOTENCY_CONFLICT，`422` VALIDATION_FAILED，`503` UNAVAILABLE
- 前端入口 `src/App.tsx`

## 实时事件与断线恢复

<a id="sse-01"></a>

### SSE-01　订阅工作空间变更

`GET /api/events`　**SSE · 30 种事件 · 启动**　`subscribeEvents`　[示例与响应](events.md#sse-01)

连接后按游标顺序接续读取，支持断线补发。每帧 data 的结构见 EventEnvelope。 工作空间单向长连接。Last-Event-ID 优先于 after，二者都省略时从当前开始。逐帧解析 data，游标失效时处理 stream.reset。

无请求体。

| 位置 | 参数 | 类型 | 必填 | 说明与限制 |
| --- | --- | --- | --- | --- |
| query | `after` | `string` | 否 | 从快照或最后已处理事件之后开始，省略从连接建立时开始 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Last-Event-ID` | `string` | 否 | 自动重连由浏览器发送，优先于 after · 字符 ≥ 1，字符 ≤ 128 |

- 成功返回 `200` `text/event-stream` → [`EventEnvelope`](schemas.md#eventenvelope)
- 失败返回 `400` BAD_REQUEST，`503` UNAVAILABLE
- 前端入口 `src/api/events.ts`
