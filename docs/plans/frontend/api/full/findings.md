# 安全发现与复核

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　安全发现、任务发现窗口、工作台、报告预览

复核必须附已有证据和说明，复核完成后刷新相关待办与报告标记。旧报告保持生成时的结论。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [FND-01](findings.md#fnd-01) | 查询发现与统计 | `GET /api/findings` | REST · JSON | 按任务、状态、等级、证据和登记日检索。 |
| [FND-02](findings.md#fnd-02) | 查看发现与历史 | `GET /api/findings/{findingId}` | REST · JSON | 读取依据、建议、关联证据、复核记录及受影响报告。 |
| [FND-03](findings.md#fnd-03) | 提交人工复核 | `POST /api/findings/{findingId}/reviews` | REST · JSON | 只处理 candidate。成功后返回新版本、复核历史和需更新的报告。 |
| [FND-04](findings.md#fnd-04) | 导出发现 | `GET /api/findings/export` | 文件下载 | 导出当前条件下的发现、证据编号与复核历史。 |

<a id="fnd-01"></a>

## FND-01　查询发现与统计

`GET /api/findings`　REST · JSON　`listFindings`

按任务、状态、等级、证据和登记日检索。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `evidenceId` | `string` | 否 | 1–128 字符 | 证据编号 |
| `query` | `severity` | `string` | 否 | `info` / `low` / `medium` / `high` / `critical` | 严重程度 |
| `query` | `status` | `string` | 否 | `candidate` / `verified` / `rejected` | 复核状态 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`FindingPage`](schemas.md#findingpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Finding`](schemas.md#finding)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |
| `counts` | [`SeverityCounts`](schemas.md#severitycounts) | 是 | — | 保持其他筛选条件，忽略等级和分页后的计数 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/findings?limit=20 HTTP/1.1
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
  "total": 1,
  "nextCursor": null,
  "counts": {
    "info": 0,
    "low": 0,
    "medium": 1,
    "high": 0,
    "critical": 0
  }
}
```

</details>


<a id="fnd-02"></a>

## FND-02　查看发现与历史

`GET /api/findings/{findingId}`　REST · JSON　`getFinding`

读取依据、建议、关联证据、复核记录及受影响报告。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `findingId` | `string` | 是 | 1–128 字符 | 安全发现编号 |

### 成功响应

`200` · `application/json` · [`Finding`](schemas.md#finding)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `findingId` | `string` | 是 | 1–128 字符 | 安全发现编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `title` | `string` | 是 | 非空 | 发现标题 |
| `severity` | `string` | 是 | `info` / `low` / `medium` / `high` / `critical` | 严重程度 |
| `status` | `string` | 是 | `candidate` / `verified` / `rejected` | 待验证、已验证或已驳回 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏说明 |
| `advice` | `string` | 是 | 非空 | 建议 |
| `evidenceIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 证据编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `history` | 数组〈[`VerdictRecord`](schemas.md#verdictrecord)〉 | 是 | — | 已提交的复核，最新在前 |
| `staleReportIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 报告编号列表 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/findings/F-001 HTTP/1.1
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
```

</details>


<a id="fnd-03"></a>

## FND-03　提交人工复核

`POST /api/findings/{findingId}/reviews`　REST · JSON　`reviewFinding`

只处理 candidate。成功后返回新版本、复核历史和需更新的报告。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Verdict`](schemas.md#verdict)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `findingId` | `string` | 是 | 1–128 字符 | 安全发现编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `status` | `string` | 是 | `verified` / `rejected` | 验证通过或驳回 |
| body | `note` | `string` | 是 | 1–500 字符 | 必填复核依据，不能仅为空白 |
| body | `evidenceIds` | 数组〈`string`〉 | 是 | 至少 1 项，不可重复，每项最多 128 字符 | 同任务已归档证据，至少一项 |

### 成功响应

`200` · `application/json` · [`Finding`](schemas.md#finding)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `findingId` | `string` | 是 | 1–128 字符 | 安全发现编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `title` | `string` | 是 | 非空 | 发现标题 |
| `severity` | `string` | 是 | `info` / `low` / `medium` / `high` / `critical` | 严重程度 |
| `status` | `string` | 是 | `candidate` / `verified` / `rejected` | 待验证、已验证或已驳回 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏说明 |
| `advice` | `string` | 是 | 非空 | 建议 |
| `evidenceIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 证据编号列表 |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `history` | 数组〈[`VerdictRecord`](schemas.md#verdictrecord)〉 | 是 | — | 已提交的复核，最新在前 |
| `staleReportIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 报告编号列表 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/findings/F-001/reviews HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "status": "verified",
  "note": "对照归档内容确认。",
  "evidenceIds": [
    "EV-034"
  ]
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "findingId": "F-001",
  "taskId": "TSK-2026-048",
  "title": "归档说明缺项",
  "severity": "medium",
  "status": "verified",
  "summary": "记录说明",
  "advice": "补齐复核记录。",
  "evidenceIds": [
    "EV-034"
  ],
  "createdAt": "2026-12-26T14:32:18+08:00",
  "version": 4,
  "history": [
    {
      "status": "verified",
      "note": "对照归档内容确认。",
      "evidenceIds": [
        "EV-034"
      ],
      "version": 4,
      "actor": "复核员",
      "reviewedAt": "2026-12-26T14:35:00+08:00"
    }
  ],
  "staleReportIds": [
    "rpt-48"
  ]
}
```

</details>


<a id="fnd-04"></a>

## FND-04　导出发现

`GET /api/findings/export`　文件下载　`exportFindings`

导出当前条件下的发现、证据编号与复核历史。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `evidenceId` | `string` | 否 | 1–128 字符 | 证据编号 |
| `query` | `severity` | `string` | 否 | `info` / `low` / `medium` / `high` / `critical` | 严重程度 |
| `query` | `status` | `string` | 否 | `candidate` / `verified` / `rejected` | 复核状态 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |

### 成功响应

`200` · `application/json` · 数组〈[`Finding`](schemas.md#finding)〉

返回完整数组，每项见 [`Finding`](schemas.md#finding)，没有匹配项时返回 `[]`。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/findings/export HTTP/1.1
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
]
```

</details>

