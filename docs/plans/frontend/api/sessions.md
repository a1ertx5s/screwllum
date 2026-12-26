# 会话、消息与附件

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

一个会话可绑定多个任务。`activeTaskId`、当前浏览的任务和消息的 `taskId` 相互独立。历史会话的策略字段按实际值读取。Web 建会话只接受 `human + single`。`localPaths` 禁传，附件必须先上传。知识库引用暂缓。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [SES-01](sessions.md#ses-01) | 检索会话 | `GET /api/sessions` | REST | `200` [`SessionPage`](schemas.md#sessionpage) |
| [SES-02](sessions.md#ses-02) | 创建空会话 | `POST /api/sessions` | REST | `201` [`Session`](schemas.md#session) |
| [SES-03](sessions.md#ses-03) | 打开会话 | `GET /api/sessions/{sessionId}` | REST | `200` [`SessionDetail`](schemas.md#sessiondetail) |
| [SES-05](sessions.md#ses-05) | 回看历史消息 | `GET /api/sessions/{sessionId}/messages` | REST | `200` [`MessagePage`](schemas.md#messagepage) |
| [SES-06](sessions.md#ses-06) | 向 Pi 发送消息 | `POST /api/sessions/{sessionId}/messages` | REST · 异步受理 | `202` [`Turn`](schemas.md#turn) |
| [SES-07](sessions.md#ses-07) | 核对回复 | `GET /api/sessions/{sessionId}/turns/{turnId}` | REST | `200` [`Turn`](schemas.md#turn) |
| [SES-08](sessions.md#ses-08) | 停止本次回复 | `POST /api/sessions/{sessionId}/turns/{turnId}/stop` | REST | `200` [`Turn`](schemas.md#turn) |
| [SES-09](sessions.md#ses-09) | 重试或重新生成 | `POST /api/sessions/{sessionId}/turns/{turnId}/retry` | REST · 异步受理 | `202` [`Turn`](schemas.md#turn) |
| [SES-10](sessions.md#ses-10) | 列出会话附件 | `GET /api/sessions/{sessionId}/attachments` | REST | `200` [`AttachmentPage`](schemas.md#attachmentpage) |
| [SES-11](sessions.md#ses-11) | 上传会话附件 | `POST /api/sessions/{sessionId}/attachments` | 上传 · 单文件 | `201` [`Attachment`](schemas.md#attachment) |
| [SES-12](sessions.md#ses-12) | 预览会话附件 | `GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview` | REST | `200` [`Preview`](schemas.md#preview) |

<a id="ses-01"></a>

## SES-01　检索会话

`GET /api/sessions`　REST　`listSessions`

返回置顶优先、其余按最近活动倒序的会话。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-01)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `state` | `string` | 否 | 正常、归档或全部 · 默认 "open"，枚举 open / archived / all |
| query | `pinned` | `boolean` | 否 | 按置顶状态筛选 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

### 成功响应

`200` · `application/json` · [`SessionPage`](schemas.md#sessionpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Session[]`](schemas.md#session) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "lastActivityAt": "2026-12-26T06:35:00Z",
      "version": 3,
      "approvalMode": "human",
      "loopMode": "single",
      "maxLoopIterations": 8,
      "budgetEnvelope": {
        "maxTotalTurns": 45,
        "maxTotalToolCalls": 240,
        "maxTopups": 2
      }
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>

<a id="ses-02"></a>

## SES-02　创建空会话

`POST /api/sessions`　REST　`createSession`

创建空会话。空对象默认 human + single、8 次循环和每任务 45 轮 / 240 次工具调用 / 2 次追加。请求 self-approve 或 autonomous 返回 422 POLICY_UNSUPPORTED，禁止静默降级。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-02)　`application/json`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| body | `title` | `string` | 否 | 省略时使用默认标题 · 默认 "新会话"，字符 ≥ 1，字符 ≤ 60 |
| body | `approvalMode` | `string` | 否 | Web 首版仅允许 human，不支持的历史策略值返回 422 POLICY_UNSUPPORTED · 默认 "human"，枚举 human |
| body | `loopMode` | `string` | 否 | Web 首版仅允许 single，不支持的历史策略值返回 422 POLICY_UNSUPPORTED · 默认 "single"，枚举 single |
| body | `maxLoopIterations` | `integer` | 否 | 一次外层目标允许的最大内部循环次数 · 默认 8，≥ 1，≤ 100 |
| body | `budgetEnvelope` | [`BudgetEnvelopeInput`](schemas.md#budgetenvelopeinput) | 否 | 省略整体或子字段时应用默认值 · 默认 {"maxTotalTurns":45,"maxTotalToolCalls":240,"maxTopups":2} |
| body | `budgetEnvelope.maxTotalTurns` | `integer` | 否 | 每个任务可累计分配的轮次上限 · 默认 45，≥ 1 |
| body | `budgetEnvelope.maxTotalToolCalls` | `integer` | 否 | 每个任务可累计分配的工具调用上限 · 默认 240，≥ 1 |
| body | `budgetEnvelope.maxTopups` | `integer` | 否 | 单个任务的追加次数上限，0 表示禁止追加 · 默认 2，≥ 0 |

`{}` 合法。策略字段均可省略，`budgetEnvelope` 的子字段也逐项取默认值。显式要求 `self-approve` 或 `autonomous` 时不静默替换。下方示例同时适用于 [TSK-03](tasks.md#tsk-03) 隐式建会话时的生效策略。

```json
{
  "approvalMode": "human",
  "loopMode": "single",
  "maxLoopIterations": 8,
  "budgetEnvelope": {
    "maxTotalTurns": 45,
    "maxTotalToolCalls": 240,
    "maxTopups": 2
  }
}
```

请求 `{"loopMode":"autonomous"}` 的失败示例，HTTP 422。

```json
{
  "code": "POLICY_UNSUPPORTED",
  "message": "Web 首版仅支持 human 与 single",
  "requestId": "req-8",
  "retryable": false,
  "fields": [
    {
      "field": "loopMode",
      "reason": "请改用 single"
    }
  ]
}
```

### 成功响应

`201` · `application/json` · [`Session`](schemas.md#session)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 409 | `IDEMPOTENCY_CONFLICT` |
| 422 | `VALIDATION_FAILED / POLICY_UNSUPPORTED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

{
  "sessionId": "ses-01",
  "title": "新会话",
  "state": "open",
  "pinned": false,
  "activeTaskId": null,
  "taskIds": [],
  "lastActivityAt": "2026-12-26T06:35:00Z",
  "version": 1,
  "approvalMode": "human",
  "loopMode": "single",
  "maxLoopIterations": 8,
  "budgetEnvelope": {
    "maxTotalTurns": 45,
    "maxTotalToolCalls": 240,
    "maxTopups": 2
  }
}
```

</details>

<a id="ses-03"></a>

## SES-03　打开会话

`GET /api/sessions/{sessionId}`　REST　`getSession`

读取会话实际策略、关联任务和活动 Web Turn。兼容历史策略值。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-03)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`SessionDetail`](schemas.md#sessiondetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `session` | [`Session`](schemas.md#session) | 是 | — | 会话及 Pi 关注任务 |
| `tasks` | [`Task[]`](schemas.md#task) | 是 | — | 同会话任务摘要 |
| `activeTurn` | `Turn / null` | 是 | — | 尚未结束的回复，无则为空 |
| `attachmentCount` | `integer` | 是 | ≥ 0 | 附件总数 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
    "lastActivityAt": "2026-12-26T06:35:00Z",
    "version": 3,
    "approvalMode": "human",
    "loopMode": "single",
    "maxLoopIterations": 8,
    "budgetEnvelope": {
      "maxTotalTurns": 45,
      "maxTotalToolCalls": 240,
      "maxTopups": 2
    }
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
      "updatedAt": "2026-12-26T06:35:00Z"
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
        "end"
      ],
      "version": 3,
      "updatedAt": "2026-12-26T06:35:00Z"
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

<a id="ses-05"></a>

## SES-05　回看历史消息

`GET /api/sessions/{sessionId}/messages`　REST　`listMessages`

先取最近一页，向前翻页。页内按 sequence 升序。任务对话只取指定任务。 仅 scope=task 时必须传 taskId，其余范围禁止传入。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-05)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `scope` | `string` | 否 | all 含全部任务，session 仅无任务目标的消息，task 仅指定任务 · 默认 "all"，枚举 all / session / task |
| query | `taskId` | `string` | 条件 | scope=task 时必填，其他范围禁传 · 字符 ≥ 1，字符 ≤ 128 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

### 成功响应

`200` · `application/json` · [`MessagePage`](schemas.md#messagepage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Message[]`](schemas.md#message) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "createdAt": "2026-12-26T06:32:18Z",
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

`POST /api/sessions/{sessionId}/messages`　REST · 异步受理　`sendMessage`

一个 Web Turn 对应一次用户发送。single 走一次 send()。taskId 显式为 null 或同会话任务，回复与原消息同目标。用返回的外层 turnId 匹配 SSE。 taskId 必须显式给出，null 指会话。replyTo 须同会话且同目标。回复按 turnId 在 SSE-01 接收。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-06)　`application/json`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| body | `taskId` | `string / null` | 是 | 明确传 null 表示整个会话，传任务编号表示指定任务 · 字符 ≥ 1，字符 ≤ 128 |
| body | `text` | `string` | 是 | 去除首尾空白后的用户消息 · 字符 ≥ 1，字符 ≤ 1800 |
| body | `replyTo` | `string` | 否 | 同会话、相同目标的原消息编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `citations` | [`CiteInput[]`](schemas.md#citeinput) | 否 | 知识引用暂缓，首版省略或传空数组 · 默认 []，项数 ≤ 0 |
| body | `citations[].documentId` | `string` | 是 | 知识文档编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `citations[].revision` | `integer` | 是 | 选定的已保存修订号 · ≥ 1 |
| body | `attachmentIds` | `string[]` | 否 | 当前会话的附件，编号不可重复 · 默认 []，元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`202` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED / TURN_BUSY` |
| 422 | `VALIDATION_FAILED / REFERENCE_INVALID` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

```http
POST /api/sessions/ses-01/messages HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "taskId": "TSK-2026-048",
  "text": "请汇总本次归档记录。",
  "attachmentIds": [
    "file-02"
  ]
}
```

```http
HTTP/1.1 202 Accepted
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T06:35:00Z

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

`GET /api/sessions/{sessionId}/turns/{turnId}`　REST　`getTurn`

按外层 turnId 核对本次完整回复，内部轮次结束不提前结束外层 Turn。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-07)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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

`POST /api/sessions/{sessionId}/turns/{turnId}/stop`　REST　`stopTurn`

只终止匹配的外层 Web Turn，保留已有文字，独立后台任务继续运行。已完成时返回实际终态。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-08)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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

`POST /api/sessions/{sessionId}/turns/{turnId}/retry`　REST · 异步受理　`retryTurn`

复用原问题、目标和引用，另建回复编号，保留上次尝试。 新尝试产生新 turnId。原记录保留，后续事件按新轮次接收。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-09)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `turnId` | `string` | 是 | 回复轮次编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`202` · `application/json` · [`Turn`](schemas.md#turn)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED / TURN_BUSY` |
| 422 | `VALIDATION_FAILED / REFERENCE_INVALID` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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

`GET /api/sessions/{sessionId}/attachments`　REST　`listAttachments`

列出本会话原文件及复用它的 taskIds，可按任务筛选。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-10)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `taskId` | `string` | 否 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

### 成功响应

`200` · `application/json` · [`AttachmentPage`](schemas.md#attachmentpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Attachment[]`](schemas.md#attachment) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "createdAt": "2026-12-26T06:32:18Z",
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

`POST /api/sessions/{sessionId}/attachments`　上传 · 单文件　`uploadAttachment`

通过 multipart/form-data 单个 file 上传，返回 attachmentId。同会话多个任务可复用，Web 请求不接受本地路径。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-11)　`multipart/form-data`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| form-data | `file` | `string (binary)` | 是 | 单个原文件，1 字节至 20 MiB，保留原文件名 |

### 成功响应

`201` · `application/json` · [`Attachment`](schemas.md#attachment)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `attachmentId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话附件编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件信息 |
| `taskIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 任务编号列表 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED` |
| 413 | `FILE_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
  "createdAt": "2026-12-26T06:32:18Z",
  "version": 1
}
```

</details>

<a id="ses-12"></a>

## SES-12　预览会话附件

`GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview`　REST　`previewAttachment`

读取脱敏文本和可用状态。不可预览时展示原因。

### 请求参数

[含嵌套字段的参数表](parameters.md#ses-12)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `sessionId` | `string` | 是 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `attachmentId` | `string` | 是 | 会话附件编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`Preview`](schemas.md#preview)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `state` | `string` | 是 | 枚举 ready / unsupported / missing / expired | 可预览、格式不支持、来源缺失、已失效 |
| `text` | `string / null` | 是 | 字符 ≥ 1 | 仅 ready 时提供文字，其他状态为 null |
| `truncated` | `boolean` | 是 | — | 是否截断 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 不可预览时的可展示原因 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

{
  "state": "ready",
  "text": "审计摘要已归档",
  "truncated": false,
  "reason": null
}
```

</details>
