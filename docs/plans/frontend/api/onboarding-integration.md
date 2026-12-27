# 首次安装 · 模型配置引导接口与前端开发清单

**版本 `0.8.0-onboarding.1`，契约见 [openapi.onboarding.yaml](openapi.onboarding.yaml)。**

> 后续 `0.9.0-model-setup.1` 补了真实 API Key 保存和模型列表探测，见 [model-setup-integration.md](model-setup-integration.md)。

本次只新增 2 个操作（`x-interface-id` 为 `SET-14` / `SET-15`），累计 91 个：

| 方法 | 路径 | 用途 | 成功响应 |
|---|---|---|---|
| `GET` | `/api/setup/status` | 进入应用前判断是否还需要模型初始化 | `200 SetupStatus` |
| `POST` | `/api/setup/complete` | 首次安装时原子保存首个模型服务商、模型分配、默认预算和可选偏好 | `200 Settings` |

`SetupStatus`：

```json
{
  "needsSetup": true,
  "settingsVersion": 1,
  "defaultsVersion": 1,
  "providerCount": 0,
  "availableModelCount": 0,
  "defaults": { "workers": 3, "turns": 15, "calls": 70 },
  "steps": [
    { "key": "provider", "title": "配置模型服务商", "done": false },
    { "key": "allocation", "title": "分配任务模型", "done": false }
  ]
}
```

- `needsSetup=false`：当前设置里已有可用的模型分配，不需要显示 onboarding，直接进入主应用。
- `needsSetup=true`：首次安装或当前设置没有可用模型，显示引导。它按实时设置计算，不依赖易失的浏览器状态。
- `settingsVersion`：提交 `POST /api/setup/complete` 时 `If-Match` 要用 `"<settingsVersion>"`（值必须带双引号）。`defaults` 可直接作为预算表单的初始值。
- `steps[].title` 是中文展示标题，可直接展示；`steps[].done` 可用于步骤/完成状态。

## `POST /api/setup/complete` 请求

Headers：`If-Match: "<settingsVersion>"`、`Idempotency-Key: <1–128 字符>`（都必填）。
Body（`SetupCompletion`，`additionalProperties:false`）：

```json
{
  "provider": {
    "providerId": "local-gateway",
    "name": "本地网关",
    "protocol": "openai_compatible",
    "endpoint": "http://127.0.0.1:3425/v1",
    "credentialRef": "local-lab-gateway",
    "enabled": true,
    "models": [
      { "modelId": "auto/deepseek-v4.1-flash", "name": "DeepSeek V4.1 Flash", "remoteName": "auto/deepseek-v4.1-flash", "enabled": true }
    ]
  },
  "allocation": {
    "mode": "shared",
    "assignment": {
      "shared": "local-gateway/auto/deepseek-v4.1-flash",
      "pi": "local-gateway/auto/deepseek-v4.1-flash",
      "planner": "local-gateway/auto/deepseek-v4.1-flash",
      "worker": "local-gateway/auto/deepseek-v4.1-flash"
    },
    "options": {
      "shared": { "temperature": 0.3, "maxTokens": 4096 },
      "pi": { "temperature": 0.3, "maxTokens": 4096 },
      "planner": { "temperature": 0.3, "maxTokens": 4096 },
      "worker": { "temperature": 0.3, "maxTokens": 4096 }
    }
  },
  "defaults": { "workers": 3, "turns": 15, "calls": 70 }
}
```

- `provider` 的所有必填字段见 `Provider` schema：`providerId/name/protocol/endpoint/credentialRef/enabled/models`；`credentialRef` 可为 `null`，**只填引用名，不要把真实 API key 填入**。
- `allocation.assignment` 的模型值必须是 **`providerId/modelId` 复合键**（例如 `local-gateway/auto/deepseek-v4.1-flash`），不是单独的 `modelId`。即使 `mode:'shared'`，当前实现也要求四个槽位的值都有效；最省事的是四槽都填同一个有效复合键。
- `options` 的 `temperature` 0–1、`maxTokens` 128–131072；`defaults` 的 `workers` 1–8、`turns` 3–1000、`calls` 1–10000。可直接用 `SetupStatus.defaults` 和常用参数默认值预填。
- `preferences` 可选；不传保持当前偏好。

成功返回 `200 Settings`（完整设置，`version` 和 `defaultsVersion` 已递增）。之后 `GET /api/setup/status` 的 `needsSetup` 应为 `false`。

## 前端需要开发什么

### 1. 启动门禁

应用挂载后先调用 `GET /api/setup/status`（在渲染主导航之前）：

