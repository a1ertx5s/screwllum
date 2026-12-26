# 审批与待办

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

同一审批仅能完成一次，后到的不同请求收到 `409 APPROVAL_CLOSED` 与 `currentApproval`。人工审批完成不会让已暂停的任务自动恢复。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [APR-01](approvals.md#apr-01) | 查询待办与处理历史 | `GET /api/approvals` | REST | `200` [`ApprovalPage`](schemas.md#approvalpage) |
| [APR-02](approvals.md#apr-02) | 核对审批详情 | `GET /api/approvals/{approvalId}` | REST | `200` [`Approval`](schemas.md#approval) |
| [APR-03](approvals.md#apr-03) | 提交决定 | `POST /api/approvals/{approvalId}/decision` | REST | `200` [`Approval`](schemas.md#approval) |

<a id="apr-01"></a>

## APR-01　查询待办与处理历史

`GET /api/approvals`　REST　`listApprovals`

在待审批和各终态间查询，时间按申请日过滤。

### 请求参数

[含嵌套字段的参数表](parameters.md#apr-01)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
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

### 成功响应

`200` · `application/json` · [`ApprovalPage`](schemas.md#approvalpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Approval[]`](schemas.md#approval) | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/approvals?limit=20 HTTP/1.1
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
      "approvalId": "APR-012",
      "sessionId": "ses-01",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "engagementId": "AUTH-048",
      "version": 3,
      "engagementVersion": 3,
      "title": "写入审计摘要",
      "initiator": "Worker 03",
      "scope": "归档目录",
      "preview": "归档摘要，共 3 项。",
      "status": "pending",
      "createdAt": "2026-12-26T06:32:18Z",
      "expiresAt": "2026-12-26T07:00:00Z",
      "serverTime": "2026-12-26T06:35:00Z",
      "result": null
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>

<a id="apr-02"></a>

## APR-02　核对审批详情

`GET /api/approvals/{approvalId}`　REST　`getApproval`

从任一关联入口打开同一份记录。以服务端时间判断截止状态。

### 请求参数

[含嵌套字段的参数表](parameters.md#apr-02)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `approvalId` | `string` | 是 | 审批请求编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`Approval`](schemas.md#approval)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

```http
GET /api/approvals/APR-012 HTTP/1.1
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
  "approvalId": "APR-012",
  "sessionId": "ses-01",
  "taskId": "TSK-2026-048",
  "nodeId": "node-w03",
  "engagementId": "AUTH-048",
  "version": 3,
  "engagementVersion": 3,
  "title": "写入审计摘要",
  "initiator": "Worker 03",
  "scope": "归档目录",
  "preview": "归档摘要，共 3 项。",
  "status": "pending",
  "createdAt": "2026-12-26T06:32:18Z",
  "expiresAt": "2026-12-26T07:00:00Z",
  "serverTime": "2026-12-26T06:35:00Z",
  "result": null
}
```

</details>

<a id="apr-03"></a>

## APR-03　提交决定

`POST /api/approvals/{approvalId}/decision`　REST　`decideApproval`

按已读版本和截止时间原子判定。冲突时返回生效记录并关闭确认框。

### 请求参数

[含嵌套字段的参数表](parameters.md#apr-03)　`application/json`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `approvalId` | `string` | 是 | 审批请求编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |
| body | `decision` | `string` | 是 | 批准或拒绝 · 枚举 approved / denied |
| body | `note` | `string` | 否 | 处理意见，省略表示无意见 · 字符 ≥ 1，字符 ≤ 260 |

### 成功响应

`200` · `application/json` · [`Approval`](schemas.md#approval)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / APPROVAL_CLOSED` |
| 412 | `VERSION_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

```http
POST /api/approvals/APR-012/decision HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "decision": "approved",
  "note": "核对完成"
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T06:35:00Z

{
  "approvalId": "APR-012",
  "sessionId": "ses-01",
  "taskId": "TSK-2026-048",
  "nodeId": "node-w03",
  "engagementId": "AUTH-048",
  "version": 4,
  "engagementVersion": 3,
  "title": "写入审计摘要",
  "initiator": "Worker 03",
  "scope": "归档目录",
  "preview": "归档摘要，共 3 项。",
  "status": "approved",
  "createdAt": "2026-12-26T06:32:18Z",
  "expiresAt": "2026-12-26T07:00:00Z",
  "serverTime": "2026-12-26T06:35:00Z",
  "result": {
    "source": "operator",
    "actor": "复核员",
    "decidedAt": "2026-12-26T06:35:00Z",
    "note": "核对完成",
    "effect": "步骤已确认，等待任务继续。"
  }
}
```

</details>
