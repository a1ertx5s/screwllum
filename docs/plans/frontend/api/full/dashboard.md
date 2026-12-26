# 工作台与全局检索

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　工作台、我的待办、全局搜索

概览和趋势来自相同统计口径。待办按处理优先级和到期时间排列，点击后取对应模块最新详情。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [DSH-01](dashboard.md#dsh-01) | 工作台概览 | `GET /api/dashboard` | REST · JSON | 返回统计卡、最近任务与会话、发现分布及待办数量。 |
| [DSH-02](dashboard.md#dsh-02) | 切换采集趋势 | `GET /api/dashboard/trend` | REST · JSON | 读取含今天在内的近 7 天或 14 天证据和事实序列。 |
| [DSH-03](dashboard.md#dsh-03) | 查看我的待办 | `GET /api/dashboard/todos` | REST · JSON | 汇总审批、候选发现和即将到期的业务授权。 |
| [DSH-04](dashboard.md#dsh-04) | 全局检索 | `GET /api/search` | REST · JSON | 聚合匹配记录，按相关性返回可直接定位的结果。 |

<a id="dsh-01"></a>

## DSH-01　工作台概览

`GET /api/dashboard`　REST · JSON　`getDashboard`

返回统计卡、最近任务与会话、发现分布及待办数量。

### 请求参数

无路径、查询、业务请求头或请求体参数。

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
| `recentTasks` | 数组〈[`Task`](schemas.md#task)〉 | 是 | — | 最近任务，按更新时间倒序 |
| `recentSessions` | 数组〈[`Session`](schemas.md#session)〉 | 是 | — | 最近会话 |
| `asOf` | `date-time` | 是 | — | 统计截至时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T14:35:00+08:00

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
      "updatedAt": "2026-12-26T14:35:00+08:00"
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
      "lastActivityAt": "2026-12-26T14:35:00+08:00",
      "version": 3
    }
  ],
  "asOf": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="dsh-02"></a>

## DSH-02　切换采集趋势

`GET /api/dashboard/trend`　REST · JSON　`getTrend`

读取含今天在内的近 7 天或 14 天证据和事实序列。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `days` | `integer` | 否 | 默认 `7`，`7` / `14` | 窗口长度，单位天 |

### 成功响应

`200` · `application/json` · [`Trend`](schemas.md#trend)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `points` | 数组〈[`DailyPoint`](schemas.md#dailypoint)〉 | 是 | — | 按日期升序，空日补 0 |
| `evidence` | `integer` | 是 | ≥ 0 | 区间新增证据总数 |
| `facts` | `integer` | 是 | ≥ 0 | 区间新增事实总数 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/dashboard/trend?days=7 HTTP/1.1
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
  "points": [
    {
      "date": "2026-12-20",
      "evidence": 0,
      "facts": 0
    },
    {
      "date": "2026-12-21",
      "evidence": 0,
      "facts": 0
    },
    {
      "date": "2026-12-22",
      "evidence": 0,
      "facts": 0
    },
    {
      "date": "2026-12-23",
      "evidence": 0,
      "facts": 0
    },
    {
      "date": "2026-12-24",
      "evidence": 0,
      "facts": 0
    },
    {
      "date": "2026-12-25",
      "evidence": 0,
      "facts": 0
    },
    {
      "date": "2026-12-26",
      "evidence": 1,
      "facts": 1
    }
  ],
  "evidence": 1,
  "facts": 1
}
```

</details>


<a id="dsh-03"></a>

## DSH-03　查看我的待办

`GET /api/dashboard/todos`　REST · JSON　`getTodos`

汇总审批、候选发现和即将到期的业务授权。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `kind` | `string` | 否 | `approval` / `finding` / `expiry` | 仅显示指定类型 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`TodoPage`](schemas.md#todopage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Todo`](schemas.md#todo)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/dashboard/todos?limit=20 HTTP/1.1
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
      "kind": "approval",
      "title": "待审批 · 写入审计摘要",
      "target": {
        "type": "approval",
        "id": "APR-012",
        "label": "写入审计摘要"
      },
      "dueAt": "2026-12-26T15:00:00+08:00"
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="dsh-04"></a>

## DSH-04　全局检索

`GET /api/search`　REST · JSON　`searchWorkspace`

聚合匹配记录，按相关性返回可直接定位的结果。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 是 | 1–120 字符 | 非空关键词 |
| `query` | `type` | `string` | 否 | `session` / `task` / `engagement` / `approval` / `evidence` / `finding` / `document` / `node` / `fact` / `report` / `settings` | 限制结果类型 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`SearchHitPage`](schemas.md#searchhitpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`SearchHit`](schemas.md#searchhit)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/search?query=%E5%A4%8D%E6%A0%B8&limit=20 HTTP/1.1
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
      "type": "task",
      "id": "TSK-2026-048",
      "title": "文档站基线复核",
      "snippet": "记录说明"
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>

