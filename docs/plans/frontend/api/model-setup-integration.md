# 模型 API Key、模型列表探测与首次初始化交接

**版本 `0.9.0-model-setup.1`**，契约见 [openapi.model-setup.yaml](openapi.model-setup.yaml)。
它是在 `0.8.0-onboarding.1` 的 [首次初始化引导](onboarding-integration.md) 上的增量，共 **93 个 HTTP 操作**。

## 1. 新接口

### SET-16 · `POST /api/settings/providers/models`（探测模型列表）

用途：填写服务地址 `endpoint` 和 API Key 后，由后端去请求该服务的模型列表接口（`<endpoint>/models`，已以 `/models` 结尾则原样使用），返回可直接用于 Provider 的模型列表。**不落库、不创建服务商。**

请求体（`ModelDiscoveryRequest`，`additionalProperties:false`）：

```json
{ "protocol": "openai_compatible", "endpoint": "http://127.0.0.1:3425/v1", "apiKey": "sk-..." }
```

- `protocol` 必填：`openai_compatible | openai_responses | anthropic_messages | ollama`。
- `endpoint` 必填：`http://` 或 `https://` 地址，不能带账号、查询串或片段。
- `apiKey` 选填（1–2048 字符）。传了就使用它；不传时可以传 `providerId`（1–128 字符）复用该服务商已保存的 key。
- 后端使用 `Authorization: Bearer <apiKey>`（`anthropic_messages` 用 `x-api-key` + `anthropic-version: 2023-06-01`）。超时 10 秒。

成功 `200 ModelDiscoveryResult`：

```json
{
  "models": [
    { "modelId": "auto/deepseek-v4.1-flash", "name": "DeepSeek V4.1 Flash", "remoteName": "auto/deepseek-v4.1-flash", "enabled": true }
  ]
}
```

- `models[]` 就是 `ProviderModel`，可直接作为 Provider 表单的模型选项。服务端会去重、按 `modelId` 排序，最多 500 个。
- **响应绝不回显 API Key。** 错误：
  - 400（query 非法）、422 `VALIDATION_FAILED`（body 字段不合法，`fields[]`）；
  - 502 `UPSTREAM_UNAVAILABLE` / `UPSTREAM_ERROR`（连接失败、超时、非 2xx、响应不是 JSON）；`retryable:true`，不改表单，展示“检查地址与 API Key”；
  - 503 `UNAVAILABLE`。

前端在服务商表单的 endpoint + API Key 旁放一个 **「获取模型列表」** 按钮。点击流程：

1. 本地校验 endpoint 非空、协议已选（API Key 可以为空，部分本地网关不需要）；
2. 显示 loading，调用 `POST /api/settings/providers/models`，请求体不要把 `apiKey` 写进 URL、日志、错误文案；
3. 200 后弹出/下拉列出 `models`，让用户勾选一个或多个；把选中项原样放进 Provider 的 `models`；
4. 422/502 显示可重试错误，保留已填的 key 和 URL；用户改完再点。

### SET-17 · `PUT /api/settings/providers/{providerId}/credential`（保存 API Key）

用于保存/替换**已存在服务商**的真实 API Key，服务端写入 `<home>/pi/models.json`（权限 0600），Pi 运行时下次调用即使用。密钥不会进入 `Settings` 响应、`settings_snapshot_json` 或日志。

请求：

```http
PUT /api/settings/providers/local-gateway/credential
If-Match: "2"
Idempotency-Key: credential-20261227-01
Content-Type: application/json

{ "apiKey": "sk-..." }
```

- `providerId` path 必须已经存在于设置中，否则 404。
- Headers 都必填；`If-Match` 是当前 `GET /api/settings` 的 `version`，带双引号。错误：400、409 `IDEMPOTENCY_CONFLICT`、412 `VERSION_CONFLICT`（带 `currentVersion`）、422、503。
- 成功 `200 Settings`。`Settings.providers[].credentialRef` 会变为 **`pi:<providerId>`**，用它判断“已保存凭据”；**响应不会包含密钥**。
- 幂等重放返回原 Settings；同 key 不同 key 内容 409；成功会令 `settings.version` 加 1（不改 `defaultsVersion`）。设置页保存后要用响应重新替换设置缓存。
- 目前没有删除凭据的接口；在 UI 上不要展示保存后的明文。

### SET-15 的增量：`SetupCompletion.apiKey`（选填）

`POST /api/setup/complete` 的 body 新增可选 `apiKey`（1–2048 字符）。传了就会在**同一事务**里把它写入 `pi/models.json`，并把 provider 的 `credentialRef` 设为 `pi:<providerId>`；响应 `Settings` 仍然不含密钥。

