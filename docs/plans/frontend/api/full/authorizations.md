# 业务授权

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　授权管理、新建任务、任务详情

这里的授权是任务所依据的工作范围、期限和排除项。业务授权更新后需重新核对新任务，历史记录继续引用原版本。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [ENG-01](authorizations.md#eng-01) | 查询业务授权 | `GET /api/engagements` | REST · JSON | 按名称、编号、状态和有效期交集筛选，给授权表和日历提供数据。 |
| [ENG-02](authorizations.md#eng-02) | 登记业务授权 | `POST /api/engagements` | REST · JSON | 登记工作范围和有效期。截止日不得早于起始日。 |
| [ENG-03](authorizations.md#eng-03) | 查看业务授权 | `GET /api/engagements/{engagementId}` | REST · JSON | 查看关联任务、有效性和不可用原因。 |
| [ENG-04](authorizations.md#eng-04) | 更新业务授权 | `PUT /api/engagements/{engagementId}` | REST · JSON | 整份替换可编辑字段，形成新版本。已绑定任务保留原快照。 |
| [ENG-05](authorizations.md#eng-05) | 停用或恢复 | `PUT /api/engagements/{engagementId}/enabled` | REST · JSON | 恢复后仍按有效期计算可用状态，保留关联记录。 |
| [ENG-06](authorizations.md#eng-06) | 回查授权变更 | `GET /api/engagements/{engagementId}/history` | REST · JSON | 按版本倒序展示登记、修改、停用和恢复记录。 |

<a id="eng-01"></a>

## ENG-01　查询业务授权

`GET /api/engagements`　REST · JSON　`listEngagements`

按名称、编号、状态和有效期交集筛选，给授权表和日历提供数据。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `query` | `query` | `string` | 否 | 1–120 字符 | 按编号、名称或摘要模糊匹配，省略时不限制 |
| `query` | `status` | `string` | 否 | `scheduled` / `active` / `expiring` / `expired` / `disabled` | 授权状态 |
| `query` | `from` | `date` | 否 | — | 起始日，含当天 |
| `query` | `to` | `date` | 否 | — | 截止日，含当天 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`EngagementPage`](schemas.md#engagementpage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`Engagement`](schemas.md#engagement)〉 | 是 | — | 当前页，未命中时为空数组 |
| `total` | `integer` | 是 | ≥ 0 | 相同条件的总记录数 |
| `nextCursor` | `string` 或 `null` | 是 | 非空 | 下一页游标，末页为 null |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/engagements?limit=20 HTTP/1.1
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
      "version": 3,
      "status": "active",
      "usable": true,
      "reason": null,
      "taskIds": [
        "TSK-2026-048"
      ],
      "updatedAt": "2026-12-26T14:32:18+08:00"
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>


<a id="eng-02"></a>

## ENG-02　登记业务授权

`POST /api/engagements`　REST · JSON　`createEngagement`

登记工作范围和有效期。截止日不得早于起始日。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`EngagementInput`](schemas.md#engagementinput)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| body | `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| body | `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| body | `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| body | `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| body | `validFrom` | `date` | 是 | — | 首个有效日 |
| body | `validTo` | `date` | 是 | — | 最后有效日 |
| body | `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| body | `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| body | `note` | `string` | 否 | 1–500 字符 | 授权说明 |

### 成功响应

`201` · `application/json` · [`Engagement`](schemas.md#engagement)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 1–500 字符 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | `scheduled` / `active` / `expiring` / `expired` / `disabled` | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用时的解释 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "updatedAt": "2026-12-26T14:32:18+08:00"
}
```

</details>


<a id="eng-03"></a>

## ENG-03　查看业务授权

`GET /api/engagements/{engagementId}`　REST · JSON　`getEngagement`

查看关联任务、有效性和不可用原因。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |

### 成功响应

`200` · `application/json` · [`Engagement`](schemas.md#engagement)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 1–500 字符 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | `scheduled` / `active` / `expiring` / `expired` / `disabled` | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用时的解释 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/engagements/AUTH-048 HTTP/1.1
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
  "version": 3,
  "status": "active",
  "usable": true,
  "reason": null,
  "taskIds": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:32:18+08:00"
}
```

</details>


<a id="eng-04"></a>

## ENG-04　更新业务授权

`PUT /api/engagements/{engagementId}`　REST · JSON　`updateEngagement`

整份替换可编辑字段，形成新版本。已绑定任务保留原快照。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`EngagementInput`](schemas.md#engagementinput)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| body | `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| body | `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| body | `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| body | `validFrom` | `date` | 是 | — | 首个有效日 |
| body | `validTo` | `date` | 是 | — | 最后有效日 |
| body | `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| body | `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| body | `note` | `string` | 否 | 1–500 字符 | 授权说明 |

### 成功响应

`200` · `application/json` · [`Engagement`](schemas.md#engagement)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 1–500 字符 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | `scheduled` / `active` / `expiring` / `expired` / `disabled` | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用时的解释 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |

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
PUT /api/engagements/AUTH-048 HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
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
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "version": 4,
  "status": "active",
  "usable": true,
  "reason": null,
  "taskIds": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:32:18+08:00"
}
```

</details>


<a id="eng-05"></a>

## ENG-05　停用或恢复

`PUT /api/engagements/{engagementId}/enabled`　REST · JSON　`setEngagementEnabled`

恢复后仍按有效期计算可用状态，保留关联记录。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Enabled`](schemas.md#enabled)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `enabled` | `boolean` | 是 | — | true 恢复，false 停用 |

### 成功响应

`200` · `application/json` · [`Engagement`](schemas.md#engagement)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `name` | `string` | 是 | 1–80 字符 | 授权名称 |
| `owner` | `string` | 是 | 1–80 字符 | 负责团队或联系人展示名 |
| `scope` | `string` | 是 | 1–2000 字符 | 工作范围 |
| `exclusions` | 数组〈`string`〉 | 是 | 每项最多 200 字符 | 明确排除的内容 |
| `validFrom` | `date` | 是 | — | 首个有效日 |
| `validTo` | `date` | 是 | — | 最后有效日 |
| `policy` | `string` | 是 | `read_only` / `confirm_write` | 业务约束，仅读取或写入前确认 |
| `target` | `string` | 否 | 1–500 字符 | 工作对象，纯资料任务可省略 |
| `note` | `string` | 否 | 1–500 字符 | 授权说明 |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `status` | `string` | 是 | `scheduled` / `active` / `expiring` / `expired` / `disabled` | 按停用标志和有效期推导 |
| `usable` | `boolean` | 是 | — | 目前能否用于任务 |
| `reason` | `string` 或 `null` | 是 | 1–500 字符 | 不可用时的解释 |
| `taskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `updatedAt` | `date-time` | 是 | — | 记录时间，带时区 |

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
PUT /api/engagements/AUTH-048/enabled HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "enabled": false
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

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
  "version": 4,
  "status": "disabled",
  "usable": false,
  "reason": "已停用",
  "taskIds": [
    "TSK-2026-048"
  ],
  "updatedAt": "2026-12-26T14:32:18+08:00"
}
```

</details>


<a id="eng-06"></a>

## ENG-06　回查授权变更

`GET /api/engagements/{engagementId}/history`　REST · JSON　`getEngagementHistory`

按版本倒序展示登记、修改、停用和恢复记录。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `engagementId` | `string` | 是 | 1–128 字符 | 业务授权编号 |
| `query` | `limit` | `integer` | 否 | 默认 `20`，1–100 | 单页条数 |
| `query` | `cursor` | `string` | 否 | 1–512 字符 | 相同筛选和排序的下一页游标，首页省略 |

### 成功响应

`200` · `application/json` · [`EngagementChangePage`](schemas.md#engagementchangepage)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `items` | 数组〈[`EngagementChange`](schemas.md#engagementchange)〉 | 是 | — | 当前页，未命中时为空数组 |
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
GET /api/engagements/AUTH-048/history?limit=20 HTTP/1.1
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
      "snapshot": {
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
        "version": 3,
        "status": "active",
        "usable": true,
        "reason": null,
        "taskIds": [
          "TSK-2026-048"
        ],
        "updatedAt": "2026-12-26T14:32:18+08:00"
      },
      "action": "edited",
      "actor": "资料组",
      "occurredAt": "2026-12-26T14:32:18+08:00"
    }
  ],
  "total": 1,
  "nextCursor": null
}
```

</details>

