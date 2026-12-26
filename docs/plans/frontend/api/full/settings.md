# 系统设置与模型

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

**前端提议 · 待确认 · 未联调**　模型配置、任务默认值、通知偏好、界面与对话、本地数据

设置采用统一 version 做并发控制，写入成功后返回完整快照。服务商和模型使用稳定编号，编辑时保留原编号。模型凭据只记录配置引用名，响应及导出均不含密钥值。

字段的必填性针对所在对象。嵌套对象、数组项和响应类型可点击查看。公共响应头和 [`Problem`](schemas.md#problem) 见[通用约定](conventions.md)。

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [SET-01](settings.md#set-01) | 载入系统设置 | `GET /api/settings` | REST · JSON | 读取服务商、分配方案、参数、任务预算、通知和界面偏好。 |
| [SET-02](settings.md#set-02) | 检查服务商草稿 | `POST /api/settings/providers/validate` | REST · JSON | 校验地址格式、模型名称和标识重复项，仅检查配置，不调用外部模型。 |
| [SET-03](settings.md#set-03) | 预览设置变更 | `POST /api/settings/impact` | REST · JSON | 按候选配置列出受影响的模块、任务和替代模型。reset 仅需 action。 |
| [SET-04](settings.md#set-04) | 添加服务商 | `POST /api/settings/providers` | REST · JSON | 使用前端生成的新服务商和模型稳定编号，保留其他分配。 |
| [SET-05](settings.md#set-05) | 修改服务商与模型 | `PUT /api/settings/providers/{providerId}` | REST · JSON | 编辑、增删或停用模型，整体停用服务商时一并保存替换方案。 |
| [SET-06](settings.md#set-06) | 移除服务商 | `POST /api/settings/providers/{providerId}/remove` | REST · JSON | 移除和替换分配一起提交。至少保留一个可用模型，已有任务配置保留原快照。 |
| [SET-07](settings.md#set-07) | 保存模型分配与参数 | `PUT /api/settings/allocation` | REST · JSON | 确认统一模型或按模块分配，应用于后续新任务和显式恢复继承的任务。 |
| [SET-08](settings.md#set-08) | 更新新任务默认预算 | `PUT /api/settings/defaults` | REST · JSON | 同时保存并行数、轮次与调用上限，已有任务保持原预算。 |
| [SET-09](settings.md#set-09) | 更新界面与通知偏好 | `PUT /api/settings/preferences` | REST · JSON | 保存启动页、动效、对话快捷键和提醒选项，不影响任务配置版本。 |
| [SET-10](settings.md#set-10) | 恢复初始设置 | `POST /api/settings/reset` | REST · JSON | 确认影响后重置服务商、分配、参数、预算及偏好，保留任务、对话和知识文档。 |
| [SET-11](settings.md#set-11) | 导出设置副本 | `GET /api/settings/export` | 文件下载 | 导出当前配置 JSON，模型凭据仅保留引用名。 |

<a id="set-01"></a>

## SET-01　载入系统设置

`GET /api/settings`　REST · JSON　`getSettings`

读取服务商、分配方案、参数、任务预算、通知和界面偏好。

### 请求参数

无路径、查询、业务请求头或请求体参数。

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/settings HTTP/1.1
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
  "version": 3,
  "defaultsVersion": 3,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-02"></a>

## SET-02　检查服务商草稿

`POST /api/settings/providers/validate`　REST · JSON　`validateProvider`

校验地址格式、模型名称和标识重复项，仅检查配置，不调用外部模型。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Provider`](schemas.md#provider)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| body | `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| body | `name` | `string` | 是 | 1–80 字符 | 服务商名称，全局唯一 |
| body | `protocol` | `string` | 是 | `openai_compatible` / `openai_responses` / `anthropic_messages` / `ollama` | 请求协议类型 |
| body | `endpoint` | `uri` | 是 | 1–512 字符，`^https?://[^?#@]+$` | HTTP(S) 基础地址，不带账号、查询串或片段 |
| body | `credentialRef` | `string` 或 `null` | 是 | 1–128 字符 | 已有模型凭据的引用名，无需配置时为 null |
| body | `enabled` | `boolean` | 是 | — | 是否启用服务商 |
| body | `models` | 数组〈[`ProviderModel`](schemas.md#providermodel)〉 | 是 | 至少 1 项 | 完整模型列表，至少一个，移除前先看影响 |

### 成功响应

`200` · `application/json` · [`ProviderCheck`](schemas.md#providercheck)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `valid` | `boolean` | 是 | — | 配置格式是否有效 |
| `fields` | 数组〈[`FieldError`](schemas.md#fielderror)〉 | 是 | — | 按表单字段定位错误，合法时为空数组 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/settings/providers/validate HTTP/1.1
Host: ui.example.test
Accept: application/json
Content-Type: application/json

{
  "providerId": "prov-local",
  "name": "本地示例",
  "protocol": "openai_compatible",
  "endpoint": "https://models.example.test/v1",
  "credentialRef": "workspace-model",
  "enabled": true,
  "models": [
    {
      "modelId": "local.a",
      "name": "Local A",
      "remoteName": "local-a",
      "enabled": true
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
  "valid": true,
  "fields": []
}
```

</details>


<a id="set-03"></a>

## SET-03　预览设置变更

`POST /api/settings/impact`　REST · JSON　`previewSettings`

按候选配置列出受影响的模块、任务和替代模型。reset 仅需 action。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`ImpactInput`](schemas.md#impactinput)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| body | `action` | `string` | 是 | `save` / `remove` / `allocate` / `reset` | 变更服务商、移除、分配、重置 |
| body | `provider` | [`Provider`](schemas.md#provider) | 否 | — | save 时必填，使用完整新值 |
| body | `providerId` | `string` | 否 | 1–128 字符 | remove 时必填，要删除的服务商编号 |
| body | `allocation` | [`Allocation`](schemas.md#allocation) | 否 | — | allocate 时必填 |

### 成功响应

`200` · `application/json` · [`SettingsImpact`](schemas.md#settingsimpact)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 提交时用于 If-Match 的设置版本 |
| `affectedSlots` | 数组〈`string`〉 | 是 | `shared` / `pi` / `planner` / `worker` | 受影响的统一或模块分配 |
| `affectedTaskIds` | 数组〈`string`〉 | 是 | 每项最多 128 字符 | 任务编号列表 |
| `alternatives` | 数组〈[`ModelOption`](schemas.md#modeloption)〉 | 是 | — | 变更后仍可选的替代项 |
| `blockingReasons` | 数组〈`string`〉 | 是 | 每项最多 500 字符 | 无法保存的原因，空数组表示可以提交 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/settings/impact HTTP/1.1
Host: ui.example.test
Accept: application/json
Content-Type: application/json

{
  "action": "save",
  "provider": {
    "providerId": "prov-local",
    "name": "本地示例",
    "protocol": "openai_compatible",
    "endpoint": "https://models.example.test/v1",
    "credentialRef": "workspace-model",
    "enabled": true,
    "models": [
      {
        "modelId": "local.a",
        "name": "Local A",
        "remoteName": "local-a",
        "enabled": true
      }
    ]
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
  "version": 3,
  "affectedSlots": [],
  "affectedTaskIds": [],
  "alternatives": [
    {
      "providerId": "prov-local",
      "modelId": "local.a",
      "label": "Local A",
      "available": true,
      "reason": null
    }
  ],
  "blockingReasons": []
}
```

</details>


<a id="set-04"></a>

## SET-04　添加服务商

`POST /api/settings/providers`　REST · JSON　`createProvider`

使用前端生成的新服务商和模型稳定编号，保留其他分配。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Provider`](schemas.md#provider)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| body | `name` | `string` | 是 | 1–80 字符 | 服务商名称，全局唯一 |
| body | `protocol` | `string` | 是 | `openai_compatible` / `openai_responses` / `anthropic_messages` / `ollama` | 请求协议类型 |
| body | `endpoint` | `uri` | 是 | 1–512 字符，`^https?://[^?#@]+$` | HTTP(S) 基础地址，不带账号、查询串或片段 |
| body | `credentialRef` | `string` 或 `null` | 是 | 1–128 字符 | 已有模型凭据的引用名，无需配置时为 null |
| body | `enabled` | `boolean` | 是 | — | 是否启用服务商 |
| body | `models` | 数组〈[`ProviderModel`](schemas.md#providermodel)〉 | 是 | 至少 1 项 | 完整模型列表，至少一个，移除前先看影响 |

### 成功响应

`201` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STATE_CHANGED` | 重查详情和可用操作，保留未提交内容 |
| 409 | `MODEL_IN_USE` | 重新预览影响并选择可用替代模型 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/settings/providers HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "providerId": "prov-local",
  "name": "本地示例",
  "protocol": "openai_compatible",
  "endpoint": "https://models.example.test/v1",
  "credentialRef": "workspace-model",
  "enabled": true,
  "models": [
    {
      "modelId": "local.a",
      "name": "Local A",
      "remoteName": "local-a",
      "enabled": true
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
  "version": 4,
  "defaultsVersion": 4,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-05"></a>

## SET-05　修改服务商与模型

`PUT /api/settings/providers/{providerId}`　REST · JSON　`saveProvider`

编辑、增删或停用模型，整体停用服务商时一并保存替换方案。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`SaveProvider`](schemas.md#saveprovider)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `provider` | [`Provider`](schemas.md#provider) | 是 | — | 完整服务商和模型清单，编号必须等于路径编号 |
| body | `replacements` | [`Assignments`](schemas.md#assignments) | 否 | — | 存在失效分配时必填，覆盖全部槽位 |

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `MODEL_IN_USE` | 重新预览影响并选择可用替代模型 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/settings/providers/prov-local HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "provider": {
    "providerId": "prov-local",
    "name": "本地示例",
    "protocol": "openai_compatible",
    "endpoint": "https://models.example.test/v1",
    "credentialRef": "workspace-model",
    "enabled": true,
    "models": [
      {
        "modelId": "local.a",
        "name": "Local A",
        "remoteName": "local-a",
        "enabled": true
      }
    ]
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
  "version": 4,
  "defaultsVersion": 4,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-06"></a>

## SET-06　移除服务商

`POST /api/settings/providers/{providerId}/remove`　REST · JSON　`removeProvider`

移除和替换分配一起提交。至少保留一个可用模型，已有任务配置保留原快照。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`RemoveProvider`](schemas.md#removeprovider)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `path` | `providerId` | `string` | 是 | 1–128 字符 | 模型服务商编号 |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `replacements` | [`Assignments`](schemas.md#assignments) | 否 | — | 移除会影响分配时必填，无影响则传空对象作为请求体 |

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 保留当前页面入口，返回列表并刷新 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `MODEL_IN_USE` | 重新预览影响并选择可用替代模型 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/settings/providers/prov-local/remove HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "replacements": {
    "shared": "other.b",
    "pi": "other.b",
    "planner": "other.b",
    "worker": "other.b"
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
  "version": 4,
  "defaultsVersion": 4,
  "providers": [
    {
      "providerId": "other",
      "name": "另一示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "other.b",
          "name": "Local B",
          "remoteName": "local-b",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "other.b",
      "pi": "other.b",
      "planner": "other.b",
      "worker": "other.b"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-07"></a>

## SET-07　保存模型分配与参数

`PUT /api/settings/allocation`　REST · JSON　`saveAllocation`

确认统一模型或按模块分配，应用于后续新任务和显式恢复继承的任务。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Allocation`](schemas.md#allocation)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `mode` | `string` | 是 | `shared` / `separate` | 统一模型或按模块分配 |
| body | `assignment` | [`Assignments`](schemas.md#assignments) | 是 | — | 保留非当前模式的备用方案 |
| body | `options` | [`Parameters`](schemas.md#parameters) | 是 | — | 按分配槽记录模型参数 |

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `MODEL_IN_USE` | 重新预览影响并选择可用替代模型 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/settings/allocation HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "mode": "shared",
  "assignment": {
    "shared": "local.a",
    "pi": "local.a",
    "planner": "local.a",
    "worker": "local.a"
  },
  "options": {
    "shared": {
      "temperature": 0.3,
      "maxTokens": 4096
    },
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
  "version": 4,
  "defaultsVersion": 4,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-08"></a>

## SET-08　更新新任务默认预算

`PUT /api/settings/defaults`　REST · JSON　`saveDefaults`

同时保存并行数、轮次与调用上限，已有任务保持原预算。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Budget`](schemas.md#budget)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `workers` | `integer` | 是 | 1–8 | 并行 Worker 上限 |
| body | `turns` | `integer` | 是 | 3–1000 | 可用轮次 |
| body | `calls` | `integer` | 是 | 1–10000 | 调用次数上限 |

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/settings/defaults HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "workers": 3,
  "turns": 40,
  "calls": 100
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "version": 4,
  "defaultsVersion": 4,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-09"></a>

## SET-09　更新界面与通知偏好

`PUT /api/settings/preferences`　REST · JSON　`savePreferences`

保存启动页、动效、对话快捷键和提醒选项，不影响任务配置版本。

### 请求参数

请求体必填，使用 `application/json`，结构见 [`Preferences`](schemas.md#preferences)。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |
| body | `start` | `string` | 是 | `dash` / `sessions` / `tasks` / `access` / `reviews` / `library` / `issues` / `wiki` / `reports` / `settings` | 启动时显示的一级页面 |
| body | `motion` | `boolean` | 是 | — | 界面动效 |
| body | `chatOpen` | `boolean` | 是 | — | 宽屏默认展开对话 |
| body | `recents` | `boolean` | 是 | — | 显示最近访问 |
| body | `shortcut` | `string` | 是 | `enter` / `ctrl` | Enter 或 Ctrl/Command + Enter 发送 |
| body | `notifyReview` | `boolean` | 是 | — | 待审批通知 |
| body | `notifyIssue` | `boolean` | 是 | — | 发现复核通知 |
| body | `notifyExpiry` | `boolean` | 是 | — | 业务授权剩余 7 日内提醒 |
| body | `badge` | `boolean` | 是 | — | 显示未读角标 |

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
PUT /api/settings/preferences HTTP/1.1
Host: ui.example.test
Accept: application/json
Idempotency-Key: submit-709
If-Match: "3"
Content-Type: application/json

{
  "start": "dash",
  "motion": true,
  "chatOpen": true,
  "recents": true,
  "shortcut": "enter",
  "notifyReview": true,
  "notifyIssue": true,
  "notifyExpiry": true,
  "badge": true
}
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
X-Event-Cursor: evt-108
X-Synced-At: 2026-12-26T14:35:00+08:00

{
  "version": 4,
  "defaultsVersion": 3,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-10"></a>

## SET-10　恢复初始设置

`POST /api/settings/reset`　REST · JSON　`resetSettings`

确认影响后重置服务商、分配、参数、预算及偏好，保留任务、对话和知识文档。

### 请求参数

无请求体。

| 位置 | 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- | --- |
| `header` | `Idempotency-Key` | `string` | 是 | 1–128 字符 | 同一次操作的唯一键，重查后重试沿用 |
| `header` | `If-Match` | `string` | 是 | 非空 | 已读取的资源版本，十进制整数加双引号 |

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 409 | `IDEMPOTENCY_CONFLICT` | 核对首次提交结果，修改内容后使用新键 |
| 409 | `MODEL_IN_USE` | 重新预览影响并选择可用替代模型 |
| 412 | `VERSION_CONFLICT` | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 422 | `VALIDATION_FAILED` | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
POST /api/settings/reset HTTP/1.1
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
  "version": 4,
  "defaultsVersion": 4,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>


<a id="set-11"></a>

## SET-11　导出设置副本

`GET /api/settings/export`　文件下载　`exportSettings`

导出当前配置 JSON，模型凭据仅保留引用名。

### 请求参数

无路径、查询、业务请求头或请求体参数。

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | 数组〈[`Provider`](schemas.md#provider)〉 | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `date-time` | 是 | — | 保存时间 |

### 错误与页面处理

| HTTP | 错误码 | 客户端处理 |
| --- | --- | --- |
| 400 | `BAD_REQUEST` | 修正参数或清空分页游标后重新加载 |
| 503 | `UNAVAILABLE` | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

<details><summary>展开请求与成功响应示例</summary>

```http
GET /api/settings/export HTTP/1.1
Host: ui.example.test
Accept: application/json
```

```http
HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req-7
Content-Disposition: attachment; filename="export.json"

{
  "version": 3,
  "defaultsVersion": 3,
  "providers": [
    {
      "providerId": "prov-local",
      "name": "本地示例",
      "protocol": "openai_compatible",
      "endpoint": "https://models.example.test/v1",
      "credentialRef": "workspace-model",
      "enabled": true,
      "models": [
        {
          "modelId": "local.a",
          "name": "Local A",
          "remoteName": "local-a",
          "enabled": true
        }
      ]
    }
  ],
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local.a",
      "pi": "local.a",
      "planner": "local.a",
      "worker": "local.a"
    },
    "options": {
      "shared": {
        "temperature": 0.3,
        "maxTokens": 4096
      },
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
    }
  },
  "defaults": {
    "workers": 3,
    "turns": 40,
    "calls": 100
  },
  "preferences": {
    "start": "dash",
    "motion": true,
    "chatOpen": true,
    "recents": true,
    "shortcut": "enter",
    "notifyReview": true,
    "notifyIssue": true,
    "notifyExpiry": true,
    "badge": true
  },
  "updatedAt": "2026-12-26T14:35:00+08:00"
}
```

</details>

