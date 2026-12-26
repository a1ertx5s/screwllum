# 审批与待办

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　审批中心、工作台、任务节点、Pi 对话、通知

各入口共享 approvalId。只有服务端接受的决定进入历史。审批终态不能覆盖，任务暂停期间处理决定仍保持暂停。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [APR-01](approvals.md#apr-01) | 查询待办与处理历史 | `GET /api/approvals` | REST · JSON | 在待审批和各终态间查询，时间按申请日过滤。 |
| [APR-02](approvals.md#apr-02) | 核对审批详情 | `GET /api/approvals/{approvalId}` | REST · JSON | 从任一关联入口打开同一份记录。以服务端时间判断截止状态。 |
| [APR-03](approvals.md#apr-03) | 提交决定 | `POST /api/approvals/{approvalId}/decision` | REST · JSON | 按已读版本和截止时间原子判定。冲突时返回生效记录并关闭确认框。 |
| [APR-04](approvals.md#apr-04) | 导出审批记录 | `GET /api/approvals/export` | 文件下载 | 导出全部命中记录及生效意见，忽略未提交的草稿。 |

<a id="apr-01"></a>

## APR-01　查询待办与处理历史

`GET /api/approvals`　REST · JSON　`listApprovals`

在待审批和各终态间查询，时间按申请日过滤。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `sessionId` | `string` | 否 | 1–128 字符 | 会话编号 |
| `query` | `nodeId` | `string` | 否 | 1–128 字符 | 拓扑节点编号 |
| `query` | `engagementId` | `string` | 否 | 1–128 字符 | 业务授权编号 |
| `query` | `status` | `string` | 否 | `pending` / `approved` / `denied` / `expired` / `cancelled` | 审批状态，省略含所有状态 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`ApprovalPage`](schemas.md#approvalpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Approval`](schemas.md#approval)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T14:35:00+08:00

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
      "createdAt": "2026-12-26T14:32:18+08:00",
      "expiresAt": "2026-12-26T15:00:00+08:00",
      "serverTime": "2026-12-26T14:35:00+08:00",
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

`GET /api/approvals/{approvalId}`　REST · JSON　`getApproval`

从任一关联入口打开同一份记录。以服务端时间判断截止状态。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `approvalId` | `string` | 是 | 1–128 字符 | 审批请求编号 |

### 成功响应

`200` · `application/json` · [`Approval`](schemas.md#approval)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "createdAt": "2026-12-26T14:32:18+08:00",
  "expiresAt": "2026-12-26T15:00:00+08:00",
  "serverTime": "2026-12-26T14:35:00+08:00",
  "result": null
}
```

</details>


<a id="apr-03"></a>

## APR-03　提交决定

`POST /api/approvals/{approvalId}/decision`　REST · JSON　`decideApproval`

按已读版本和截止时间原子判定。冲突时返回生效记录并关闭确认框。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Decision`](schemas.md#decision)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `approvalId` | `string` | 是 | 1–128 字符 | 审批请求编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `decision` | `string` | 是 | `approved` / `denied` | 批准或拒绝 |
| body | `note` | `string` | 否 | 1–260 字符 | 处理意见，省略表示无意见 |

### 成功响应

`200` · `application/json` · [`Approval`](schemas.md#approval)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `APPROVAL_CLOSED` | 用 currentApproval 替换旧记录并刷新待办，停止确认 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "createdAt": "2026-12-26T14:32:18+08:00",
  "expiresAt": "2026-12-26T15:00:00+08:00",
  "serverTime": "2026-12-26T14:35:00+08:00",
  "result": {
    "source": "operator",
    "actor": "复核员",
    "decidedAt": "2026-12-26T14:35:00+08:00",
    "note": "核对完成",
    "effect": "步骤已确认，等待任务继续。"
  }
}
```

</details>

**被其他操作员先处理时的响应**

已过期或撤回也返回同一结构，分别将 status 设为 `expired` 或 `cancelled`。

```http
HTTP/1.1 409 Conflict
Content-Type: application/json
X-Request-Id: req-7

{
  "code": "APPROVAL_CLOSED",
  "message": "审批已处理、已过期或已撤回",
  "requestId": "req-7",
  "retryable": false,
  "currentApproval": {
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
    "createdAt": "2026-12-26T14:32:18+08:00",
    "expiresAt": "2026-12-26T15:00:00+08:00",
    "serverTime": "2026-12-26T14:35:00+08:00",
    "result": {
      "source": "operator",
      "actor": "复核员",
      "decidedAt": "2026-12-26T14:35:00+08:00",
      "note": "核对完成",
      "effect": "步骤已确认，等待任务继续。"
    }
  }
}
```



<a id="apr-04"></a>

## APR-04　导出审批记录

`GET /api/approvals/export`　文件下载　`exportApprovals`

导出全部命中记录及生效意见，忽略未提交的草稿。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `sessionId` | `string` | 否 | 1–128 字符 | 会话编号 |
| `query` | `nodeId` | `string` | 否 | 1–128 字符 | 拓扑节点编号 |
| `query` | `engagementId` | `string` | 否 | 1–128 字符 | 业务授权编号 |
| `query` | `status` | `string` | 否 | `pending` / `approved` / `denied` / `expired` / `cancelled` | 审批状态，省略含所有状态 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |

### 成功响应

`200` · `application/json` · 数组〈[`Approval`](schemas.md#approval)〉

返回完整数组，每项见 [`Approval`](schemas.md#approval)，没有匹配项时返回 `[]`。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/approvals/export HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
Content-Disposition: attachment; filename="export.json"

[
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
    "createdAt": "2026-12-26T14:32:18+08:00",
    "expiresAt": "2026-12-26T15:00:00+08:00",
    "serverTime": "2026-12-26T14:35:00+08:00",
    "result": null
  }
]
```

</details>

