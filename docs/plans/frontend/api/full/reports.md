# 报告中心

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　报告中心与任务报告入口

一个任务对应一个稳定报告编号。首次生成和更新都创建异步作业，成功后追加版本。以 reportId 和 version 读取同一份冻结数据，失败时可以继续使用前一版。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [RPT-01](reports.md#rpt-01) | 列出任务报告 | `GET /api/reports` | REST · JSON | 包含尚未生成的任务入口、更新标记和最近成功版本。 |
| [RPT-02](reports.md#rpt-02) | 生成或更新快照 | `POST /api/tasks/{taskId}/reports` | REST · JSON | 提交一次生成作业，返回作业编号。已有同任务作业运行时先核对。 |
| [RPT-03](reports.md#rpt-03) | 核对作业状态 | `GET /api/report-jobs/{jobId}` | REST · JSON | 按作业编号核对状态，供刷新或事件缺失后恢复。进度由 report.updated 推送，成功后按返回版本取预览。 |
| [RPT-04](reports.md#rpt-04) | 预览指定版本 | `GET /api/reports/{reportId}/versions/{version}` | REST · JSON | 读取固定章节、审批、证据和各状态发现。 |
| [RPT-05](reports.md#rpt-05) | 按预览版本下载 | `GET /api/reports/{reportId}/versions/{version}/file` | 文件下载 | 按 format 返回 JSON 快照或 Markdown 文件，内容来自同一版。 |

<a id="rpt-01"></a>

## RPT-01　列出任务报告

`GET /api/reports`　REST · JSON　`listReports`

包含尚未生成的任务入口、更新标记和最近成功版本。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `stale` | `boolean` | 否 | — | 是否需要更新 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`ReportHeadPage`](schemas.md#reportheadpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`ReportHead`](schemas.md#reporthead)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/reports?limit=20 HTTP/1.1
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
      "taskName": "文档站基线复核",
      "reportId": "rpt-48",
      "latestVersion": 2,
      "stale": true,
      "asOf": "2026-12-26T14:32:18+08:00",
      "jobId": null,
      "canGenerate": true,
      "reason": null
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="rpt-02"></a>

## RPT-02　生成或更新快照

`POST /api/tasks/{taskId}/reports`　REST · JSON　`generateReport`

提交一次生成作业，返回作业编号。已有同任务作业运行时先核对。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |

### 成功响应

`202` · `application/json` · [`ReportJob`](schemas.md#reportjob)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `jobId` | `string` | 是 | 1–128 字符 | 生成作业编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `status` | `string` | 是 | `queued` / `running` / `succeeded` / `failed` | 排队、生成中、已完成或失败 |
| `version` | `integer` 或 `null` | 是 | ≥ 1 | 本次成功的版本，其他状态为空 |
| `previousVersion` | `integer` 或 `null` | 是 | ≥ 1 | 提交前最近成功的版本 |
| `retryable` | `boolean` | 是 | — | 失败后能否新建作业 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 失败原因 |
| `updatedAt` | `date-time` | 是 | — | 状态更新时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/tasks/TSK-2026-048/reports HTTP/1.1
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
  "jobId": "gen-17",
  "taskId": "TSK-2026-048",
  "reportId": "rpt-48",
  "status": "queued",
  "version": null,
  "previousVersion": 2,
  "retryable": false,
  "reason": null,
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="rpt-03"></a>

## RPT-03　核对作业状态

`GET /api/report-jobs/{jobId}`　REST · JSON　`getReportJob`

按作业编号核对状态，供刷新或事件缺失后恢复。进度由 report.updated 推送，成功后按返回版本取预览。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `jobId` | `string` | 是 | 1–128 字符 | 生成作业编号 |

### 成功响应

`200` · `application/json` · [`ReportJob`](schemas.md#reportjob)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `jobId` | `string` | 是 | 1–128 字符 | 生成作业编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `status` | `string` | 是 | `queued` / `running` / `succeeded` / `failed` | 排队、生成中、已完成或失败 |
| `version` | `integer` 或 `null` | 是 | ≥ 1 | 本次成功的版本，其他状态为空 |
| `previousVersion` | `integer` 或 `null` | 是 | ≥ 1 | 提交前最近成功的版本 |
| `retryable` | `boolean` | 是 | — | 失败后能否新建作业 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 失败原因 |
| `updatedAt` | `date-time` | 是 | — | 状态更新时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/report-jobs/gen-17 HTTP/1.1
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
  "jobId": "gen-17",
  "taskId": "TSK-2026-048",
  "reportId": "rpt-48",
  "status": "succeeded",
  "version": 3,
  "previousVersion": 2,
  "retryable": false,
  "reason": null,
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="rpt-04"></a>

## RPT-04　预览指定版本

`GET /api/reports/{reportId}/versions/{version}`　REST · JSON　`getReport`

读取固定章节、审批、证据和各状态发现。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `path` | `version` | `integer` | 是 | ≥ 1 | 报告快照版本 |

### 成功响应

`200` · `application/json` · [`ReportSnapshot`](schemas.md#reportsnapshot)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `version` | `integer` | 是 | ≥ 1 | 只增的版本编号 |
| `asOf` | `date-time` | 是 | — | 输入数据截止时间 |
| `generatedAt` | `date-time` | 是 | — | 完成时间 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务状态快照 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 当时的业务授权 |
| `sections` | 数组〈[`Section`](schemas.md#section)〉 | 是 | — | 按展示顺序排列 |
| `approvals` | 数组〈[`Approval`](schemas.md#approval)〉 | 是 | — | 审批记录快照 |
| `findings` | 数组〈[`Finding`](schemas.md#finding)〉 | 是 | — | 按状态分别展示候选与已复核结论 |
| `evidence` | 数组〈[`Evidence`](schemas.md#evidence)〉 | 是 | — | 证据元数据与版本 |
| `formats` | 数组〈`string`〉 | 是 | `json` / `md` | 可下载格式 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/reports/rpt-48/versions/2 HTTP/1.1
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
  "reportId": "rpt-48",
  "taskId": "TSK-2026-048",
  "version": 2,
  "asOf": "2026-12-26T14:35:00+08:00",
  "generatedAt": "2026-12-26T14:36:00+08:00",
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
  "sections": [
    {
      "title": "归档概览",
      "body": "本次共整理 1 项证据。",
      "links": [
        {
          "type": "task",
          "id": "TSK-2026-048",
          "label": "文档站基线复核"
        }
      ]
    }
  ],
  "approvals": [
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
  "findings": [
    {
      "findingId": "F-001",
      "taskId": "TSK-2026-048",
      "title": "归档说明缺项",
      "severity": "medium",
      "status": "candidate",
      "summary": "记录说明",
      "advice": "补齐复核记录。",
      "evidenceIds": [
        "EV-034"
      ],
      "createdAt": "2026-12-26T14:32:18+08:00",
      "version": 3,
      "history": [],
      "staleReportIds": []
    }
  ],
  "evidence": [
    {
      "evidenceId": "EV-034",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "title": "脱敏审计日志",
      "type": "log",
      "source": "Worker 03",
      "file": {
        "name": "review.md",
        "mediaType": "text/markdown",
        "bytes": 1536,
        "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      "summary": "记录说明",
      "collectedAt": "2026-12-26T14:32:18+08:00",
      "findingIds": [
        "F-001"
      ],
      "starred": false,
      "state": "ready",
      "downloadable": true,
      "version": 3
    }
  ],
  "formats": [
    "json",
    "md"
  ]
}
```

</details>


<a id="rpt-05"></a>

## RPT-05　按预览版本下载

`GET /api/reports/{reportId}/versions/{version}/file`　文件下载　`downloadReport`

按 format 返回 JSON 快照或 Markdown 文件，内容来自同一版。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `path` | `version` | `integer` | 是 | ≥ 1 | 报告快照版本 |
| `query` | `format` | `string` | 是 | `json` / `md` | json 为结构化快照，md 为 Markdown |

### 成功响应

`200` · `application/json` 或 `text/markdown` · [`ReportSnapshot`](schemas.md#reportsnapshot)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `reportId` | `string` | 是 | 1–128 字符 | 报告编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `version` | `integer` | 是 | ≥ 1 | 只增的版本编号 |
| `asOf` | `date-time` | 是 | — | 输入数据截止时间 |
| `generatedAt` | `date-time` | 是 | — | 完成时间 |
| `task` | [`Task`](schemas.md#task) | 是 | — | 任务状态快照 |
| `engagement` | [`EngagementSnapshot`](schemas.md#engagementsnapshot) | 是 | — | 当时的业务授权 |
| `sections` | 数组〈[`Section`](schemas.md#section)〉 | 是 | — | 按展示顺序排列 |
| `approvals` | 数组〈[`Approval`](schemas.md#approval)〉 | 是 | — | 审批记录快照 |
| `findings` | 数组〈[`Finding`](schemas.md#finding)〉 | 是 | — | 按状态分别展示候选与已复核结论 |
| `evidence` | 数组〈[`Evidence`](schemas.md#evidence)〉 | 是 | — | 证据元数据与版本 |
| `formats` | 数组〈`string`〉 | 是 | `json` / `md` | 可下载格式 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/reports/rpt-48/versions/2/file?format=json HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
Content-Disposition: attachment; filename="export.json"

{
  "reportId": "rpt-48",
  "taskId": "TSK-2026-048",
  "version": 2,
  "asOf": "2026-12-26T14:35:00+08:00",
  "generatedAt": "2026-12-26T14:36:00+08:00",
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
  "sections": [
    {
      "title": "归档概览",
      "body": "本次共整理 1 项证据。",
      "links": [
        {
          "type": "task",
          "id": "TSK-2026-048",
          "label": "文档站基线复核"
        }
      ]
    }
  ],
  "approvals": [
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
  "findings": [
    {
      "findingId": "F-001",
      "taskId": "TSK-2026-048",
      "title": "归档说明缺项",
      "severity": "medium",
      "status": "candidate",
      "summary": "记录说明",
      "advice": "补齐复核记录。",
      "evidenceIds": [
        "EV-034"
      ],
      "createdAt": "2026-12-26T14:32:18+08:00",
      "version": 3,
      "history": [],
      "staleReportIds": []
    }
  ],
  "evidence": [
    {
      "evidenceId": "EV-034",
      "taskId": "TSK-2026-048",
      "nodeId": "node-w03",
      "title": "脱敏审计日志",
      "type": "log",
      "source": "Worker 03",
      "file": {
        "name": "review.md",
        "mediaType": "text/markdown",
        "bytes": 1536,
        "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      },
      "summary": "记录说明",
      "collectedAt": "2026-12-26T14:32:18+08:00",
      "findingIds": [
        "F-001"
      ],
      "starred": false,
      "state": "ready",
      "downloadable": true,
      "version": 3
    }
  ],
  "formats": [
    "json",
    "md"
  ]
}
```

改用 `format=md` 时，响应类型为 `text/markdown`，以下为正文节选。

```markdown
# 文档站基线复核

## 归档概览

本次共整理 1 项证据。
```

</details>

