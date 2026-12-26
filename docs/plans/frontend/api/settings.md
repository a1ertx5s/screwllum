# 设置与模型快照

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

首版只读。`SET-01` 与 `TSK-02` 提供实际配置，禁止在任务创建时覆盖模型或生成参数。`version` 与 `defaultsVersion` 含义不同。

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [SET-01](settings.md#set-01) | 载入系统设置 | `GET /api/settings` | REST | `200` [`Settings`](schemas.md#settings) |

<a id="set-01"></a>

## SET-01　载入系统设置

`GET /api/settings`　REST　`getSettings`

读取服务端模型分配、任务预算与偏好。首版只读，配置写入暂缓。

### 请求参数

[含嵌套字段的参数表](parameters.md#set-01)　无请求体。

无额外参数。

### 成功响应

`200` · `application/json` · [`Settings`](schemas.md#settings)

| 字段 | 类型 | 必填 | 默认或约束 | 含义 |
| --- | --- | --- | --- | --- |
| `version` | `integer` | 是 | ≥ 1 | 资源版本，每次有效变更递增 |
| `defaultsVersion` | `integer` | 是 | ≥ 1 | 仅有效模型或任务默认值改变时递增 |
| `providers` | [`Provider[]`](schemas.md#provider) | 是 | — | 服务商集合 |
| `allocation` | [`Allocation`](schemas.md#allocation) | 是 | — | 当前方案和备用分配 |
| `defaults` | [`Budget`](schemas.md#budget) | 是 | — | 新任务默认预算 |
| `preferences` | [`Preferences`](schemas.md#preferences) | 是 | — | 界面与通知 |
| `updatedAt` | `string (date-time)` | 是 | 正则 "Z$" | 保存时间 |

### 错误响应

统一返回 [Problem](schemas.md#problem)，各错误的附加字段与处理规则见[通用约定](conventions.md)。

| HTTP | code |
| --- | --- |
| 400 | `BAD_REQUEST` |
| 503 | `UNAVAILABLE` |

<details><summary>展开 HTTP 请求与成功响应示例</summary>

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
X-Synced-At: 2026-12-26T06:35:00Z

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
    "turns": 15,
    "calls": 70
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
  "updatedAt": "2026-12-26T06:35:00Z"
}
```

</details>