- `needsSetup=false` → 正常进入现有页面。
- `needsSetup=true` → 进入新的引导页面/全屏步骤页，不能只靠浏览器本地标记判断；必须由服务端状态决定。
- 加载失败（503）→ 显示重试；在状态未确认前，不要用猜测的默认值创建任务。
- 引导不是一次性弹窗文案：刷新或换设备都要读取同一个服务端状态。

建议做一个独立的 `SetupPage`（路由如 `#/setup`）：可展示 `steps` 进度，第一步填写模型服务商，第二步确认模型分配与默认预算，提交成功后清理查询缓存并进入工作台。

### 2. 初始化表单

在第一屏提供：

1. **模型服务商**
   - 服务商编号 `providerId`（可用 `local-gateway` 或前端生成安全 slug）；
   - 名称 `name`；协议 `protocol`（`openai_compatible / openai_responses / anthropic_messages / ollama`）；
   - 接口地址 `endpoint`（`http(s)://...`，不能带 query/fragment/userinfo）；
   - `credentialRef`（可留空为 `null`；只填引用名，不填真实 key）；
   - 至少一个模型：`modelId`、`name`、`remoteName`、`enabled:true`。
2. **模型分配**
   - 用上面的 `providerId/modelId` 复合键；默认“统一模型”时四槽全部填同一复合键；选择“按模块分配”时允许 Pi/Planner/Worker 各选一个模型。
   - 温度 `temperature` 与 `maxTokens` 可先用 `SetupStatus.defaults` 旁的默认值 `0.3 / 4096`。
3. **默认预算**：用 `SetupStatus.defaults` 预填，可让用户修改。
4. （可选）偏好可折叠或跳过；首版 onboarding 可以不传 `preferences`，保持默认。

表单提交前做本地必填/范围校验；最终以服务端 422 的 `fields[]` 映射回表单。

### 3. 提交、幂等与异常

```ts
const state = await getSetupStatus();
const body: SetupCompletion = { provider, allocation, defaults };
await api.POST('/setup/complete', {
  body,
  headers: { 'If-Match': `"${state.settingsVersion}"`, 'Idempotency-Key': key },
});
```

- 请求使用一个生成的 `Idempotency-Key`（1–128 字符）。网络失败/超时重试时保留同一个键与同样的 body；成功后不重发。
- 成功后用响应 `Settings` 更新本地设置，然后重新 `GET /setup/status`，应为 `needsSetup:false`，再去工作台。
- `412 VERSION_CONFLICT`：说明设置版本变了。重新拉取 `SetupStatus`，把 `If-Match` 更新为新 `settingsVersion` 后重试（没有成功记录时可沿用原 key）；不要保留旧版本。
- `409 STATE_CHANGED`：引导已别处完成（或已初始化），重新查 status，`needsSetup:false` 就直接进入主应用。
- `422 VALIDATION_FAILED`：按 `fields[].field` 显示字段错误。最常见的是模型未启用、分配用了裸 `modelId` 而不是 `providerId/modelId`、模型不存在、预算越界。
- `400`（缺 `If-Match`/`Idempotency-Key`、格式错）或 `503`：展示可重试错误，保留表单内容。
- 完成后再次调用 `POST /setup/complete` 会得到 `409 STATE_CHANGED`，这是预期行为；后续修改模型请用现有 `SET-02～SET-11` 的设置接口。

### 4. 模拟模式与后续设置

- 若前端仍保留 MSW 模拟模式，应同步模拟 `GET /api/setup/status` 与 `POST /api/setup/complete`；说明「无需后端也能体验首次引导」时，模拟状态要能在刷新后保持。真实模式使用上面的接口。
- 引导完成后，现有「系统设置 → 模型服务商/模型分配/任务默认值」就是后续修改入口，不需要再经过 setup 接口。
- 引导与「全局自动审批」是两个独立设置：onboarding 不改变 `autoApprove`，不要把两者绑在同一按钮。

## 前端验收清单

- 空模型配置首次打开 → 显示引导，`needsSetup=true`、步骤未完成；
- 提交有效服务商/分配/预算 → 200 Settings；刷新后不再显示引导；
- `GET /setup/status` 的 `needsSetup=false` 时直接进入主应用；
- 重复点击提交使用同一 key，不创建重复服务商；网络恢复后能安全重试；
- 版本过期 412 后重读再提交成功；
- 缺 `If-Match`/`Idempotency-Key`、裸 modelId、无可用模型时能正确提示；
- 已配置的旧工作区升级后不会被引导挡住。
