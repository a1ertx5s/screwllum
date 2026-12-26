# 工作台概览

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

空工作空间依然提供合法的初始快照与游标。工作台其他页面操作见[范围表](coverage.md)。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [DSH-01](dashboard.md#dsh-01) | 工作台概览 | `GET /api/dashboard` | REST | `200` [`Dashboard`](schemas.md#dashboard) |

<a id="dsh-01"></a>

## DSH-01　工作台概览

`GET /api/dashboard`　REST　`getDashboard`

读取初始工作空间快照，空库也返回 X-Event-Cursor。由此游标接续 SSE。

### 请求参数

[含嵌套字段的参数表](parameters.md#dsh-01)　无请求体。

无额外参数。

### 成功响应

`200` · `application/json` · [`Dashboard`](schemas.md#dashboard)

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

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

```http
GET /api/dashboard HTTP/1.1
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
  "tasks": {
    "all": 1,
    "draft": 0,
    "active": 1,
    "paused": 0,
    "closing": 0,
    "completed": 0,
    "failed": 0,
    "cancelled": 0,
    "pendingApproval": 1
  },
  "evidence": 1,
  "findings": {
    "info": 0,
    "low": 0,
    "medium": 1,
    "high": 0,
    "critical": 0
  },
  "documents": 1,
  "pendingApprovals": 1,
  "todos": 2,
  "recentTasks": [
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
    }
  ],
  "recentSessions": [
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
  "asOf": "2026-12-26T06:35:00Z"
}
```

</details>
