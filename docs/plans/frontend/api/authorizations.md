# 业务授权登记

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

仅开放新建任务中的登记入口。已有可用授权由 [TSK-02](tasks.md#tsk-02) 提供。这里的授权表示业务工作范围、有效期和执行约束。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [ENG-02](authorizations.md#eng-02) | 登记业务授权 | `POST /api/engagements` | REST | `201` [`Engagement`](schemas.md#engagement) |

<a id="eng-02"></a>

## ENG-02　登记业务授权

`POST /api/engagements`　REST　`createEngagement`

登记工作范围和有效期。截止日不得早于起始日。

### 请求参数

[含嵌套字段的参数表](parameters.md#eng-02)　`application/json`

| 位置 | 字段 | 类型 | 必填 | 含义和约束 |
| --- | --- | --- | --- | --- |
| header | `Idempotency-Key` | `string` | 是 | 同一次提交使用相同键，至少保留 24 小时。同键不同内容返回 409。 · 字符 ≥ 1，字符 ≤ 128 |
| body | `name` | `string` | 是 | 授权名称 · 字符 ≥ 1，字符 ≤ 80 |
| body | `owner` | `string` | 是 | 负责团队或联系人展示名 · 字符 ≥ 1，字符 ≤ 80 |
| body | `scope` | `string` | 是 | 工作范围 · 字符 ≥ 1，字符 ≤ 2000 |
| body | `exclusions` | `string[]` | 是 | 明确排除的内容 · 每项 字符 ≥ 1，字符 ≤ 200 |
| body | `validFrom` | `string (date)` | 是 | 首个有效日 |
| body | `validTo` | `string (date)` | 是 | 最后有效日 |
| body | `policy` | `string` | 是 | 业务约束，仅读取或写入前确认 · 枚举 read_only / confirm_write |
| body | `target` | `string` | 否 | 工作对象，纯资料任务可省略 · 字符 ≥ 1，字符 ≤ 500 |
| body | `note` | `string` | 否 | 授权说明 · 字符 ≥ 1，字符 ≤ 500 |

### 成功响应

`201` · `application/json` · [`Engagement`](schemas.md#engagement)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 字符 ≥ 1，字符 ≤ 128 | 业务授权编号 |
| `name` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 授权名称 |
| `owner` | `string` | 是 | 字符 ≥ 1，字符 ≤ 80 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 字符 ≥ 1，字符 ≤ 2000 | 工作范围 |
| `exclusions` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 200 | 明确排除的内容 |
| `validFrom` | `string (date)` | 是 | — | 首个有效日 |
| `validTo` | `string (date)` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | 枚举 read_only / confirm_write | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 字符 ≥ 1，字符 ≤ 500 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | 枚举 scheduled / active / expiring / expired / disabled | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string / null` | 是 | 字符 ≥ 1，字符 ≤ 500 | 不可用时的解释 |
| `taskIds` | `string[]` | 是 | 每项 字符 ≥ 1，字符 ≤ 128 | 任务编号列表 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 记录时间，带时区 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 409 | `IDEMPOTENCY_CONFLICT` |
| 422 | `VALIDATION_FAILED` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

```http
POST /api/engagements HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
Content-Type: application/json

{
  "name": "内部资料复核",
  "owner": "文档组",
  "scope": "已归档文档集合",
  "exclusions": [
    "未发布资料"
  ],
  "validFrom": "2026-12-01",
  "validTo": "2026-12-31",
  "policy": "confirm_write"
}
```

```http
HTTP/1.1 201 Created
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T06:35:00Z

{
  "engagementId": "AUTH-048",
  "name": "内部资料复核",
  "owner": "文档组",
  "scope": "已归档文档集合",
  "exclusions": [
    "未发布资料"
  ],
  "validFrom": "2026-12-01",
  "validTo": "2026-12-31",
  "policy": "confirm_write",
  "version": 1,
  "status": "active",
  "usable": true,
  "reason": null,
  "taskIds": [],
  "updatedAt": "2026-12-26T06:32:18Z"
}
```

</details>
