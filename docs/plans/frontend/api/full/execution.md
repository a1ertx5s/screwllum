# 执行过程与任务数据

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　任务拓扑、居中数据窗口、只读节点对话

**第五阶段调用范围**　EXE-01、02、03、05、07 已有前端调用。EXE-04、06、08 预留。EXE-02 是分页 JSON，实时追加使用 [SSE-01](events.md#sse-01) 的 `execution.message`。

Pi、Planner、Worker 共用一套有序记录。节点窗口按任务、节点和执行轮次定位，仅展示可公开的分工、反馈与结果摘要，不提供发消息的操作。执行轮次 round 与 Pi 对话 turnId 独立。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [EXE-01](execution.md#exe-01) | 读取运行快照 | `GET /api/tasks/{taskId}/execution` | REST · JSON | 渲染拓扑、阶段、用量与数据卡片计数。 |
| [EXE-02](execution.md#exe-02) | 回看节点执行过程 | `GET /api/tasks/{taskId}/nodes/{nodeId}/events` | REST · JSON | 按节点读取只读对话。首屏取最近记录，向前翻页，页内按 sequence 升序，与实时消息按 eventId 合并。 |
| [EXE-03](execution.md#exe-03) | 检索意图 | `GET /api/tasks/{taskId}/intents` | REST · JSON | 按状态、轮次和节点定位规划步骤。 |
| [EXE-04](execution.md#exe-04) | 查看意图 | `GET /api/tasks/{taskId}/intents/{intentId}` | REST · JSON | 查看该步骤的依赖、阻塞原因及关联记录。 |
| [EXE-05](execution.md#exe-05) | 检索事实 | `GET /api/tasks/{taskId}/facts` | REST · JSON | 筛选观测或推断及其来源。 |
| [EXE-06](execution.md#exe-06) | 查看事实 | `GET /api/tasks/{taskId}/facts/{factId}` | REST · JSON | 展示事实出处并回查支撑证据。 |
| [EXE-07](execution.md#exe-07) | 读取活动与记录 | `GET /api/tasks/{taskId}/activity` | REST · JSON | 按发生时间倒序显示时间线、备注与关联记录。 |
| [EXE-08](execution.md#exe-08) | 添加任务备注 | `POST /api/tasks/{taskId}/notes` | REST · JSON | 追加一条可回看的人工备注。备注不会发给 AI。 |

<a id="exe-01"></a>

## EXE-01　读取运行快照

`GET /api/tasks/{taskId}/execution`　REST · JSON　`getExecution`

渲染拓扑、阶段、用量与数据卡片计数。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |

### 成功响应

`200` · `application/json` · [`Execution`](schemas.md#execution)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `task` | [`Task`](schemas.md#task) | 是 | — | 状态、阶段、进度及等待原因 |
| `nodes` | 数组〈[`Node`](schemas.md#node)〉 | 是 | — | 当前拓扑全部节点 |
| `edges` | 数组〈[`Edge`](schemas.md#edge)〉 | 是 | — | 节点间连接 |
| `budget` | [`BudgetUsage`](schemas.md#budgetusage) | 是 | — | 预算和累计消耗 |
| `intents` | `integer` | 是 | ≥ 0 | 意图数 |
| `facts` | `integer` | 是 | ≥ 0 | 事实数 |
| `evidence` | `integer` | 是 | ≥ 0 | 证据数 |
| `findings` | `integer` | 是 | ≥ 0 | 发现数 |
| `activity` | `integer` | 是 | ≥ 0 | 记录数 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T14:35:00+08:00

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
    "updatedAt": "2026-12-26T14:35:00+08:00"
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
      "updatedAt": "2026-12-26T14:32:18+08:00"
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
      "updatedAt": "2026-12-26T14:32:18+08:00"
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
      "updatedAt": "2026-12-26T14:32:18+08:00"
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
      "turns": 40,
      "calls": 100
    },
    "activeWorkers": 1,
    "usedTurns": 2,
    "usedCalls": 3,
    "version": 3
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

`GET /api/tasks/{taskId}/nodes/{nodeId}/events`　REST · JSON　`listNodeRecords`

按节点读取只读对话。首屏取最近记录，向前翻页，页内按 sequence 升序，与实时消息按 eventId 合并。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `path` | `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `query` | `round` | `integer` | 否 | ≥ 1 | 指定执行轮次，省略取全部轮次 |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`NodeRecordPage`](schemas.md#noderecordpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`NodeRecord`](schemas.md#noderecord)〉 | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/tasks/TSK-2026-048/nodes/node-w03/events?limit=20 HTTP/1.1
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
      "eventId": "evt-109",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "round": 2,
      "sequence": 9,
      "occurredAt": "2026-12-26T14:32:18+08:00",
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


<a id="exe-03"></a>

## EXE-03　检索意图

`GET /api/tasks/{taskId}/intents`　REST · JSON　`listIntents`

按状态、轮次和节点定位规划步骤。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `round` | `integer` | 否 | ≥ 1 | 指定执行轮次，省略取全部轮次 |
| `query` | `nodeId` | `string` | 否 | 1–128 字符 | 拓扑节点编号 |
| `query` | `status` | `string` | 否 | `pending` / `ready` / `running` / `done` / `blocked` / `exhausted` / `failed` / `cancelled` | 规划状态 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`IntentPage`](schemas.md#intentpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Intent`](schemas.md#intent)〉 | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/tasks/TSK-2026-048/intents?limit=20 HTTP/1.1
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
      "intentId": "INT-011",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "round": 2,
      "title": "文档站基线复核",
      "summary": "记录说明",
      "links": [
        {
          "type": "task",
          "id": "TSK-2026-048",
          "label": "文档站基线复核"
        }
      ],
      "version": 3,
      "updatedAt": "2026-12-26T14:32:18+08:00",
      "status": "blocked",
      "reason": "记录说明",
      "dependsOn": []
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="exe-04"></a>

## EXE-04　查看意图

`GET /api/tasks/{taskId}/intents/{intentId}`　REST · JSON　`getIntent`

查看该步骤的依赖、阻塞原因及关联记录。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `path` | `intentId` | `string` | 是 | 1–128 字符 | 执行意图编号 |

### 成功响应

`200` · `application/json` · [`Intent`](schemas.md#intent)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/tasks/TSK-2026-048/intents/INT-011 HTTP/1.1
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
  "intentId": "INT-011",
  "taskId": "TSK-2026-048",
  "nodeId": "node-w03",
  "round": 2,
  "title": "文档站基线复核",
  "summary": "记录说明",
  "links": [
    {
      "type": "task",
      "id": "TSK-2026-048",
      "label": "文档站基线复核"
    }
  ],
  "version": 3,
  "updatedAt": "2026-12-26T14:32:18+08:00",
  "status": "blocked",
  "reason": "记录说明",
  "dependsOn": []
}
```

</details>


<a id="exe-05"></a>

## EXE-05　检索事实

`GET /api/tasks/{taskId}/facts`　REST · JSON　`listFacts`

筛选观测或推断及其来源。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `round` | `integer` | 否 | ≥ 1 | 指定执行轮次，省略取全部轮次 |
| `query` | `nodeId` | `string` | 否 | 1–128 字符 | 拓扑节点编号 |
| `query` | `confidence` | `string` | 否 | `observed` / `inferred` | 观测或推断 |
| `query` | `source` | `string` | 否 | `target_response` / `tool_output` / `third_party_intel` / `operator_input` / `inference` | 事实来源类别 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`FactPage`](schemas.md#factpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Fact`](schemas.md#fact)〉 | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/tasks/TSK-2026-048/facts?limit=20 HTTP/1.1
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
      "factId": "FACT-016",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "round": 2,
      "title": "文档站基线复核",
      "summary": "记录说明",
      "links": [
        {
          "type": "task",
          "id": "TSK-2026-048",
          "label": "文档站基线复核"
        }
      ],
      "version": 3,
      "updatedAt": "2026-12-26T14:32:18+08:00",
      "source": "operator_input",
      "confidence": "observed",
      "evidenceIds": [
        "EV-034"
      ]
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="exe-06"></a>

## EXE-06　查看事实

`GET /api/tasks/{taskId}/facts/{factId}`　REST · JSON　`getFact`

展示事实出处并回查支撑证据。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `path` | `factId` | `string` | 是 | 1–128 字符 | 事实编号 |

### 成功响应

`200` · `application/json` · [`Fact`](schemas.md#fact)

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

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/tasks/TSK-2026-048/facts/FACT-016 HTTP/1.1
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
  "factId": "FACT-016",
  "taskId": "TSK-2026-048",
  "nodeId": "node-w03",
  "round": 2,
  "title": "文档站基线复核",
  "summary": "记录说明",
  "links": [
    {
      "type": "task",
      "id": "TSK-2026-048",
      "label": "文档站基线复核"
    }
  ],
  "version": 3,
  "updatedAt": "2026-12-26T14:32:18+08:00",
  "source": "operator_input",
  "confidence": "observed",
  "evidenceIds": [
    "EV-034"
  ]
}
```

</details>


<a id="exe-07"></a>

## EXE-07　读取活动与记录

`GET /api/tasks/{taskId}/activity`　REST · JSON　`listActivity`

按发生时间倒序显示时间线、备注与关联记录。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `kind` | `string` | 否 | `task` / `node` / `approval` / `intent` / `evidence` / `finding` / `report` / `note` | 仅指定类型记录 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`ActivityPage`](schemas.md#activitypage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Activity`](schemas.md#activity)〉 | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/tasks/TSK-2026-048/activity?limit=20 HTTP/1.1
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
      "taskId": "TSK-2026-048",
      "eventId": "evt-109",
      "kind": "note",
      "actor": "操作员",
      "summary": "记录说明",
      "occurredAt": "2026-12-26T14:32:18+08:00",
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


<a id="exe-08"></a>

## EXE-08　添加任务备注

`POST /api/tasks/{taskId}/notes`　REST · JSON　`addTaskNote`

追加一条可回看的人工备注。备注不会发给 AI。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`TaskNote`](schemas.md#tasknote)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `text` | `string` | 是 | 1–500 字符 | 记录在任务时间线的说明 |

### 成功响应

`201` · `application/json` · [`Activity`](schemas.md#activity)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `eventId` | `string` | 是 | 1–128 字符 | 事件编号 |
| `kind` | `string` | 是 | `task` / `node` / `approval` / `intent` / `evidence` / `finding` / `report` / `note` | 记录类别 |
| `actor` | `string` | 是 | 非空 | 来源展示名 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏内容 |
| `occurredAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `links` | 数组〈[`ResourceRef`](schemas.md#resourceref)〉 | 是 | — | 可跳转的关联记录 |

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
POST /api/tasks/TSK-2026-048/notes HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "text": "记录说明"
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "taskId": "TSK-2026-048",
  "eventId": "evt-109",
  "kind": "note",
  "actor": "操作员",
  "summary": "记录说明",
  "occurredAt": "2026-12-26T14:32:18+08:00",
  "links": [
    {
      "type": "task",
      "id": "TSK-2026-048",
      "label": "文档站基线复核"
    }
  ]
}
```

</details>

