# 只读通知

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

首版只读，按 HTTP 快照显示未读数量。两种通知事件均保留。已读管理暂缓。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [NTF-01](notifications.md#ntf-01) | 读取通知 | `GET /api/notifications` | REST | `200` [`NotificationPage`](schemas.md#notificationpage) |

<a id="ntf-01"></a>

## NTF-01　读取通知

`GET /api/notifications`　REST　`listNotifications`

读取铃铛与未读计数。MVP 无已读写入，通知变化可重查。

### 请求参数

[含嵌套字段的参数表](parameters.md#ntf-01)　无请求体。

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| query | `unread` | `boolean` | 否 | 仅未读或仅读过的通知，省略取全部 |
| query | `kind` | `string` | 否 | 按提醒类型筛选 · 枚举 approval / finding / expiry |
| query | `limit` | `integer` | 否 | 单页条数 · 默认 20，≥ 1，≤ 100 |
| query | `cursor` | `string` | 否 | 相同筛选和排序的下一页游标，首页省略 · 字符 ≥ 1，字符 ≤ 512 |

### 成功响应

`200` · `application/json` · [`NotificationPage`](schemas.md#notificationpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | [`Notification[]`](schemas.md#notification) | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string / null` | 是 | 字符 ≥ 1 | 下一页游标，末页为 null |
| `unreadCount` | `integer` | 是 | ≥ 0 | 全部未读总数，独立于当前分页和条件 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
      "createdAt": "2026-12-26T06:32:18Z",
      "version": 3
    }
  ],
  "total": 1,
  "nextCursor": null,
  "unreadCount": 1
}
```

</details>
