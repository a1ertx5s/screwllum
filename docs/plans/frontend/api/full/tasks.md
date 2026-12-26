# 任务与创建

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　任务中心、新建确认、任务详情、会话任务卡

确认创建与开始任务分两步。一个任务只属于一个会话。新会话、任务和附件引用一起落库或一起回滚。创建结果不明时先按 clientRequestId 核对，再决定是否重试。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [TSK-01](tasks.md#tsk-01) | 任务分页与概览 | `GET /api/tasks` | REST · JSON | 筛选、排序任务并取得工作空间总数，供列表与状态卡使用。 |
| [TSK-02](tasks.md#tsk-02) | 读取创建选项 | `GET /api/tasks/create-options` | REST · JSON | 呈现业务授权的范围和有效期、允许的任务类型、模型与预算。提交时带回读取的两个版本。 |
| [TSK-03](tasks.md#tsk-03) | 确认创建任务 | `POST /api/tasks` | REST · JSON | 原子写入草稿与引用，返回实际所属会话、授权、配置与附件。clientRequestId 是本操作的幂等键。 |
| [TSK-04](tasks.md#tsk-04) | 核对创建请求 | `GET /api/task-requests/{clientRequestId}` | REST · JSON | 超时后查询。处理中按提示继续核对，已创建跳转，仅确定未创建可重试。 |
| [TSK-05](tasks.md#tsk-05) | 打开任务 | `GET /api/tasks/{taskId}` | REST · JSON | 按稳定编号恢复详情、对话归属、授权快照、配置与可执行操作。 |
| [TSK-06](tasks.md#tsk-06) | 开始任务 | `POST /api/tasks/{taskId}/start` | REST · JSON | 仅草稿可开始。重新核对授权期限、版本、模型和预算。 |
| [TSK-07](tasks.md#tsk-07) | 暂停任务 | `POST /api/tasks/{taskId}/pause` | REST · JSON | 仅运行中可暂停。保留节点、预算和对话。 |
| [TSK-08](tasks.md#tsk-08) | 继续任务 | `POST /api/tasks/{taskId}/resume` | REST · JSON | 从暂停点继续，先核对当前约束与待审情况。 |
| [TSK-09](tasks.md#tsk-09) | 提前结束 | `POST /api/tasks/{taskId}/end` | REST · JSON | 运行中或暂停时确认结束，进入收尾后转 cancelled，保留已有进度。 |
| [TSK-10](tasks.md#tsk-10) | 调整或恢复任务配置 | `PUT /api/tasks/{taskId}/config` | REST · JSON | 按任务 actions 中的 configure 开放。只影响本任务后续轮次，保留已用预算。 |

<a id="tsk-01"></a>

## TSK-01　任务分页与概览

`GET /api/tasks`　REST · JSON　`listTasks`

筛选、排序任务并取得工作空间总数，供列表与状态卡使用。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `status` | `string` | 否 | 默认 `"all"`，`all` / `draft` / `active` / `paused` / `closing` / `completed` / `failed` / `cancelled` | 任务状态 |
| `query` | `engagementId` | `string` | 否 | 1–128 字符 | 业务授权编号 |
| `query` | `sessionId` | `string` | 否 | 1–128 字符 | 会话编号 |
| `query` | `pendingApproval` | `boolean` | 否 | — | true 有待审，false 无待审 |
| `query` | `sort` | `string` | 否 | 默认 `"updated_desc"`，`updated_desc` / `created_desc` / `name_asc` | 最近更新、最新创建或名称升序 |
| `query` | `limit` | `integer` | 否 | 默认 `8`，1–100 | 任务每页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`TaskPage`](schemas.md#taskpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Task`](schemas.md#task)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |
| `counts` | [`TaskCounts`](schemas.md#taskcounts) | 是 | — | 不随查询条件、游标变化 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/tasks?status=all&sort=updated_desc&limit=8 HTTP/1.1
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
  "total": 1,
  "nextCursor": null,
  "counts": {
    "all": 1,
    "draft": 0,
    "active": 1,
    "paused": 0,
    "closing": 0,
    "completed": 0,
    "failed": 0,
    "cancelled": 0,
    "pendingApproval": 1
  }
}
```

</details>


<a id="tsk-02"></a>

## TSK-02　读取创建选项

`GET /api/tasks/create-options`　REST · JSON　`getCreateOptions`

呈现业务授权的范围和有效期、允许的任务类型、模型与预算。提交时带回读取的两个版本。

### 请求参数

无路径、查询、业务请求头或请求体参数。

### 成功响应

`200` · `application/json` · [`CreateOptions`](schemas.md#createoptions)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagements` | 数组〈[`EngagementOption`](schemas.md#engagementoption)〉 | 是 | — | 含不可选授权及原因 |
| `models` | 数组〈[`ModelOption`](schemas.md#modeloption)〉 | 是 | — | 可展示模型 |
| `defaults` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 有效默认配置及其版本 |
| `bounds` | [`BudgetBounds`](schemas.md#budgetbounds) | 是 | — | 允许范围 |
| `kinds` | 数组〈`string`〉 | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 当前支持的任务类型 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/tasks/create-options HTTP/1.1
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
  "engagements": [
    {
      "snapshot": {
        "engagementId": "AUTH-048",
        "name": "内部资料复核",
        "version": 3,
        "validFrom": "2026-12-01",
        "validTo": "2026-12-31",
        "scope": "已归档文档集合",
        "exclusions": [
          "未发布资料"
        ],
        "policy": "confirm_write"
      },
      "usable": true,
      "reason": null
    }
  ],
  "models": [
    {
      "providerId": "prov-local",
      "modelId": "local.a",
      "label": "Local A",
      "available": true,
      "reason": null
    }
  ],
  "defaults": {
    "defaultsVersion": 3,
    "modelSnapshots": [
      {
        "providerId": "prov-local",
        "modelId": "local.a",
        "providerName": "本地示例",
        "modelName": "Local A"
      }
    ],
    "source": "inherited",
    "models": {
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "parameters": {
      "pi": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "planner": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "worker": {
        "temperature": 0.3,
        "maxTokens": 4096
      }
    },
    "budget": {
      "workers": 3,
      "turns": 40,
      "calls": 100
    },
    "unavailableModelIds": []
  },
  "bounds": {
    "min": {
      "workers": 1,
      "turns": 3,
      "calls": 1
    },
    "max": {
      "workers": 8,
      "turns": 1000,
      "calls": 10000
    }
  },
  "kinds": [
    "general",
    "web",
    "reverse",
    "crypto",
    "pwn",
    "code_audit",
    "forensics",
    "misc"
  ]
}
```

</details>


<a id="tsk-03"></a>

## TSK-03　确认创建任务

`POST /api/tasks`　REST · JSON　`createTask`

原子写入草稿与引用，返回实际所属会话、授权、配置与附件。clientRequestId 是本操作的幂等键。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`NewTask`](schemas.md#newtask)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| body | `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| body | `sessionId` | `string` 或 `null` | 是 | 1–128 字符 | 已有会话编号，显式 null 表示同时新建会话 |
| body | `sourceMessageId` | `string` | 否 | 1–128 字符 | 由已有会话内的用户消息发起时传入 |
| body | `attachmentIds` | 数组〈`string`〉 | 是 | 不可重复，每项最多 128 字符 | 同会话附件，创建新会话时为 [] |
| body | `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| body | `objective` | `string` | 是 | 1–500 字符 | 目标，去除首尾空白后计长 |
| body | `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| body | `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| body | `engagementVersion` | `integer` | 是 | ≥ 1 | 确认时的有效授权版本 |
| body | `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |
| body | `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | — | 省略则采用默认配置 |

### 成功响应

`201` · `application/json` · [`TaskDetail`](schemas.md#taskdetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 1–500 字符 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 会话附件编号列表 |
| `sourceMessageId` | `string` 或 `null` | 是 | 1–128 字符 | 来源消息，独立创建为空 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `endedAt` | `date-time` 或 `null` | 是 | — | 结束时间，未结束为空 |
| `endReason` | `string` 或 `null` | 是 | 1–500 字符 | 提前结束或失败的原因 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 409 | `STALE_OPTIONS` | 重读创建选项与任务详情，展示差异并重新确认 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/tasks HTTP/1.1
Host: ui.example.test
Accept: application/json
Content-Type: application/json

{
  "clientRequestId": "create-049-a",
  "sessionId": "ses-01",
  "attachmentIds": [
    "file-02"
  ],
  "name": "文档站基线复核",
  "objective": "核对文档清单，整理已归档记录的差异。",
  "kind": "general",
  "engagementId": "AUTH-048",
  "engagementVersion": 3,
  "defaultsVersion": 3,
  "sourceMessageId": "msg-12"
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "clientRequestId": "create-049-a",
  "task": {
    "taskId": "TSK-2026-048",
    "sessionId": "ses-01",
    "engagementId": "AUTH-048",
    "engagementName": "内部资料复核",
    "pendingApprovalIds": [],
    "lastActivity": "已整理归档记录",
    "progressBasis": "已完成步骤占已规划步骤比例",
    "name": "文档站基线复核",
    "kind": "general",
    "status": "draft",
    "progress": 0,
    "phase": "待开始",
    "waitReason": null,
    "pendingApprovals": 0,
    "actions": [
      "start",
      "configure"
    ],
    "version": 1,
    "updatedAt": "2026-12-26T14:35:00+08:00"
  },
  "objective": "核对文档清单，整理已归档记录的差异。",
  "engagement": {
    "engagementId": "AUTH-048",
    "name": "内部资料复核",
    "version": 3,
    "validFrom": "2026-12-01",
    "validTo": "2026-12-31",
    "scope": "已归档文档集合",
    "exclusions": [
      "未发布资料"
    ],
    "policy": "confirm_write"
  },
  "config": {
    "defaultsVersion": 3,
    "modelSnapshots": [
      {
        "providerId": "prov-local",
        "modelId": "local.a",
        "providerName": "本地示例",
        "modelName": "Local A"
      }
    ],
    "source": "inherited",
    "models": {
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "parameters": {
      "pi": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "planner": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "worker": {
        "temperature": 0.3,
        "maxTokens": 4096
      }
    },
    "budget": {
      "workers": 3,
      "turns": 40,
      "calls": 100
    },
    "unavailableModelIds": []
  },
  "attachmentIds": [
    "file-02"
  ],
  "sourceMessageId": "msg-12",
  "createdAt": "2026-12-26T14:32:18+08:00",
  "endedAt": null,
  "endReason": null
}
```

</details>


<a id="tsk-04"></a>

## TSK-04　核对创建请求

`GET /api/task-requests/{clientRequestId}`　REST · JSON　`getTaskCreation`

超时后查询。处理中按提示继续核对，已创建跳转，仅确定未创建可重试。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |

### 成功响应

`200` · `application/json` · [`CreationStatus`](schemas.md#creationstatus)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `status` | `string` | 是 | `processing` / `created` / `not_created` | 处理中、已创建或确定未创建 |
| `result` | [`TaskDetail`](schemas.md#taskdetail) 或 `null` | 是 | — | 仅 created 返回首次成功快照 |
| `retryAfterMs` | `integer` 或 `null` | 是 | ≥ 500 | 处理中再次查询前的等待毫秒数 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/task-requests/create-049-a HTTP/1.1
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
  "clientRequestId": "create-049-a",
  "status": "created",
  "result": {
    "clientRequestId": "create-049-a",
    "task": {
      "taskId": "TSK-2026-048",
      "sessionId": "ses-01",
      "engagementId": "AUTH-048",
      "engagementName": "内部资料复核",
      "pendingApprovalIds": [],
      "lastActivity": "已整理归档记录",
      "progressBasis": "已完成步骤占已规划步骤比例",
      "name": "文档站基线复核",
      "kind": "general",
      "status": "draft",
      "progress": 0,
      "phase": "待开始",
      "waitReason": null,
      "pendingApprovals": 0,
      "actions": [
        "start",
        "configure"
      ],
      "version": 1,
      "updatedAt": "2026-12-26T14:35:00+08:00"
    },
    "objective": "核对文档清单，整理已归档记录的差异。",
    "engagement": {
      "engagementId": "AUTH-048",
      "name": "内部资料复核",
      "version": 3,
      "validFrom": "2026-12-01",
      "validTo": "2026-12-31",
      "scope": "已归档文档集合",
      "exclusions": [
        "未发布资料"
      ],
      "policy": "confirm_write"
    },
    "config": {
      "defaultsVersion": 3,
      "modelSnapshots": [
        {
          "providerId": "prov-local",
          "modelId": "local.a",
          "providerName": "本地示例",
          "modelName": "Local A"
        }
      ],
      "source": "inherited",
      "models": {
        "pi": "local.a",
        "planner": "local.a",
        "worker": "local.a"
      },
      "parameters": {
        "pi": {
          "temperature": 0.3,
          "maxTokens": 4096
        },
        "planner": {
          "temperature": 0.3,
          "maxTokens": 4096
        },
        "worker": {
          "temperature": 0.3,
          "maxTokens": 4096
        }
      },
      "budget": {
        "workers": 3,
        "turns": 40,
        "calls": 100
      },
      "unavailableModelIds": []
    },
    "attachmentIds": [
      "file-02"
    ],
    "sourceMessageId": "msg-12",
    "createdAt": "2026-12-26T14:32:18+08:00",
    "endedAt": null,
    "endReason": null
  },
  "retryAfterMs": null
}
```

</details>


<a id="tsk-05"></a>

## TSK-05　打开任务

`GET /api/tasks/{taskId}`　REST · JSON　`getTask`

按稳定编号恢复详情、对话归属、授权快照、配置与可执行操作。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |

### 成功响应

`200` · `application/json` · [`TaskDetail`](schemas.md#taskdetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 1–500 字符 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 会话附件编号列表 |
| `sourceMessageId` | `string` 或 `null` | 是 | 1–128 字符 | 来源消息，独立创建为空 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `endedAt` | `date-time` 或 `null` | 是 | — | 结束时间，未结束为空 |
| `endReason` | `string` 或 `null` | 是 | 1–500 字符 | 提前结束或失败的原因 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/tasks/TSK-2026-048 HTTP/1.1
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
  "clientRequestId": "create-049-a",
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
  "objective": "核对文档清单，整理已归档记录的差异。",
  "engagement": {
    "engagementId": "AUTH-048",
    "name": "内部资料复核",
    "version": 3,
    "validFrom": "2026-12-01",
    "validTo": "2026-12-31",
    "scope": "已归档文档集合",
    "exclusions": [
      "未发布资料"
    ],
    "policy": "confirm_write"
  },
  "config": {
    "defaultsVersion": 3,
    "modelSnapshots": [
      {
        "providerId": "prov-local",
        "modelId": "local.a",
        "providerName": "本地示例",
        "modelName": "Local A"
      }
    ],
    "source": "inherited",
    "models": {
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "parameters": {
      "pi": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "planner": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "worker": {
        "temperature": 0.3,
        "maxTokens": 4096
      }
    },
    "budget": {
      "workers": 3,
      "turns": 40,
      "calls": 100
    },
    "unavailableModelIds": []
  },
  "attachmentIds": [
    "file-02"
  ],
  "sourceMessageId": "msg-12",
  "createdAt": "2026-12-26T14:32:18+08:00",
  "endedAt": null,
  "endReason": null
}
```

</details>


<a id="tsk-06"></a>

## TSK-06　开始任务

`POST /api/tasks/{taskId}/start`　REST · JSON　`startTask`

仅草稿可开始。重新核对授权期限、版本、模型和预算。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |

### 成功响应

`200` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `engagementName` | `string` | 是 | 非空 | 关联授权名称 |
| `pendingApprovalIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 非空 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 非空 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| `status` | `string` | 是 | `draft` / `active` / `paused` / `closing` / `completed` / `failed` / `cancelled` | 生命周期状态 |
| `progress` | `integer` | 是 | 0–100 | 完成百分比 |
| `phase` | `string` | 是 | 非空 | 当前阶段 |
| `waitReason` | `string` 或 `null` | 是 | 1–500 字符 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待处理审批数 |
| `actions` | 数组〈`string`〉 | 是 | `start` / `pause` / `resume` / `end` / `configure` | 当前状态允许的任务操作 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 最近变更时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 409 | `STALE_OPTIONS` | 重读创建选项与任务详情，展示差异并重新确认 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/tasks/TSK-2026-048/start HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "taskId": "TSK-2026-048",
  "sessionId": "ses-01",
  "engagementId": "AUTH-048",
  "engagementName": "内部资料复核",
  "pendingApprovalIds": [],
  "lastActivity": "已整理归档记录",
  "progressBasis": "已完成步骤占已规划步骤比例",
  "name": "文档站基线复核",
  "kind": "general",
  "status": "active",
  "progress": 0,
  "phase": "已开始",
  "waitReason": null,
  "pendingApprovals": 0,
  "actions": [
    "pause",
    "end"
  ],
  "version": 4,
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="tsk-07"></a>

## TSK-07　暂停任务

`POST /api/tasks/{taskId}/pause`　REST · JSON　`pauseTask`

仅运行中可暂停。保留节点、预算和对话。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |

### 成功响应

`200` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `engagementName` | `string` | 是 | 非空 | 关联授权名称 |
| `pendingApprovalIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 非空 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 非空 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| `status` | `string` | 是 | `draft` / `active` / `paused` / `closing` / `completed` / `failed` / `cancelled` | 生命周期状态 |
| `progress` | `integer` | 是 | 0–100 | 完成百分比 |
| `phase` | `string` | 是 | 非空 | 当前阶段 |
| `waitReason` | `string` 或 `null` | 是 | 1–500 字符 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待处理审批数 |
| `actions` | 数组〈`string`〉 | 是 | `start` / `pause` / `resume` / `end` / `configure` | 当前状态允许的任务操作 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 最近变更时间 |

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
POST /api/tasks/TSK-2026-048/pause HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "status": "paused",
  "progress": 42,
  "phase": "已暂停",
  "waitReason": null,
  "pendingApprovals": 1,
  "actions": [
    "resume",
    "end",
    "configure"
  ],
  "version": 4,
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="tsk-08"></a>

## TSK-08　继续任务

`POST /api/tasks/{taskId}/resume`　REST · JSON　`resumeTask`

从暂停点继续，先核对当前约束与待审情况。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |

### 成功响应

`200` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `engagementName` | `string` | 是 | 非空 | 关联授权名称 |
| `pendingApprovalIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 非空 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 非空 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| `status` | `string` | 是 | `draft` / `active` / `paused` / `closing` / `completed` / `failed` / `cancelled` | 生命周期状态 |
| `progress` | `integer` | 是 | 0–100 | 完成百分比 |
| `phase` | `string` | 是 | 非空 | 当前阶段 |
| `waitReason` | `string` 或 `null` | 是 | 1–500 字符 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待处理审批数 |
| `actions` | 数组〈`string`〉 | 是 | `start` / `pause` / `resume` / `end` / `configure` | 当前状态允许的任务操作 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 最近变更时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 409 | `STALE_OPTIONS` | 重读创建选项与任务详情，展示差异并重新确认 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/tasks/TSK-2026-048/resume HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "version": 4,
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="tsk-09"></a>

## TSK-09　提前结束

`POST /api/tasks/{taskId}/end`　REST · JSON　`endTask`

运行中或暂停时确认结束，进入收尾后转 cancelled，保留已有进度。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`EndTask`](schemas.md#endtask)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `reason` | `string` | 否 | 1–500 字符 | 操作员补充说明，省略时记录主动结束 |

### 成功响应

`202` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `sessionId` | `string` | 是 | 1–128 字符 | 会话编号 |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `engagementName` | `string` | 是 | 非空 | 关联授权名称 |
| `pendingApprovalIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 非空 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 非空 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 1–60 字符 | 任务名称 |
| `kind` | `string` | 是 | `general` / `web` / `reverse` / `crypto` / `pwn` / `code_audit` / `forensics` / `misc` | 任务类型 |
| `status` | `string` | 是 | `draft` / `active` / `paused` / `closing` / `completed` / `failed` / `cancelled` | 生命周期状态 |
| `progress` | `integer` | 是 | 0–100 | 完成百分比 |
| `phase` | `string` | 是 | 非空 | 当前阶段 |
| `waitReason` | `string` 或 `null` | 是 | 1–500 字符 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待处理审批数 |
| `actions` | 数组〈`string`〉 | 是 | `start` / `pause` / `resume` / `end` / `configure` | 当前状态允许的任务操作 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `date-time` | 是 | — | 最近变更时间 |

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
POST /api/tasks/TSK-2026-048/end HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "reason": "本次资料已整理完成"
}
```

```http
HTTP/1.1 202 Accepted
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "status": "closing",
  "progress": 42,
  "phase": "收尾中",
  "waitReason": null,
  "pendingApprovals": 1,
  "actions": [],
  "version": 4,
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="tsk-10"></a>

## TSK-10　调整或恢复任务配置

`PUT /api/tasks/{taskId}/config`　REST · JSON　`updateTaskConfig`

按任务 actions 中的 configure 开放。只影响本任务后续轮次，保留已用预算。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`TaskConfigChange`](schemas.md#taskconfigchange)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `mode` | `string` | 是 | `custom` / `inherit` | custom 覆盖，inherit 重新采用当前默认值 |
| body | `defaultsVersion` | `integer` | 是 | ≥ 1 | 确认时的默认配置版本 |
| body | `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | — | custom 必传，inherit 禁传 |

### 成功响应

`200` · `application/json` · [`TaskDetail`](schemas.md#taskdetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 1–128 字符 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 1–500 字符 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 会话附件编号列表 |
| `sourceMessageId` | `string` 或 `null` | 是 | 1–128 字符 | 来源消息，独立创建为空 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `endedAt` | `date-time` 或 `null` | 是 | — | 结束时间，未结束为空 |
| `endReason` | `string` 或 `null` | 是 | 1–500 字符 | 提前结束或失败的原因 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STALE_OPTIONS` | 重读创建选项与任务详情，展示差异并重新确认 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/tasks/TSK-2026-048/config HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "mode": "custom",
  "defaultsVersion": 3,
  "overrides": {
    "budget": {
      "workers": 4
    }
  }
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "clientRequestId": "create-049-a",
  "task": {
    "taskId": "TSK-2026-048",
    "sessionId": "ses-01",
    "engagementId": "AUTH-048",
    "engagementName": "内部资料复核",
    "pendingApprovalIds": [],
    "lastActivity": "已整理归档记录",
    "progressBasis": "已完成步骤占已规划步骤比例",
    "name": "文档站基线复核",
    "kind": "general",
    "status": "draft",
    "progress": 0,
    "phase": "待开始",
    "waitReason": null,
    "pendingApprovals": 0,
    "actions": [
      "start",
      "configure"
    ],
    "version": 4,
    "updatedAt": "2026-12-26T14:35:00+08:00"
  },
  "objective": "核对文档清单，整理已归档记录的差异。",
  "engagement": {
    "engagementId": "AUTH-048",
    "name": "内部资料复核",
    "version": 3,
    "validFrom": "2026-12-01",
    "validTo": "2026-12-31",
    "scope": "已归档文档集合",
    "exclusions": [
      "未发布资料"
    ],
    "policy": "confirm_write"
  },
  "config": {
    "defaultsVersion": 3,
    "modelSnapshots": [
      {
        "providerId": "prov-local",
        "modelId": "local.a",
        "providerName": "本地示例",
        "modelName": "Local A"
      }
    ],
    "source": "custom",
    "models": {
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "parameters": {
      "pi": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "planner": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
      "worker": {
        "temperature": 0.3,
        "maxTokens": 4096
      }
    },
    "budget": {
      "workers": 4,
      "turns": 40,
      "calls": 100
    },
    "unavailableModelIds": []
  },
  "attachmentIds": [
    "file-02"
  ],
  "sourceMessageId": "msg-12",
  "createdAt": "2026-12-26T14:32:18+08:00",
  "endedAt": null,
  "endReason": null
}
```

</details>

