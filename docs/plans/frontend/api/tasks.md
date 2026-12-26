# 任务与创建

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

后端独立执行任务。`actions` 仅允许 `start / pause / resume / end`，首版不返回 `configure`。模型分配和生成参数只读，`overrides` 中只有 `budget` 可写。任务的 `sessionPolicy` 与当前所属会话保持一致。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [TSK-01](tasks.md#tsk-01) | 任务分页与概览 | `GET /api/tasks` | REST | `200` [`TaskPage`](schemas.md#taskpage) |
| [TSK-02](tasks.md#tsk-02) | 读取创建选项 | `GET /api/tasks/create-options` | REST | `200` [`CreateOptions`](schemas.md#createoptions) |
| [TSK-03](tasks.md#tsk-03) | 确认创建任务 | `POST /api/tasks` | REST | `201` [`TaskDetail`](schemas.md#taskdetail) |
| [TSK-04](tasks.md#tsk-04) | 核对创建请求 | `GET /api/task-requests/{clientRequestId}` | REST | `200` [`CreationStatus`](schemas.md#creationstatus) |
| [TSK-05](tasks.md#tsk-05) | 打开任务 | `GET /api/tasks/{taskId}` | REST | `200` [`TaskDetail`](schemas.md#taskdetail) |
| [TSK-06](tasks.md#tsk-06) | 开始任务 | `POST /api/tasks/{taskId}/start` | REST | `200` [`Task`](schemas.md#task) |
| [TSK-07](tasks.md#tsk-07) | 暂停任务 | `POST /api/tasks/{taskId}/pause` | REST | `200` [`Task`](schemas.md#task) |
| [TSK-08](tasks.md#tsk-08) | 继续任务 | `POST /api/tasks/{taskId}/resume` | REST | `200` [`Task`](schemas.md#task) |
| [TSK-09](tasks.md#tsk-09) | 提前结束 | `POST /api/tasks/{taskId}/end` | REST · 异步受理 | `202` [`Task`](schemas.md#task) |

<a id="tsk-01"></a>

## TSK-01　任务分页与概览

`GET /api/tasks`　REST　`listTasks`

筛选、排序任务并取得工作空间总数，供列表与状态卡使用。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-01)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| query | `query` | `string` | 否 | 按编号、名称或摘要模糊匹配，省略时不限制 · 字符 ≥ 1，字符 ≤ 120 |
| query | `status` | `string` | 否 | 任务状态 · 默认 "all"，枚举 all / draft / active / paused / closing / completed / failed / cancelled |
| query | `engagementId` | `string` | 否 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `sessionId` | `string` | 否 | 会话编号 · 字符 ≥ 1，字符 ≤ 128 |
| query | `pendingApproval` | `boolean` | 否 | true 有待审，false 无待审 |
| query | `sort` | `string` | 否 | 最近更新、最新创建或名称升序 · 默认 "updated_desc"，枚举 updated_desc / created_desc / name_asc |
| query | `limit` | `integer` | 否 | 任务每页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

### 成功响应

`200` · `application/json` · [`TaskPage`](schemas.md#taskpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Task[]`](schemas.md#task) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |
| `counts` | [`TaskCounts`](schemas.md#taskcounts) | 是 | — | 不随查询条件、游标变化 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "updatedAt": "2026-12-26T06:35:00Z"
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

`GET /api/tasks/create-options`　REST　`getCreateOptions`

读取授权选项、只读模型及参数、初始预算与边界。创建时再核对所选会话的每任务上限。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-02)　无请求体。

无额外参数。

### 成功响应

`200` · `application/json` · [`CreateOptions`](schemas.md#createoptions)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagements` | [`EngagementOption[]`](schemas.md#engagementoption) | 是 | — | 含不可选授权及原因 |
| `models` | [`ModelOption[]`](schemas.md#modeloption) | 是 | — | 可展示模型 |
| `defaults` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 有效默认配置及其版本 |
| `bounds` | [`BudgetBounds`](schemas.md#budgetbounds) | 是 | — | 允许范围 |
| `kinds` | `string[]` | 是 | 每项 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 当前支持的任务类型 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "turns": 15,
      "calls": 70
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
      "turns": 45,
      "calls": 240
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

`POST /api/tasks`　REST　`createTask`

按 clientRequestId 原子创建草稿和附件引用。只允许 overrides.budget，模型及参数继承服务端默认值。sessionId=null 时按 Web 默认策略创建会话。 以正文 clientRequestId 去重。sessionId=null 时 attachmentIds 必为 []，禁止 sourceMessageId。结果不明先查 TSK-04。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-03)　`application/json`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| body | `clientRequestId` | `string` | 是 | 创建请求编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `sessionId` | `string / null` | 是 | 已有会话编号，显式 null 表示同时新建会话 · 字符 ≥ 1，字符 ≤ 128 |
| body | `sourceMessageId` | `string` | 否 | 由已有会话内的用户消息发起时传入 · 字符 ≥ 1，字符 ≤ 128 |
| body | `attachmentIds` | `string[]` | 是 | 同一会话可跨任务复用的附件编号。新建会话时为空数组 · 元素唯一，每项 字符 ≥ 1，字符 ≤ 128 |
| body | `name` | `string` | 是 | 任务名称 · 字符 ≥ 1，字符 ≤ 60 |
| body | `objective` | `string` | 是 | 目标，去除首尾空白后计长 · 字符 ≥ 1，字符 ≤ 500 |
| body | `kind` | `string` | 是 | 任务类型 · 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc |
| body | `engagementId` | `string` | 是 | 业务授权编号 · 字符 ≥ 1，字符 ≤ 128 |
| body | `engagementVersion` | `integer` | 是 | 确认时的有效授权版本 · ≥ 1 |
| body | `defaultsVersion` | `integer` | 是 | 确认时的默认配置版本 · ≥ 1 |
| body | `overrides` | [`ConfigOverrides`](schemas.md#configoverrides) | 否 | 仅允许 budget。省略时继承全部默认值。额外的 models 或 parameters 返回 422 VALIDATION_FAILED |
| body | `overrides.budget` | [`BudgetOverrides`](schemas.md#budgetoverrides) | 是 | 至少填写一项任务初始预算 · 至少 1 个字段 |
| body | `overrides.budget.workers` | `integer` | 否 | 任务并行 Worker 上限 · ≥ 1，≤ 8 |
| body | `overrides.budget.turns` | `integer` | 否 | 任务执行轮次额度 · ≥ 3，≤ 1000 |
| body | `overrides.budget.calls` | `integer` | 否 | 工具调用额度，对应 toolCalls · ≥ 1，≤ 10000 |

`overrides.budget` 可部分覆盖，例如 `{"budget":{"workers":2}}`。传入 `overrides.models`、`overrides.parameters`、`localPaths` 或空覆盖对象，返回 `422 VALIDATION_FAILED`。同一会话的附件可重复用于不同任务。

### 成功响应

`201` · `application/json` · [`TaskDetail`](schemas.md#taskdetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 会话附件编号列表 |
| `sourceMessageId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 来源消息，独立创建为空 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `endedAt` | `string (date-time) / null` | 是 | 正则 "Z$" | 结束时间，未结束为空 |
| `endReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 提前结束或失败的原因 |
| `sessionPolicy` | [`SessionPolicy`](schemas.md#sessionpolicy) | 是 | — | 所属会话当前的策略视图，服务端填充 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS` |
| 422 | `VALIDATION_FAILED / REFERENCE_INVALID` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "start"
    ],
    "version": 1,
    "updatedAt": "2026-12-26T06:35:00Z"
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
      "turns": 15,
      "calls": 70
    },
    "unavailableModelIds": []
  },
  "attachmentIds": [
    "file-02"
  ],
  "sourceMessageId": "msg-12",
  "createdAt": "2026-12-26T06:32:18Z",
  "endedAt": null,
  "endReason": null,
  "sessionPolicy": {
    "approvalMode": "human",
    "loopMode": "single",
    "maxLoopIterations": 8,
    "budgetEnvelope": {
      "maxTotalTurns": 45,
      "maxTotalToolCalls": 240,
      "maxTopups": 2
    }
  }
}
```

</details>

<a id="tsk-04"></a>

## TSK-04　核对创建请求

`GET /api/task-requests/{clientRequestId}`　REST　`getTaskCreation`

创建请求记录至少保留 7 天，已创建结果随任务保留。超时先核对，只有 not_created 允许原内容原键重试。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-04)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `clientRequestId` | `string` | 是 | 创建请求编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`CreationStatus`](schemas.md#creationstatus)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 创建请求编号 |
| `status` | `string` | 是 | 枚举 processing / created / not_created | 处理中、已创建或确定未创建 |
| `result` | `TaskDetail / null` | 是 | — | 仅 created 返回首次成功快照 |
| `retryAfterMs` | `integer / null` | 是 | ≥ 500 | 处理中再次查询前的等待毫秒数 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
        "start"
      ],
      "version": 1,
      "updatedAt": "2026-12-26T06:35:00Z"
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
        "turns": 15,
        "calls": 70
      },
      "unavailableModelIds": []
    },
    "attachmentIds": [
      "file-02"
    ],
    "sourceMessageId": "msg-12",
    "createdAt": "2026-12-26T06:32:18Z",
    "endedAt": null,
    "endReason": null,
    "sessionPolicy": {
      "approvalMode": "human",
      "loopMode": "single",
      "maxLoopIterations": 8,
      "budgetEnvelope": {
        "maxTotalTurns": 45,
        "maxTotalToolCalls": 240,
        "maxTopups": 2
      }
    }
  },
  "retryAfterMs": null
}
```

</details>

<a id="tsk-05"></a>

## TSK-05　打开任务

`GET /api/tasks/{taskId}`　REST　`getTask`

返回任务、关联会话的当前策略视图和创建时生效的配置。操作按钮以 task.actions 为准。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-05)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |

### 成功响应

`200` · `application/json` · [`TaskDetail`](schemas.md#taskdetail)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `clientRequestId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 创建请求编号 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务及所属会话 |
| `objective` | `string` | 是 | 字符 ≥ 1，字符 ≤ 500 | 目标，去除首尾空白后计长 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 创建时冻结的业务授权 |
| `config` | [`ResolvedConfig`](schemas.md#resolvedconfig) | 是 | — | 当前任务实际配置 |
| `attachmentIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 会话附件编号列表 |
| `sourceMessageId` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 128 | 来源消息，独立创建为空 |
| `createdAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |
| `endedAt` | `string (date-time) / null` | 是 | 正则 "Z$" | 结束时间，未结束为空 |
| `endReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 提前结束或失败的原因 |
| `sessionPolicy` | [`SessionPolicy`](schemas.md#sessionpolicy) | 是 | — | 所属会话当前的策略视图，服务端填充 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
    "updatedAt": "2026-12-26T06:35:00Z"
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
      "turns": 15,
      "calls": 70
    },
    "unavailableModelIds": []
  },
  "attachmentIds": [
    "file-02"
  ],
  "sourceMessageId": "msg-12",
  "createdAt": "2026-12-26T06:32:18Z",
  "endedAt": null,
  "endReason": null,
  "sessionPolicy": {
    "approvalMode": "human",
    "loopMode": "single",
    "maxLoopIterations": 8,
    "budgetEnvelope": {
      "maxTotalTurns": 45,
      "maxTotalToolCalls": 240,
      "maxTopups": 2
    }
  }
}
```

</details>

<a id="tsk-06"></a>

## TSK-06　开始任务

`POST /api/tasks/{taskId}/start`　REST　`startTask`

仅草稿可开始。后端复核并唯一调度，返回 active 快照。浏览器或 SSE 断开不停止后台任务。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-06)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |

### 成功响应

`200` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `engagementName` | `string` | 是 | 字符 ≥ 1 | 关联授权名称 |
| `pendingApprovalIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 字符 ≥ 1 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 字符 ≥ 1 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 任务名称 |
| `kind` | `string` | 是 | 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 任务类型 |
| `status` | `string` | 是 | 枚举 draft / active / paused / closing / completed / failed / cancelled | 生命周期状态 |
| `progress` | `integer` | 是 | ≥ 0，≤ 100 | 完成百分比 |
| `phase` | `string` | 是 | 字符 ≥ 1 | 当前阶段 |
| `waitReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待审数，独立于任务主状态 |
| `actions` | `string[]` | 是 | 每项 枚举 start / pause / resume / end | 当前允许的操作，首版仅 start、pause、resume、end，终态为空数组 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 最近变更时间 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS` |
| 412 | `VERSION_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
  "updatedAt": "2026-12-26T06:35:00Z"
}
```

</details>

<a id="tsk-07"></a>

## TSK-07　暂停任务

`POST /api/tasks/{taskId}/pause`　REST　`pauseTask`

停止调度新工作，已执行工作在安全边界收尾。保留节点、预算和对话，审批通过也不自动恢复暂停的任务。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-07)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |

### 成功响应

`200` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `engagementName` | `string` | 是 | 字符 ≥ 1 | 关联授权名称 |
| `pendingApprovalIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 字符 ≥ 1 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 字符 ≥ 1 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 任务名称 |
| `kind` | `string` | 是 | 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 任务类型 |
| `status` | `string` | 是 | 枚举 draft / active / paused / closing / completed / failed / cancelled | 生命周期状态 |
| `progress` | `integer` | 是 | ≥ 0，≤ 100 | 完成百分比 |
| `phase` | `string` | 是 | 字符 ≥ 1 | 当前阶段 |
| `waitReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待审数，独立于任务主状态 |
| `actions` | `string[]` | 是 | 每项 枚举 start / pause / resume / end | 当前允许的操作，首版仅 start、pause、resume、end，终态为空数组 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 最近变更时间 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED` |
| 412 | `VERSION_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
    "end"
  ],
  "version": 4,
  "updatedAt": "2026-12-26T06:35:00Z"
}
```

</details>

<a id="tsk-08"></a>

## TSK-08　继续任务

`POST /api/tasks/{taskId}/resume`　REST　`resumeTask`

后端核对状态、预算及待审约束，从保留的执行状态继续，避免重复调度。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-08)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |

### 成功响应

`200` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `engagementName` | `string` | 是 | 字符 ≥ 1 | 关联授权名称 |
| `pendingApprovalIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 字符 ≥ 1 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 字符 ≥ 1 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 任务名称 |
| `kind` | `string` | 是 | 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 任务类型 |
| `status` | `string` | 是 | 枚举 draft / active / paused / closing / completed / failed / cancelled | 生命周期状态 |
| `progress` | `integer` | 是 | ≥ 0，≤ 100 | 完成百分比 |
| `phase` | `string` | 是 | 字符 ≥ 1 | 当前阶段 |
| `waitReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待审数，独立于任务主状态 |
| `actions` | `string[]` | 是 | 每项 枚举 start / pause / resume / end | 当前允许的操作，首版仅 start、pause、resume、end，终态为空数组 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 最近变更时间 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED / STALE_OPTIONS` |
| 412 | `VERSION_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
  "progress": 42,
  "phase": "整理记录",
  "waitReason": null,
  "pendingApprovals": 0,
  "actions": [
    "pause",
    "end"
  ],
  "version": 4,
  "updatedAt": "2026-12-26T06:35:00Z"
}
```

</details>

<a id="tsk-09"></a>

## TSK-09　提前结束

`POST /api/tasks/{taskId}/end`　REST · 异步受理　`endTask`

受理提前结束，返回 202 和 closing 快照。后端完成收尾后转 cancelled，按 task.updated 或 TSK-05 核对。 即使省略 reason 也要发送 {}。通过 task.updated 或 TSK-05 确认终态。

### 请求参数

[含嵌套字段的参数表](parameters.md#tsk-09)　`application/json`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| path | `taskId` | `string` | 是 | 任务编号 · 字符 ≥ 1，字符 ≤ 128 |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| header | `If-Match` | `string` | 是 | 已读取的资源版本，十进制整数加双引号 · 字符 ≥ 1，正则 "^\"[1-9][0-9]*\"$" |
| body | `reason` | `string` | 否 | 操作员补充说明，省略时记录主动结束 · 字符 ≥ 1，字符 ≤ 500 |

### 成功响应

`202` · `application/json` · [`Task`](schemas.md#task)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `taskId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 任务编号 |
| `sessionId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 会话编号 |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `engagementName` | `string` | 是 | 字符 ≥ 1 | 关联授权名称 |
| `pendingApprovalIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 审批请求编号列表 |
| `lastActivity` | `string` | 是 | 字符 ≥ 1 | 最近活动摘要 |
| `progressBasis` | `string` | 是 | 字符 ≥ 1 | 本任务的进度计算口径 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 60 | 任务名称 |
| `kind` | `string` | 是 | 枚举 general / web / reverse / crypto / pwn / code_audit / forensics / misc | 任务类型 |
| `status` | `string` | 是 | 枚举 draft / active / paused / closing / completed / failed / cancelled | 生命周期状态 |
| `progress` | `integer` | 是 | ≥ 0，≤ 100 | 完成百分比 |
| `phase` | `string` | 是 | 字符 ≥ 1 | 当前阶段 |
| `waitReason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 无等待时为空 |
| `pendingApprovals` | `integer` | 是 | ≥ 0 | 待审数，独立于任务主状态 |
| `actions` | `string[]` | 是 | 每项 枚举 start / pause / resume / end | 当前允许的操作，首版仅 start、pause、resume、end，终态为空数组 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 最近变更时间 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 404 | `NOT_FOUND` |
| 409 | `IDEMPOTENCY_CONFLICT / STATE_CHANGED` |
| 412 | `VERSION_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
  "updatedAt": "2026-12-26T06:35:00Z"
}
```

</details>