```json
{
  "provider": { "providerId": "local-gateway", "name": "本地网关", "protocol": "openai_compatible",
    "endpoint": "http://127.0.0.1:3425/v1", "credentialRef": null, "enabled": true,
    "models": [{ "modelId": "auto/deepseek-v4.1-flash", "name": "DeepSeek V4.1 Flash", "remoteName": "auto/deepseek-v4.1-flash", "enabled": true }] },
  "allocation": { "mode": "shared",
    "assignment": { "shared": "local-gateway/auto/deepseek-v4.1-flash", "pi": "local-gateway/auto/deepseek-v4.1-flash", "planner": "local-gateway/auto/deepseek-v4.1-flash", "worker": "local-gateway/auto/deepseek-v4.1-flash" },
    "options": { "shared": { "temperature": 0.3, "maxTokens": 4096 }, "pi": { "temperature": 0.3, "maxTokens": 4096 }, "planner": { "temperature": 0.3, "maxTokens": 4096 }, "worker": { "temperature": 0.3, "maxTokens": 4096 } } },
  "defaults": { "workers": 3, "turns": 15, "calls": 70 },
  "apiKey": "sk-..."
}
```

## 2. 首次初始化推荐前端流程

1. 应用启动 `GET /api/setup/status`，`needsSetup=true` 显示引导。
2. 表单填 service：
   - `providerId`（可用生成的安全 slug）、名称、协议、endpoint、**API Key**；
   - 点击「获取模型列表」→ `POST /api/settings/providers/models`，勾选返回的模型。
   - `credentialRef` 先留空（`null`）——真实 key 不放在 `credentialRef` 里，走下面的 `apiKey` 字段。
3. 选择分配模型（可用一个模型填四槽），确认 default budget（用 `SetupStatus.defaults` 预填）。
4. 一次 `POST /api/setup/complete`：带 `If-Match: "<settingsVersion>"`、`Idempotency-Key`，body 里带 `apiKey`。成功后 `Settings` 的 provider 应有 `credentialRef: "pi:<providerId>"`。
5. 重新 `GET /api/setup/status` 确认为 `needsSetup:false` 后进入工作台。**不要刷新/跳转前丢掉用户填的 key**（提交失败要保留在表单中可重试）。
6. 若不想把 key 放在首次初始化 body 中：可先不带 `apiKey` 完成 setup，再立刻调用 SET-17 保存；但推荐合在一次请求里，避免出现“看起来初始化完了但运行时无 key”。

### 设置页的后续流程

- 新增服务商：先填 endpoint/key，点「获取模型列表」→ 选模型 → `POST /api/settings/providers`（SET-04）创建 → 保存后拿新的 settings.version → `PUT /api/settings/providers/{providerId}/credential`（SET-17）保存 key。也可以创建时先不带 key，随后再调用 SET-17。
- 修改已有服务商：`PUT /api/settings/providers/{providerId}`（SET-05，只改非密钥字段，保留已有 key；如果请求要改 endpoint/model，key 会保留）→ 再调用 SET-17 替换 key。
- 服务商卡片显示「已配置密钥」：用 `settings.providers[].credentialRef === "pi:<providerId>"` 判断；不要尝试从 GET 恢复 key。
- “获取模型列表”按钮在新建和编辑服务商表单都可用；编辑时没有重新输入 key，也可以传 `providerId` 复用已保存的凭据。尚未保存的新表单则必须传 `apiKey`。

## 3. 后端已做且前端不需要做的

- 写 `pi/models.json`：设置写入会把设置里的 provider 同步到 `pi/models.json`，保留模型已有上下文窗口/推理等额外字段；新模型给合理默认（contextWindow 128000，maxTokens 4096，reasoning false，input text）。
- Operator 对话在 session 未显式设置 model 时，会采用当前 settings 的 `shared` 或 `pi` 分配作为模型，所以 onboarding 保存后不用再重启 `--model`。
- 运行中的 Pi Worker 每次启动读取 `pi/models.json`，因此 SET-17 保存 key 后下一次模型调用即生效；不需重启服务。
- `settings.version`：SET-17 成功 +1；`defaultsVersion` 不变。SET-15 成功同时 +1 两个版本并清 `needsSetup`。

## 4. 快速联调

```bash
BASE=http://127.0.0.1:3840
# 1) 探测模型
curl -sS -X POST "$BASE/api/settings/providers/models" -H 'content-type: application/json' \
  --data '{"protocol":"openai_compatible","endpoint":"http://127.0.0.1:3425/v1","apiKey":"sk-demo"}'
# 2) 保存 key（version 来自 GET /api/settings）
curl -sS -X PUT "$BASE/api/settings/providers/local-gateway/credential" \
  -H 'content-type: application/json' -H 'If-Match: "1"' -H 'Idempotency-Key: cred-demo' \
  --data '{"apiKey":"sk-demo"}'
```

## 5. 验收

- 填错误 key：获取模型列表返回 502，UI 保留表单和 key 输入框内容（不能把 key 打印到 console/URL）。
- 成功获取：返回的每个 `ProviderModel` 可被选中，作为 setup 的 `provider.models`。
- 完成 setup 带 apiKey：`GET /api/settings` 的 `providers[].credentialRef === pi:<id>`，响应正文不含 key；`<home>/pi/models.json` 中有 key，权限 0600。
- 不带 apiKey 完成 setup后调用 SET-17：settings.version 更新，key 文件更新，下一轮模型调用有凭据。
- 已保存 key 后再调 SET-16 且省略 apiKey，填已有 `providerId` → 能获取模型列表。
