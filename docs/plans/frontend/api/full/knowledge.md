# 知识库

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　分类、知识编辑与阅读、任务引用、证据与发现详情

文档正文以 revision 定位，元数据并发控制用 version。编辑和恢复创建新修订，收藏和归档只改变资源版本。发送消息时提交 documentId 与 revision，之后编辑或归档不改写历史引用。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [KB-01](knowledge.md#kb-01) | 载入分类 | `GET /api/knowledge/categories` | REST · JSON | 显示分类树和各分类文档数。 |
| [KB-02](knowledge.md#kb-02) | 创建分类 | `POST /api/knowledge/categories` | REST · JSON | 新增一个可供文档选择的分类。 |
| [KB-03](knowledge.md#kb-03) | 检索文档 | `GET /api/knowledge/documents` | REST · JSON | 按关键词、来源、引用任务、标签和收藏状态查找文档。 |
| [KB-04](knowledge.md#kb-04) | 导入 Markdown 草稿 | `POST /api/knowledge/import` | 上传 · multipart/form-data | 解析文件后返回编辑预览，确认保存才创建正式文档。 |
| [KB-05](knowledge.md#kb-05) | 保存新文档 | `POST /api/knowledge/documents` | REST · JSON | 保存手工填写、导入或由证据与发现整理的内容。 |
| [KB-06](knowledge.md#kb-06) | 阅读最新文档 | `GET /api/knowledge/documents/{documentId}` | REST · JSON | 取得当前正文、归档状态、来源和已引用任务。 |
| [KB-07](knowledge.md#kb-07) | 保存文档修改 | `PUT /api/knowledge/documents/{documentId}` | REST · JSON | 整份保存并追加新修订。遇到冲突保留本地编辑文本。 |
| [KB-08](knowledge.md#kb-08) | 查看修订历史 | `GET /api/knowledge/documents/{documentId}/revisions` | REST · JSON | 按修订号倒序列出历史内容和恢复来源。 |
| [KB-09](knowledge.md#kb-09) | 打开历史引用 | `GET /api/knowledge/documents/{documentId}/revisions/{revision}` | REST · JSON | 按消息引用的固定修订号读取原文，缺失时保留引用标题。 |
| [KB-10](knowledge.md#kb-10) | 从历史恢复 | `POST /api/knowledge/documents/{documentId}/revisions/{revision}/restore` | REST · JSON | 以指定内容追加新修订，保留原来的历史与来源。 |
| [KB-11](knowledge.md#kb-11) | 归档或恢复文档 | `PUT /api/knowledge/documents/{documentId}/archive` | REST · JSON | 归档后停止新的引用，已有消息继续按修订号回看。 |
| [KB-12](knowledge.md#kb-12) | 切换知识收藏 | `PUT /api/knowledge/documents/{documentId}/bookmark` | REST · JSON | 将收藏标记设为目标值。 |
| [KB-13](knowledge.md#kb-13) | 导出知识文档 | `GET /api/knowledge/documents/{documentId}/revisions/{revision}/file` | 文件下载 | 导出所选修订的 Markdown 正文及标题。 |

<a id="kb-01"></a>

## KB-01　载入分类

`GET /api/knowledge/categories`　REST · JSON　`listCategories`

显示分类树和各分类文档数。

### 请求参数

无路径、查询、业务请求头或请求体参数。

### 成功响应

`200` · `application/json` · 数组〈[`Category`](schemas.md#category)〉

返回完整数组，每项见 [`Category`](schemas.md#category)，没有匹配项时返回 `[]`。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/knowledge/categories HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

[
  {
    "categoryId": "cat-2",
    "name": "复核方法",
    "count": 1
  }
]
```

</details>


<a id="kb-02"></a>

## KB-02　创建分类

`POST /api/knowledge/categories`　REST · JSON　`createCategory`

新增一个可供文档选择的分类。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`CategoryInput`](schemas.md#categoryinput)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `name` | `string` | 是 | 1–40 字符 | 分类名，同名需提示 |

### 成功响应

`201` · `application/json` · [`Category`](schemas.md#category)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| `name` | `string` | 是 | 1–40 字符 | 分类名，同名需提示 |
| `count` | `integer` | 是 | ≥ 0 | 未归档文档数 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/knowledge/categories HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "name": "复核方法"
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "categoryId": "cat-2",
  "name": "复核方法",
  "count": 0
}
```

</details>


<a id="kb-03"></a>

## KB-03　检索文档

`GET /api/knowledge/documents`　REST · JSON　`listDocuments`

按关键词、来源、引用任务、标签和收藏状态查找文档。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `categoryId` | `string` | 否 | 1–128 字符 | 知识分类编号 |
| `query` | `taskId` | `string` | 否 | 1–128 字符 | 任务编号 |
| `query` | `findingId` | `string` | 否 | 1–128 字符 | 安全发现编号 |
| `query` | `evidenceId` | `string` | 否 | 1–128 字符 | 证据编号 |
| `query` | `starred` | `boolean` | 否 | — | 省略不限，true 仅收藏，false 仅未收藏 |
| `query` | `tag` | `string` | 否 | 1–70 字符 | 精确标签 |
| `query` | `archived` | `boolean` | 否 | 默认 `false` | true 仅归档，false 仅在用 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`DocumentPage`](schemas.md#documentpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Document`](schemas.md#document)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/knowledge/documents?archived=false&limit=20 HTTP/1.1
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
      "documentId": "doc-7",
      "version": 3,
      "current": {
        "documentId": "doc-7",
        "revision": 2,
        "title": "归档规范",
        "categoryId": "cat-2",
        "tags": [
          "复核"
        ],
        "body": "## 归档说明\n- 复核已保存的资料",
        "sources": [
          {
            "type": "evidence",
            "id": "EV-034",
            "taskId": "TSK-2026-048"
          }
        ],
        "createdAt": "2026-12-26T14:32:18+08:00",
        "restoredFrom": null
      },
      "archived": false,
      "starred": false,
      "referencedBy": [
        "TSK-2026-048"
      ],
      "updatedAt": "2026-12-26T14:35:00+08:00"
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="kb-04"></a>

## KB-04　导入 Markdown 草稿

`POST /api/knowledge/import`　上传 · multipart/form-data　`parseMarkdown`

解析文件后返回编辑预览，确认保存才创建正式文档。

### 请求参数

请求体必填，使用 `multipart/form-data`，结构见 [`MarkdownImport`](schemas.md#markdownimport)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| form-data | `file` | `binary` | 是 | — | UTF-8 的 .md、.markdown 或 .txt 文件，1 字节至 1 MiB，正文非空且最多 40000 字符 |

### 成功响应

`200` · `application/json` · [`ImportedDraft`](schemas.md#importeddraft)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| `warnings` | 数组〈`string`〉 | 是 | 每项最多 500 字符 | 待处理提示 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 413 | `FILE_TOO_LARGE` | 显示文件上限并保留其他表单内容 |
| 415 | `UNSUPPORTED_MEDIA` | 提示重新选择文件或转换为 UTF-8 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/knowledge/import HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: multipart/form-data; boundary=demo

--demo
Content-Disposition: form-data; name="file"; filename="review.md"
Content-Type: text/markdown

## 归档说明
- 复核已保存的资料
--demo--
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "title": "归档规范",
  "body": "## 归档说明\n- 复核已保存的资料",
  "warnings": []
}
```

</details>


<a id="kb-05"></a>

## KB-05　保存新文档

`POST /api/knowledge/documents`　REST · JSON　`createDocument`

保存手工填写、导入或由证据与发现整理的内容。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`DocumentInput`](schemas.md#documentinput)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| body | `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| body | `tags` | 数组〈`string`〉 | 是 | 不可重复，每项最多 70 字符 | 标签去重，用逗号连接后不超过 70 字符 |
| body | `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| body | `sources` | 数组〈[`DocumentSource`](schemas.md#documentsource)〉 | 是 | — | 原始来源，无来源传 [] |

### 成功响应

`201` · `application/json` · [`Document`](schemas.md#document)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/knowledge/documents HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "title": "归档规范",
  "categoryId": "cat-2",
  "tags": [
    "复核"
  ],
  "body": "## 归档说明\n- 复核已保存的资料",
  "sources": [
    {
      "type": "evidence",
      "id": "EV-034",
      "taskId": "TSK-2026-048"
    }
  ]
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "documentId": "doc-7",
  "version": 1,
  "current": {
    "documentId": "doc-7",
    "revision": 1,
    "title": "归档规范",
    "categoryId": "cat-2",
    "tags": [
      "复核"
    ],
    "body": "## 归档说明\n- 复核已保存的资料",
    "sources": [
      {
        "type": "evidence",
        "id": "EV-034",
        "taskId": "TSK-2026-048"
      }
    ],
    "createdAt": "2026-12-26T14:32:18+08:00",
    "restoredFrom": null
  },
  "archived": false,
  "starred": false,
  "referencedBy": [],
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="kb-06"></a>

## KB-06　阅读最新文档

`GET /api/knowledge/documents/{documentId}`　REST · JSON　`getDocument`

取得当前正文、归档状态、来源和已引用任务。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |

### 成功响应

`200` · `application/json` · [`Document`](schemas.md#document)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/knowledge/documents/doc-7 HTTP/1.1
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
  "documentId": "doc-7",
  "version": 3,
  "current": {
    "documentId": "doc-7",
    "revision": 2,
    "title": "归档规范",
    "categoryId": "cat-2",
    "tags": [
      "复核"
    ],
    "body": "## 归档说明\n- 复核已保存的资料",
    "sources": [
      {
        "type": "evidence",
        "id": "EV-034",
        "taskId": "TSK-2026-048"
      }
    ],
    "createdAt": "2026-12-26T14:32:18+08:00",
    "restoredFrom": null
  },
  "archived": false,
  "starred": false,
  "referencedBy": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="kb-07"></a>

## KB-07　保存文档修改

`PUT /api/knowledge/documents/{documentId}`　REST · JSON　`editDocument`

整份保存并追加新修订。遇到冲突保留本地编辑文本。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`DocumentInput`](schemas.md#documentinput)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| body | `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| body | `tags` | 数组〈`string`〉 | 是 | 不可重复，每项最多 70 字符 | 标签去重，用逗号连接后不超过 70 字符 |
| body | `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| body | `sources` | 数组〈[`DocumentSource`](schemas.md#documentsource)〉 | 是 | — | 原始来源，无来源传 [] |

### 成功响应

`200` · `application/json` · [`Document`](schemas.md#document)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |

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
PUT /api/knowledge/documents/doc-7 HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "title": "归档规范",
  "categoryId": "cat-2",
  "tags": [
    "复核"
  ],
  "body": "## 归档说明\n- 复核已保存的资料",
  "sources": [
    {
      "type": "evidence",
      "id": "EV-034",
      "taskId": "TSK-2026-048"
    }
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
  "documentId": "doc-7",
  "version": 4,
  "current": {
    "documentId": "doc-7",
    "revision": 3,
    "title": "归档规范",
    "categoryId": "cat-2",
    "tags": [
      "复核"
    ],
    "body": "## 归档说明\n- 复核已保存的资料",
    "sources": [
      {
        "type": "evidence",
        "id": "EV-034",
        "taskId": "TSK-2026-048"
      }
    ],
    "createdAt": "2026-12-26T14:32:18+08:00",
    "restoredFrom": null
  },
  "archived": false,
  "starred": false,
  "referencedBy": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="kb-08"></a>

## KB-08　查看修订历史

`GET /api/knowledge/documents/{documentId}/revisions`　REST · JSON　`listRevisions`

按修订号倒序列出历史内容和恢复来源。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`RevisionPage`](schemas.md#revisionpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Revision`](schemas.md#revision)〉 | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/knowledge/documents/doc-7/revisions?limit=20 HTTP/1.1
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
      "documentId": "doc-7",
      "revision": 2,
      "title": "归档规范",
      "categoryId": "cat-2",
      "tags": [
        "复核"
      ],
      "body": "## 归档说明\n- 复核已保存的资料",
      "sources": [
        {
          "type": "evidence",
          "id": "EV-034",
          "taskId": "TSK-2026-048"
        }
      ],
      "createdAt": "2026-12-26T14:32:18+08:00",
      "restoredFrom": null
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="kb-09"></a>

## KB-09　打开历史引用

`GET /api/knowledge/documents/{documentId}/revisions/{revision}`　REST · JSON　`getRevision`

按消息引用的固定修订号读取原文，缺失时保留引用标题。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `path` | `revision` | `integer` | 是 | ≥ 1 | 指定知识修订号 |

### 成功响应

`200` · `application/json` · [`Revision`](schemas.md#revision)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `revision` | `integer` | 是 | ≥ 1 | 内容修订号 |
| `title` | `string` | 是 | 1–120 字符 | 文档标题 |
| `categoryId` | `string` | 是 | 1–128 字符 | 知识分类编号 |
| `tags` | 数组〈`string`〉 | 是 | 不可重复，每项最多 70 字符 | 标签去重，用逗号连接后不超过 70 字符 |
| `body` | `string` | 是 | 1–40000 字符 | Markdown 正文 |
| `sources` | 数组〈[`DocumentSource`](schemas.md#documentsource)〉 | 是 | — | 原始来源，无来源传 [] |
| `createdAt` | `date-time` | 是 | — | 记录时间，带时区 |
| `restoredFrom` | `integer` 或 `null` | 是 | ≥ 1 | 从历史恢复时的来源修订号 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 410 | `SOURCE_GONE` | 保留可用元数据和引用标题，停止重复取正文 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/knowledge/documents/doc-7/revisions/2 HTTP/1.1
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
  "documentId": "doc-7",
  "revision": 2,
  "title": "归档规范",
  "categoryId": "cat-2",
  "tags": [
    "复核"
  ],
  "body": "## 归档说明\n- 复核已保存的资料",
  "sources": [
    {
      "type": "evidence",
      "id": "EV-034",
      "taskId": "TSK-2026-048"
    }
  ],
  "createdAt": "2026-12-26T14:32:18+08:00",
  "restoredFrom": null
}
```

</details>


<a id="kb-10"></a>

## KB-10　从历史恢复

`POST /api/knowledge/documents/{documentId}/revisions/{revision}/restore`　REST · JSON　`restoreRevision`

以指定内容追加新修订，保留原来的历史与来源。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `path` | `revision` | `integer` | 是 | ≥ 1 | 指定知识修订号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |

### 成功响应

`200` · `application/json` · [`Document`](schemas.md#document)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 410 | `SOURCE_GONE` | 保留可用元数据和引用标题，停止重复取正文 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/knowledge/documents/doc-7/revisions/2/restore HTTP/1.1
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
  "documentId": "doc-7",
  "version": 4,
  "current": {
    "documentId": "doc-7",
    "revision": 3,
    "title": "归档规范",
    "categoryId": "cat-2",
    "tags": [
      "复核"
    ],
    "body": "## 归档说明\n- 复核已保存的资料",
    "sources": [
      {
        "type": "evidence",
        "id": "EV-034",
        "taskId": "TSK-2026-048"
      }
    ],
    "createdAt": "2026-12-26T14:32:18+08:00",
    "restoredFrom": 2
  },
  "archived": false,
  "starred": false,
  "referencedBy": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="kb-11"></a>

## KB-11　归档或恢复文档

`PUT /api/knowledge/documents/{documentId}/archive`　REST · JSON　`archiveDocument`

归档后停止新的引用，已有消息继续按修订号回看。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`ArchiveFlag`](schemas.md#archiveflag)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `archived` | `boolean` | 是 | — | true 归档，false 恢复 |

### 成功响应

`200` · `application/json` · [`Document`](schemas.md#document)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |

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
PUT /api/knowledge/documents/doc-7/archive HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "archived": true
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "documentId": "doc-7",
  "version": 4,
  "current": {
    "documentId": "doc-7",
    "revision": 2,
    "title": "归档规范",
    "categoryId": "cat-2",
    "tags": [
      "复核"
    ],
    "body": "## 归档说明\n- 复核已保存的资料",
    "sources": [
      {
        "type": "evidence",
        "id": "EV-034",
        "taskId": "TSK-2026-048"
      }
    ],
    "createdAt": "2026-12-26T14:32:18+08:00",
    "restoredFrom": null
  },
  "archived": true,
  "starred": false,
  "referencedBy": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="kb-12"></a>

## KB-12　切换知识收藏

`PUT /api/knowledge/documents/{documentId}/bookmark`　REST · JSON　`starDocument`

将收藏标记设为目标值。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Bookmark`](schemas.md#bookmark)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `starred` | `boolean` | 是 | — | true 收藏，false 取消收藏 |

### 成功响应

`200` · `application/json` · [`Document`](schemas.md#document)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `current` | [`Revision`](schemas.md#revision) | 是 | — | 当前修订及正文 |
| `archived` | `boolean` | 是 | — | 归档状态 |
| `starred` | `boolean` | 是 | — | 收藏状态 |
| `referencedBy` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 最后修改时间 |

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
PUT /api/knowledge/documents/doc-7/bookmark HTTP/1.1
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
  "documentId": "doc-7",
  "version": 4,
  "current": {
    "documentId": "doc-7",
    "revision": 2,
    "title": "归档规范",
    "categoryId": "cat-2",
    "tags": [
      "复核"
    ],
    "body": "## 归档说明\n- 复核已保存的资料",
    "sources": [
      {
        "type": "evidence",
        "id": "EV-034",
        "taskId": "TSK-2026-048"
      }
    ],
    "createdAt": "2026-12-26T14:32:18+08:00",
    "restoredFrom": null
  },
  "archived": false,
  "starred": true,
  "referencedBy": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="kb-13"></a>

## KB-13　导出知识文档

`GET /api/knowledge/documents/{documentId}/revisions/{revision}/file`　文件下载　`downloadDocument`

导出所选修订的 Markdown 正文及标题。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `documentId` | `string` | 是 | 1–128 字符 | 知识文档编号 |
| `path` | `revision` | `integer` | 是 | ≥ 1 | 指定知识修订号 |

### 成功响应

`200` · `text/markdown` · `string`

响应体为 UTF-8 Markdown 文本。

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 410 | `SOURCE_GONE` | 保留可用元数据和引用标题，停止重复取正文 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/knowledge/documents/doc-7/revisions/2/file HTTP/1.1
Host: ui.example.test
Accept: text/markdown
```

```http
HTTP/1.1 200 OK
Content-Type: text/markdown
X-Request-Id: req-7
Content-Disposition: attachment; filename="export.md"

# 归档规范

## 归档说明
- 复核已保存的资料
```

</details>

