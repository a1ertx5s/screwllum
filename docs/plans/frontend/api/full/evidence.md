# 证据库

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　证据库、任务证据窗口、发现详情

列表与卡片共用同一查询。预览与归档文件分开取，格式不支持时仍可展示元数据。导出清单只含元数据。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [EVD-01](evidence.md#evd-01) | 检索证据 | `GET /api/evidence` | REST · JSON | 按任务、来源节点、类型、收藏、关联发现和采集日期筛选。 |
| [EVD-02](evidence.md#evd-02) | 查看证据 | `GET /api/evidence/{evidenceId}` | REST · JSON | 核对文件摘要、来源和发现链接。 |
| [EVD-03](evidence.md#evd-03) | 预览证据 | `GET /api/evidence/{evidenceId}/preview` | REST · JSON | 取得脱敏文字，截断或不可用时展示对应提示。 |
| [EVD-04](evidence.md#evd-04) | 下载归档副本 | `GET /api/evidence/{evidenceId}/file` | 文件下载 | 按证据编号取对应文件，保留原文件名。 |
| [EVD-05](evidence.md#evd-05) | 收藏或取消收藏 | `PUT /api/evidence/{evidenceId}/bookmark` | REST · JSON | 将证据收藏状态设为指定值。 |
| [EVD-06](evidence.md#evd-06) | 导出证据清单 | `GET /api/evidence/export` | 文件下载 | 按筛选导出所有命中条目的元数据和来源。 |

<a id="evd-01"></a>

## EVD-01　检索证据

`GET /api/evidence`　REST · JSON　`listEvidence`

按任务、来源节点、类型、收藏、关联发现和采集日期筛选。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `nodeId` | `string` | 否 | 1–128 字符 | 拓扑节点编号 |
| `query` | `findingId` | `string` | 否 | 1–128 字符 | 安全发现编号 |
| `query` | `starred` | `boolean` | 否 | — | 省略不限，true 仅收藏，false 仅未收藏 |
| `query` | `type` | `string` | 否 | `snapshot` / `document` / `log` / `structured` | 快照、文档、日志或结构化数据 |
| `query` | `linked` | `boolean` | 否 | — | 是否已关联发现 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`EvidencePage`](schemas.md#evidencepage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Evidence`](schemas.md#evidence)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/evidence?limit=20 HTTP/1.1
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
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="evd-02"></a>

## EVD-02　查看证据

`GET /api/evidence/{evidenceId}`　REST · JSON　`getEvidence`

核对文件摘要、来源和发现链接。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |

### 成功响应

`200` · `application/json` · [`Evidence`](schemas.md#evidence)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `title` | `string` | 是 | 非空 | 证据标题 |
| `type` | `string` | 是 | `snapshot` / `document` / `log` / `structured` | 归档类型 |
| `source` | `string` | 是 | 非空 | 来源说明 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件名、类型、大小、摘要 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏摘要 |
| `collectedAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `findingIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 安全发现编号列表 |
| `starred` | `boolean` | 是 | — | 收藏标记 |
| `state` | `string` | 是 | `ready` / `unsupported` / `missing` / `expired` | 预览可用状态 |
| `downloadable` | `boolean` | 是 | — | 是否有可供下载的归档副本 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/evidence/EV-034 HTTP/1.1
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
```

</details>


<a id="evd-03"></a>

## EVD-03　预览证据

`GET /api/evidence/{evidenceId}/preview`　REST · JSON　`previewEvidence`

取得脱敏文字，截断或不可用时展示对应提示。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |

### 成功响应

`200` · `application/json` · [`Preview`](schemas.md#preview)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `state` | `string` | 是 | `ready` / `unsupported` / `missing` / `expired` | 可预览、格式不支持、来源缺失、已失效 |
| `text` | `string` 或 `null` | 是 | 非空 | 仅 ready 时提供文字，其他状态为 null |
| `truncated` | `boolean` | 是 | — | 是否截断 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可预览时的可展示原因 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/evidence/EV-034/preview HTTP/1.1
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
  "state": "ready",
  "text": "审计摘要已归档",
  "truncated": false,
  "reason": null
}
```

</details>


<a id="evd-04"></a>

## EVD-04　下载归档副本

`GET /api/evidence/{evidenceId}/file`　文件下载　`downloadEvidence`

按证据编号取对应文件，保留原文件名。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |

### 成功响应

`200` · `application/octet-stream` · `binary`

响应体为归档文件字节，示例用占位文字表示。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 410 | `SOURCE_GONE` | 保留可用元数据和引用标题，停止重复取正文 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/evidence/EV-034/file HTTP/1.1
Host: ui.example.test
Accept: application/octet-stream
```

```http
HTTP/1.1 200 OK
Content-Type: application/octet-stream
X-Request-Id: req-7
Content-Disposition: attachment; filename="export.bin"

<文件字节>
```

</details>


<a id="evd-05"></a>

## EVD-05　收藏或取消收藏

`PUT /api/evidence/{evidenceId}/bookmark`　REST · JSON　`starEvidence`

将证据收藏状态设为指定值。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Bookmark`](schemas.md#bookmark)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `starred` | `boolean` | 是 | — | true 收藏，false 取消收藏 |

### 成功响应

`200` · `application/json` · [`Evidence`](schemas.md#evidence)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `evidenceId` | `string` | 是 | 1–128 字符 | 证据编号 |
| `taskId` | `string` | 是 | 1–128 字符 | 任务编号 |
| `nodeId` | `string` | 是 | 1–128 字符 | 拓扑节点编号 |
| `title` | `string` | 是 | 非空 | 证据标题 |
| `type` | `string` | 是 | `snapshot` / `document` / `log` / `structured` | 归档类型 |
| `source` | `string` | 是 | 非空 | 来源说明 |
| `file` | [`FileMeta`](schemas.md#filemeta) | 是 | — | 文件名、类型、大小、摘要 |
| `summary` | `string` | 是 | 1–500 字符 | 脱敏摘要 |
| `collectedAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `findingIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 安全发现编号列表 |
| `starred` | `boolean` | 是 | — | 收藏标记 |
| `state` | `string` | 是 | `ready` / `unsupported` / `missing` / `expired` | 预览可用状态 |
| `downloadable` | `boolean` | 是 | — | 是否有可供下载的归档副本 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/evidence/EV-034/bookmark HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "starred": true
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "starred": true,
  "state": "ready",
  "downloadable": true,
  "version": 4
}
```

</details>


<a id="evd-06"></a>

## EVD-06　导出证据清单

`GET /api/evidence/export`　文件下载　`exportEvidence`

按筛选导出所有命中条目的元数据和来源。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `nodeId` | `string` | 否 | 1–128 字符 | 拓扑节点编号 |
| `query` | `findingId` | `string` | 否 | 1–128 字符 | 安全发现编号 |
| `query` | `starred` | `boolean` | 否 | — | 省略不限，true 仅收藏，false 仅未收藏 |
| `query` | `type` | `string` | 否 | `snapshot` / `document` / `log` / `structured` | 快照、文档、日志或结构化数据 |
| `query` | `linked` | `boolean` | 否 | — | 是否已关联发现 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |

### 成功响应

`200` · `application/json` · 数组〈[`Evidence`](schemas.md#evidence)〉

返回完整数组，每项见 [`Evidence`](schemas.md#evidence)，没有匹配项时返回 `[]`。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/evidence/export HTTP/1.1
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
]
```

</details>

