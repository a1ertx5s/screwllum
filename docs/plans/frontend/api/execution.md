# 执行过程与任务数据

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

[BudgetUsage](schemas.md#budgetusage) 按任务独立结算。EXE-02 是只读 JSON 历史分页，实时数据通过 `execution.message` 合入。Planner 与 Worker 窗口仅展示可公开的执行摘要。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [EXE-01](execution.md#exe-01) | 读取运行快照 | `GET /api/tasks/{taskId}/execution` | REST | `200` [`Execution`](schemas.md#execution) |
| [EXE-02](execution.md#exe-02) | 回看节点执行过程 | `GET /api/tasks/{taskId}/nodes/{nodeId}/events` | REST | `200` [`NodeRecordPage`](schemas.md#noderecordpage) |

<a id="exe-01"></a>

## EXE-01　读取运行快照

`GET /api/tasks/{taskId}/execution`　REST　`getExecution`

读取拓扑、节点、每任务独立预算及相关数据的同一时点快照。

### 请求参数

[含嵌套字段的参数表](parameters.md#exe-01)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`Execution`](schemas.md#execution)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `task` | [`Task`](schemas.md#task) | 是 | — | 状态、阶段、进度及等待原因 |
| `nodes` | [`Node[]`](schemas.md#node) | 是 | — | 当前拓扑全部节点 |
| `edges` | [`Edge[]`](schemas.md#edge) | 是 | — | 节点间连接 |
| `budget` | [`BudgetUsage`](schemas.md#budgetusage) | 是 | — | 预算和累计消耗 |
| `intents` | `integer` | 是 | ≥ 0 | 意图数 |
| `facts` | `integer` | 是 | ≥ 0 | 事实数 |
| `evidence` | `integer` | 是 | ≥ 0 | 证据数 |
| `findings` | `integer` | 是 | ≥ 0 | 发现数 |
| `activity` | `integer` | 是 | ≥ 0 | 记录数 |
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
GET /api/tasks/TSK-2026-048/execution HTTP/1.1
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
  "task": {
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
  "nodes": [
    {
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "round": 2,
      "role": "pi",
      "label": "Worker 03",
      "modelId": "local.a",
      "assignment": "记录说明",
      "status": "waiting",
      "waitReason": "等待确认",
      "approvalId": "APR-012",
      "version": 3,
      "updatedAt": "2026-12-26T06:32:18Z"
    },
    {
      "taskId": "TSK-2026-048",
      "nodeId": "node-p01",
      "round": 2,
      "role": "planner",
      "label": "Planner",
      "modelId": "local.a",
      "assignment": "汇总归档进度",
      "status": "running",
      "waitReason": null,
      "approvalId": null,
      "version": 3,
      "updatedAt": "2026-12-26T06:32:18Z"
    },
    {
      "taskId": "TSK-2026-048",
      "nodeId": "node-pi",
      "round": 2,
      "role": "pi",
      "label": "Pi Engine",
      "modelId": "local.a",
      "assignment": "协调会话任务",
      "status": "running",
      "waitReason": null,
      "approvalId": null,
      "version": 3,
      "updatedAt": "2026-12-26T06:32:18Z"
    }
  ],
  "edges": [
    {
      "from": "node-w03",
      "to": "node-p01",
      "label": "返回资料摘要"
    }
  ],
  "budget": {
    "limits": {
      "workers": 3,
      "turns": 15,
      "calls": 70
    },
    "activeWorkers": 1,
    "usedTurns": 2,
    "usedCalls": 3,
    "version": 3,
    "allocatedTurns": 15,
    "allocatedToolCalls": 70,
    "reservedTurns": 1,
    "reservedCalls": 1,
    "topups": 0
  },
  "intents": 1,
  "facts": 1,
  "evidence": 1,
  "findings": 1,
  "activity": 1,
  "version": 3
}
```

</details>

<a id="exe-02"></a>

## EXE-02　回看节点执行过程

`GET /api/tasks/{taskId}/nodes/{nodeId}/events`　REST　`listNodeRecords`

只读 JSON 分页，按节点和轮次查历史。记录按 sequence 升序，同 execution.message 共用 eventId。 只读 JSON 历史分页。实时新增记录来自 SSE-01 的 execution.message。

### 请求参数

[含嵌套字段的参数表](parameters.md#exe-02)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| path | `nodeId` | `string` | 是 | 拓扑节点编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `round` | `integer` | 否 | 指定执行轮次，省略取全部轮次 · ≥ 1 |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

### 成功响应

`200` · `application/json` · [`NodeRecordPage`](schemas.md#noderecordpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`NodeRecord[]`](schemas.md#noderecord) | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/tasks/TSK-2026-048/nodes/node-w03/events?limit=20 HTTP/1.1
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
      "eventId": "evt-109",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "round": 2,
      "sequence": 9,
      "occurredAt": "2026-12-26T06:32:18Z",
      "sender": "Worker 03",
      "receiver": "Planner",
      "kind": "feedback",
      "summary": "归档目录已核对，等待确认摘要。",
      "links": [
        {
          "type": "task",
          "id": "TSK-2026-048",
          "label": "文档站基线复核"
        }
      ]
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>
