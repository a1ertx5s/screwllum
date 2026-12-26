# 通知

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　顶部铃铛、未读角标、待办跳转

已读与业务办理分开。通知点开后按 target 类型和编号定位记录，批量标记只处理已取得的通知范围。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [NTF-01](notifications.md#ntf-01) | 读取通知 | `GET /api/notifications` | REST · JSON | 按新到旧分页，独立返回未读总数。 |
| [NTF-02](notifications.md#ntf-02) | 标记已读 | `POST /api/notifications/read` | REST · JSON | 提交一个或一批编号，重复提交维持已读，待办计数保持独立。 |

<a id="ntf-01"></a>

## NTF-01　读取通知

`GET /api/notifications`　REST · JSON　`listNotifications`

按新到旧分页，独立返回未读总数。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `unread` | `boolean` | 否 | — | 仅未读或仅读过的通知，省略取全部 |
| `query` | `kind` | `string` | 否 | `approval` / `finding` / `expiry` | 按提醒类型筛选 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`NotificationPage`](schemas.md#notificationpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Notification`](schemas.md#notification)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |
| `unreadCount` | `integer` | 是 | ≥ 0 | 全部未读总数，独立于当前分页和条件 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/notifications?limit=20 HTTP/1.1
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
      "notificationId": "nt-80",
      "kind": "approval",
      "title": "待审批 · 写入审计摘要",
      "target": {
        "type": "approval",
        "id": "APR-012",
        "label": "写入审计摘要"
      },
      "read": false,
      "createdAt": "2026-12-26T14:32:18+08:00",
      "version": 3
    }
  ],
  "total": 1,
  "nextCursor": null,
  "unreadCount": 1
}
```

</details>


<a id="ntf-02"></a>

## NTF-02　标记已读

`POST /api/notifications/read`　REST · JSON　`markRead`

提交一个或一批编号，重复提交维持已读，待办计数保持独立。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`MarkRead`](schemas.md#markread)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `notificationIds` | 数组〈`string`〉 | 是 | 至少 1 项，至多 100 项，不可重复，每项最多 128 字符 | 一条或多条已加载编号，每次最多 100 条 |

### 成功响应

`200` · `application/json` · [`ReadResult`](schemas.md#readresult)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `notificationIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 通知编号列表 |
| `unreadCount` | `integer` | 是 | ≥ 0 | 剩余未读总数 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/notifications/read HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "notificationIds": [
    "nt-80"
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
  "notificationIds": [
    "nt-80"
  ],
  "unreadCount": 0
}
```

</details>

