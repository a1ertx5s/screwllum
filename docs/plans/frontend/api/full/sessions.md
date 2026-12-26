# 会话、消息与附件

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　AI 会话、任务对话、从消息创建任务、知识引用

一段会话可含零到多个任务。归档保留历史与任务进度，恢复后可继续发送。Pi 的关注任务随快照或事件更新。浏览任务、切换收件范围、输入草稿均无写请求。每个会话同时最多有一个进行中的回复。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [SES-01](sessions.md#ses-01) | 检索会话 | `GET /api/sessions` | REST · JSON | 返回置顶优先、其余按最近活动倒序的会话。 |
| [SES-02](sessions.md#ses-02) | 创建空会话 | `POST /api/sessions` | REST · JSON | 取得稳定编号，初始无任务、无关注对象。 |
| [SES-03](sessions.md#ses-03) | 打开会话 | `GET /api/sessions/{sessionId}` | REST · JSON | 恢复会话上下文、任务选择器、附件数量和未完回复。 |
| [SES-04](sessions.md#ses-04) | 修改会话 | `PATCH /api/sessions/{sessionId}` | REST · JSON | 重命名、置顶、取消置顶、归档或恢复。至少传一项，其他字段保持不变。 |
| [SES-05](sessions.md#ses-05) | 回看历史消息 | `GET /api/sessions/{sessionId}/messages` | REST · JSON | 先取最近一页，向前翻页。页内按 sequence 升序。任务对话只取指定任务。 |
| [SES-06](sessions.md#ses-06) | 向 Pi 发送消息 | `POST /api/sessions/{sessionId}/messages` | REST · JSON | 保存用户问题并排队生成回复。回复原消息时目标必须一致。用 turnId 订阅匹配的增量。 |
| [SES-07](sessions.md#ses-07) | 核对回复 | `GET /api/sessions/{sessionId}/turns/{turnId}` | REST · JSON | 刷新或中断时读取权威轮次和消息编号，再用消息历史补全正文。 |
| [SES-08](sessions.md#ses-08) | 停止本次回复 | `POST /api/sessions/{sessionId}/turns/{turnId}/stop` | REST · JSON | 保留已生成文字，仅终止这一轮。若已完成则返回实际终态。 |
| [SES-09](sessions.md#ses-09) | 重试或重新生成 | `POST /api/sessions/{sessionId}/turns/{turnId}/retry` | REST · JSON | 复用原问题、目标和引用，另建回复编号，保留上次尝试。 |
| [SES-10](sessions.md#ses-10) | 列出会话附件 | `GET /api/sessions/{sessionId}/attachments` | REST · JSON | 为上下文、创建确认页和引用管理提供文件与已绑定任务。 |
| [SES-11](sessions.md#ses-11) | 上传会话附件 | `POST /api/sessions/{sessionId}/attachments` | 上传 · multipart/form-data | 上传成功先归入会话，随后可在创建任务或管理引用时绑定。 |
| [SES-12](sessions.md#ses-12) | 预览会话附件 | `GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview` | REST · JSON | 读取脱敏文本和可用状态。不可预览时展示原因。 |
| [SES-13](sessions.md#ses-13) | 保存附件引用 | `PUT /api/sessions/{sessionId}/attachments/{attachmentId}/tasks` | REST · JSON | 整体替换引用任务。清空引用时保留文件。 |

<a id="ses-01"></a>

## SES-01　检索会话

`GET /api/sessions`　REST · JSON　`listSessions`

返回置顶优先、其余按最近活动倒序的会话。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `state` | `string` | 否 | 默认 `"open"`，`open` / `archived` / `all` | 正常、归档或全部 |
| `query` | `pinned` | `boolean` | 否 | — | 按置顶状态筛选 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`SessionPage`](schemas.md#sessionpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Session`](schemas.md#session)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/sessions?state=open&limit=20 HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "items": [
    {
      "sessionId": "ses-01",
      "title": "文档复核",
      "state": "open",
      "pinned": true,
      "activeTaskId": "TSK-2026-048",
      "taskIds": [
        "TSK-2026-048"
      ],
      "lastActivityAt": "2026-12-26T14:35:00+08:00",
      "version": 3
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="ses-02"></a>

## SES-02　创建空会话

`POST /api/sessions`　REST · JSON　`createSession`

取得稳定编号，初始无任务、无关注对象。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`NewSession`](schemas.md#newsession)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `title` | `string` | 否 | 默认 `"新会话"`，1–60 字符 | 省略时使用默认标题 |

### 成功响应

`201` · `application/json` · [`Session`](schemas.md#session)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/sessions HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "sessionId": "ses-01",
  "title": "新会话",
  "state": "open",
  "pinned": false,
  "activeTaskId": null,
  "taskIds": [],
  "lastActivityAt": "2026-12-26T14:35:00+08:00",
  "version": 1
}
```

</details>


<a id="ses-03"></a>

## SES-03　打开会话

`GET /api/sessions/{sessionId}`　REST · JSON　`getSession`

恢复会话上下文、任务选择器、附件数量和未完回复。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |

### 成功响应

`200` · `application/json` · [`SessionDetail`](schemas.md#sessiondetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `session` | [`Session`](schemas.md#session) | 是 | — | 会话及 Pi 关注任务 |
| `tasks` | 数组〈[`Task`](schemas.md#task)〉 | 是 | — | 同会话任务摘要 |
| `activeTurn` | [`Turn`](schemas.md#turn) 或 `null` | 是 | — | 尚未结束的回复，无则为空 |
| `attachmentCount` | `integer` | 是 | ≥ 0 | 附件总数 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/sessions/ses-01 HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "session": {
    "sessionId": "ses-01",
    "title": "文档复核",
    "state": "open",
    "pinned": true,
    "activeTaskId": "TSK-2026-048",
    "taskIds": [
      "TSK-2026-048",
      "TSK-2026-049"
    ],
    "lastActivityAt": "2026-12-26T14:35:00+08:00",
    "version": 3
  },
  "tasks": [
    {
      "taskId": "TSK-2026-048",
      "sessionId": "ses-01",
      "engagementId": "AUTH-048",
      "engagementName": "内部资料复核",
      "pendingApprovalIds": [
        "APR-012"
      ],
      "lastActivity": "已整理归档记录",
      "progressBasis": "已完成步骤占已规划步骤比例",
      "name": "文档站基线复核",
      "kind": "general",
      "status": "active",
      "progress": 42,
      "phase": "整理记录",
      "waitReason": null,
      "pendingApprovals": 1,
      "actions": [
        "pause",
        "end"
      ],
      "version": 3,
      "updatedAt": "2026-12-26T14:35:00+08:00"
    },
    {
      "taskId": "TSK-2026-049",
      "sessionId": "ses-01",
      "engagementId": "AUTH-048",
      "engagementName": "内部资料复核",
      "pendingApprovalIds": [],
      "lastActivity": "已整理归档记录",
      "progressBasis": "已完成步骤占已规划步骤比例",
      "name": "复核记录归档",
      "kind": "general",
      "status": "paused",
      "progress": 42,
      "phase": "整理记录",
      "waitReason": null,
      "pendingApprovals": 0,
      "actions": [
        "resume",
        "end",
        "configure"
      ],
      "version": 3,
      "updatedAt": "2026-12-26T14:35:00+08:00"
    }
  ],
  "activeTurn": {
    "turnId": "turn-7",
    "sessionId": "ses-01",
    "taskId": "TSK-2026-048",
    "userMessageId": "msg-12",
    "assistantMessageId": "msg-13",
    "attempt": 1,
    "status": "streaming",
    "reason": null,
    "retryable": false,
    "version": 3
  },
  "attachmentCount": 1
}
```

</details>


<a id="ses-04"></a>

## SES-04　修改会话

`PATCH /api/sessions/{sessionId}`　REST · JSON　`updateSession`

重命名、置顶、取消置顶、归档或恢复。至少传一项，其他字段保持不变。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`EditSession`](schemas.md#editsession)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `title` | `string` | 否 | 1–60 字符 | 会话标题 |
| body | `pinned` | `boolean` | 否 | — | 是否置顶 |
| body | `state` | `string` | 否 | `open` / `archived` | 正常或归档 |

### 成功响应

`200` · `application/json` · [`Session`](schemas.md#session)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PATCH /api/sessions/ses-01 HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "pinned": false
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "sessionId": "ses-01",
  "title": "文档复核",
  "state": "open",
  "pinned": false,
  "activeTaskId": "TSK-2026-048",
  "taskIds": [
    "TSK-2026-048"
  ],
  "lastActivityAt": "2026-12-26T14:35:00+08:00",
  "version": 4
}
```

</details>


<a id="ses-05"></a>

## SES-05　回看历史消息

`GET /api/sessions/{sessionId}/messages`　REST · JSON　`listMessages`

先取最近一页，向前翻页。页内按 sequence 升序。任务对话只取指定任务。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `query` | `scope` | `string` | 否 | 默认 `"all"`，`all` / `session` / `task` | all 含全部任务，session 仅无任务目标的消息，task 仅指定任务 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | scope=task 时必填，其他范围禁传 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`MessagePage`](schemas.md#messagepage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Message`](schemas.md#message)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/sessions/ses-01/messages?scope=all&limit=20 HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "items": [
    {
      "messageId": "msg-12",
      "sessionId": "ses-01",
      "turnId": "turn-7",
      "taskId": "TSK-2026-048",
      "sequence": 12,
      "role": "user",
      "text": "请汇总本次归档记录。",
      "state": "complete",
      "lastIndex": 0,
      "replyTo": null,
      "citations": [
        {
          "documentId": "doc-7",
          "revision": 2,
          "title": "归档规范",
          "latestRevision": 3,
          "archived": false,
          "available": true,
          "reason": null
        }
      ],
      "attachmentIds": [
        "file-02"
      ],
      "links": [
        {
          "type": "task",
          "id": "TSK-2026-048",
          "label": "文档站基线复核"
        }
      ],
      "createdAt": "2026-12-26T14:32:18+08:00",
      "version": 3
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="ses-06"></a>

## SES-06　向 Pi 发送消息

`POST /api/sessions/{sessionId}/messages`　REST · JSON　`sendMessage`

保存用户问题并排队生成回复。回复原消息时目标必须一致。用 turnId 订阅匹配的增量。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`SendMessage`](schemas.md#sendmessage)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `taskId` | `string` 或 `null` | 是 | 1–128 字符 | 明确传 null 表示整个会话，传任务编号表示指定任务 |
| body | `text` | `string` | 是 | 1–1800 字符 | 去除首尾空白后的用户消息 |
| body | `replyTo` | `string` | 否 | 1–128 字符 | 同会话、相同目标的原消息编号 |
| body | `citations` | 数组〈[`CiteInput`](schemas.md#citeinput)〉 | 否 | 默认 `[]` | 知识引用，按选择顺序传入 |
| body | `attachmentIds` | 数组〈`string`〉 | 否 | 默认 `[]`，每项最多 128 字符 | 当前会话的附件，编号不可重复 |

### 成功响应

`202` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 409 | `TURN_BUSY` | 按 activeTurnId 恢复对话，保留待发文字 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/sessions/ses-01/messages HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "taskId": "TSK-2026-048",
  "text": "请汇总本次归档记录。",
  "citations": [
    {
      "documentId": "doc-7",
      "revision": 2
    }
  ]
}
```

```http
HTTP/1.1 202 Accepted
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "turnId": "turn-7",
  "sessionId": "ses-01",
  "taskId": "TSK-2026-048",
  "userMessageId": "msg-12",
  "assistantMessageId": "msg-13",
  "attempt": 1,
  "status": "queued",
  "reason": null,
  "retryable": false,
  "version": 3
}
```

</details>


<a id="ses-07"></a>

## SES-07　核对回复

`GET /api/sessions/{sessionId}/turns/{turnId}`　REST · JSON　`getTurn`

刷新或中断时读取权威轮次和消息编号，再用消息历史补全正文。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `path` | `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |

### 成功响应

`200` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/sessions/ses-01/turns/turn-7 HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "turnId": "turn-7",
  "sessionId": "ses-01",
  "taskId": "TSK-2026-048",
  "userMessageId": "msg-12",
  "assistantMessageId": "msg-13",
  "attempt": 1,
  "status": "streaming",
  "reason": null,
  "retryable": false,
  "version": 3
}
```

</details>


<a id="ses-08"></a>

## SES-08　停止本次回复

`POST /api/sessions/{sessionId}/turns/{turnId}/stop`　REST · JSON　`stopTurn`

保留已生成文字，仅终止这一轮。若已完成则返回实际终态。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `path` | `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |

### 成功响应

`200` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/sessions/ses-01/turns/turn-7/stop HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "turnId": "turn-7",
  "sessionId": "ses-01",
  "taskId": "TSK-2026-048",
  "userMessageId": "msg-12",
  "assistantMessageId": "msg-13",
  "attempt": 1,
  "status": "stopped",
  "reason": "已手动停止",
  "retryable": true,
  "version": 4
}
```

</details>


<a id="ses-09"></a>

## SES-09　重试或重新生成

`POST /api/sessions/{sessionId}/turns/{turnId}/retry`　REST · JSON　`retryTurn`

复用原问题、目标和引用，另建回复编号，保留上次尝试。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `path` | `turnId` | `string` | 是 | 1–128 字符 | 回复轮次编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |

### 成功响应

`202` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 409 | `TURN_BUSY` | 按 activeTurnId 恢复对话，保留待发文字 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/sessions/ses-01/turns/turn-7/retry HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
```

```http
HTTP/1.1 202 Accepted
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "turnId": "turn-8",
  "sessionId": "ses-01",
  "taskId": "TSK-2026-048",
  "userMessageId": "msg-12",
  "assistantMessageId": "msg-14",
  "attempt": 2,
  "status": "queued",
  "reason": null,
  "retryable": false,
  "version": 1
}
```

</details>


<a id="ses-10"></a>

## SES-10　列出会话附件

`GET /api/sessions/{sessionId}/attachments`　REST · JSON　`listAttachments`

为上下文、创建确认页和引用管理提供文件与已绑定任务。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`AttachmentPage`](schemas.md#attachmentpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Attachment`](schemas.md#attachment)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/sessions/ses-01/attachments?limit=20 HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "items": [
    {
      "attachmentId": "file-02",
      "sessionId": "ses-01",
      "file": {
        "name": "review.md",
        "mediaType": "text/markdown",
        "bytes": 1536,
        "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      "taskIds": [
        "TSK-2026-048"
      ],
      "createdAt": "2026-12-26T14:32:18+08:00",
      "version": 3
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="ses-11"></a>

## SES-11　上传会话附件

`POST /api/sessions/{sessionId}/attachments`　上传 · multipart/form-data　`uploadAttachment`

上传成功先归入会话，随后可在创建任务或管理引用时绑定。

### 请求参数

请求体必填，使用 `multipart/form-data`，结构见 [`FileUpload`](schemas.md#fileupload)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| form-data | `file` | `binary` | 是 | — | 单个原文件，1 字节至 20 MiB，保留原文件名 |

### 成功响应

`201` · `application/json` · [`Attachment`](schemas.md#attachment)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `attachmentId` | `string` | 是 | 1–128 字符 | 会话附件编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件信息 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 413 | `FILE_TOO_LARGE` | 显示文件上限并保留其他表单内容 |
| 415 | `UNSUPPORTED_MEDIA` | 提示重新选择文件或转换为 UTF-8 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/sessions/ses-01/attachments HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: multipart/form-data; boundary=demo

--demo
Content-Disposition: form-data; name="file"; filename="review.md"
Content-Type: text/markdown

## 归档说明
- 复核已保存的资料
--demo--
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "attachmentId": "file-02",
  "sessionId": "ses-01",
  "file": {
    "name": "review.md",
    "mediaType": "text/markdown",
    "bytes": 1536,
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "taskIds": [],
  "createdAt": "2026-12-26T14:32:18+08:00",
  "version": 1
}
```

</details>


<a id="ses-12"></a>

## SES-12　预览会话附件

`GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview`　REST · JSON　`previewAttachment`

读取脱敏文本和可用状态。不可预览时展示原因。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `path` | `attachmentId` | `string` | 是 | 1–128 字符 | 会话附件编号 |

### 成功响应

`200` · `application/json` · [`Preview`](schemas.md#preview)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `state` | `string` | 是 | `ready` / `unsupported` / `missing` / `expired` | 可预览、格式不支持、来源缺失、已失效 |
| `text` | `string` 或 `null` | 是 | 非空 | 仅 ready 时提供文字，其他状态为 null |
| `truncated` | `boolean` | 是 | — | 是否截断 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可预览时的可展示原因 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/sessions/ses-01/attachments/file-02/preview HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "state": "ready",
  "text": "审计摘要已归档",
  "truncated": false,
  "reason": null
}
```

</details>


<a id="ses-13"></a>

## SES-13　保存附件引用

`PUT /api/sessions/{sessionId}/attachments/{attachmentId}/tasks`　REST · JSON　`bindAttachment`

整体替换引用任务。清空引用时保留文件。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`TaskBindings`](schemas.md#taskbindings)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `path` | `attachmentId` | `string` | 是 | 1–128 字符 | 会话附件编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `taskIds` | 数组〈`string`〉 | 是 | 不可重复，每项最多 128 字符 | 同一会话的全部目标任务，传 [] 清空引用 |

### 成功响应

`200` · `application/json` · [`Attachment`](schemas.md#attachment)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `attachmentId` | `string` | 是 | 1–128 字符 | 会话附件编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件信息 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/sessions/ses-01/attachments/file-02/tasks HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "taskIds": [
    "TSK-2026-048"
  ]
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "attachmentId": "file-02",
  "sessionId": "ses-01",
  "file": {
    "name": "review.md",
    "mediaType": "text/markdown",
    "bytes": 1536,
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "taskIds": [
    "TSK-2026-048"
  ],
  "createdAt": "2026-12-26T14:32:18+08:00",
  "version": 4
}
```

</details>

