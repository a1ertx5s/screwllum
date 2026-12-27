# Web 操作与导出接口 · 前端对接与调试

**状态：后端已接入 server，可联调。** 契约版本 `0.5.0-ops.1`，在
`0.4.0-results.1` 的 45 个操作上新增 5 个，共 **50 个 HTTP 操作**。契约见
[openapi.ops.yaml](openapi.ops.yaml)，开发方案见
[web-mvp3-operations-plan.md](../../web-mvp3-operations-plan.md)。

本文件按逐接口清单列出新增的 5 个操作：**接口是干什么的 → 协议 → 请求 → 需要什么参数 → 成功响应**。
15 个结果接口及通用说明见 [results-integration.md](results-integration.md)。事件仍为 22 MUST + 8 RESERVED，**不新增事件类型**。

## 1. 连接与通用变化

- 基础地址与结果接口相同：`http://127.0.0.1:3840`，前缀 `/api`；调试建议隔离 home 与端口：

```bash
pnpm build
node apps/server/dist/src/index.js --home /tmp/screwllum-ops-debug --port 3851
export BASE=http://127.0.0.1:3851
```

- JSON 成功响应带 `X-Request-Id`、`X-Event-Cursor`、`X-Synced-At`；3 个导出与下载相同，只保证 `X-Request-Id`、`Content-Disposition`，没有 `X-Event-Cursor`。
- `Task.actions` 现在多了 `configure`：**只有 `draft` 和 `paused` 的 Task 的 actions 包含 `configure`**（示例：draft 为 `["start","configure"]`，paused 为 `["resume","end","configure"]`）；active、closing 和终态没有。请以 `task.actions.includes('configure')` 控制 TSK-10 入口，不要自行按状态猜。
- `fields[].field`、`currentVersion`、`Problem` 形状沿用 [results-integration.md](results-integration.md) 的 §4。

## 2. 接口清单（逐接口）

### TSK-10 · 调整或恢复任务配置

- **接口是干什么的**：修改未开始或已暂停任务的后续配置（模型、模型参数、预算），或恢复为当前工作空间默认配置；只影响后续轮次，不重置已用预算。
- **协议**：REST · JSON（HTTP `PUT`）
- **请求**：`PUT /api/tasks/{taskId}/config`；请求体为 JSON `TaskConfigChange`。
- **需要什么参数**：
  - Path：`taskId`（必填，1–128 字符）——任务编号。
  - Header：`If-Match`（必填，带双引号的正整数，例如 `"3"`，等于 GET 任务返回的 `task.version`）；`Idempotency-Key`（必填，1–128 字符）。
  - Body（JSON，`TaskConfigChange`，`additionalProperties:false`）：
    - `mode`（必填）：`custom` 表示覆盖；`inherit` 表示重新采用**当前默认值**。
    - `defaultsVersion`（必填，整数 ≥ 1）：确认时的默认配置版本；须等于当前 task `config.defaultsVersion` / settings 默认版本。
    - `overrides`：`mode=custom` 时**必填**，`mode=inherit` 时**禁传**。
      - `overrides.models`（选填，至少一项）：`{pi?, planner?, worker?}`，每个值为 1–128 字符的模型编号。
      - `overrides.budget`（选填，至少一项）：`{workers? 1–8, turns? 3–1000, calls? 1–10000}`，整数。
      - `overrides.parameters`（选填）：完整的 `{pi, planner, worker}` 三组 `{temperature: 0–1, maxTokens: 128–131072}`，三项都必须给出。
  - Query：无。
- **成功响应**：`200 TaskDetail`（完整任务快照）。
  - `task.version` 加 1；`task.actions` 仍由状态决定（draft/paused 含 `configure`）。`config.source` 在 custom 时为 `custom`，继承时为 `inherited`；`config.budget`、`config.models`、`config.parameters`、`config.modelSnapshots`、`config.unavailableModelIds` 为生效值。
  - 任务预算版本随之递增，通过 `GET /api/tasks/{taskId}/execution` 的 `budget.version` 可见；`budget.usedTurns` / `budget.usedCalls` 保持不变。新 `turns` 或 `calls` 不得低于已用量，否则 `422 VALIDATION_FAILED`。
  - 会追加 `task.config-changed` 活动，并发出已有的 `task.updated` 与 `budget.updated` 事件；前端可以按现有 SSE 合并规则刷新详情/预算。
- **主要错误**：缺 `If-Match` 或格式错 400；`If-Match` 旧 412 `VERSION_CONFLICT`（带 `currentVersion`）；active/closing/终态 409 `STATE_CHANGED`；`defaultsVersion` 不匹配 409 `STALE_OPTIONS`；模型不可用或预算越界 422 `VALIDATION_FAILED`；同 `Idempotency-Key` 不同内容 409 `IDEMPOTENCY_CONFLICT`；task 不存在 404。

例：

```http
PUT /api/tasks/TSK-0001/config
If-Match: "1"
Idempotency-Key: config-20261227-01
Content-Type: application/json

{
  "mode": "custom",
  "defaultsVersion": 1,
  "overrides": { "budget": { "workers": 4, "turns": 20 } }
}
```

### EVD-05 · 收藏或取消收藏

- **接口是干什么的**：把一条证据的收藏状态设为指定值（true 收藏，false 取消收藏）；之后 EVD-01/06 的 `starred` 筛选会返回真实结果。
- **协议**：REST · JSON（HTTP `PUT`）
- **请求**：`PUT /api/evidence/{evidenceId}/bookmark`；请求体为 JSON `Bookmark`。
- **需要什么参数**：
  - Path：`evidenceId`（必填，1–128 字符）——证据编号。
  - Header：`If-Match`（必填，带双引号的正整数，等于 GET evidence 返回的 `version`）；`Idempotency-Key`（必填，1–128 字符）。
  - Body（JSON）：`{ "starred": true }` 或 `{ "starred": false }`（必填布尔值，`additionalProperties:false`）。
  - Query：无。
- **成功响应**：`200 Evidence`，`starred` 为目标值、`version` 在状态真的变化时加 1。若已是目标状态，返回 200 且**不**加版本；重复提交同 `Idempotency-Key` 会重放第一次响应，同 key 不同 body 为 409 `IDEMPOTENCY_CONFLICT`。
- **主要错误**：缺/格式错 `If-Match` 400；旧 `version` 412 `VERSION_CONFLICT`（带 `currentVersion`）；证据不存在 404；body 非法 422；状态改变会追加一条 `activity.created`（kind=evidence，可继续用原 SSE）。
- **注意**：`Evidence.version` 初始为 1；收藏后旧值不再可用于下次 `If-Match`。收藏不会改 `Evidence.state`、`file` 或 `findingIds`。

### EVD-06 · 导出证据清单

- **接口是干什么的**：按与 EVD-01 相同的筛选导出**所有**命中的证据元数据清单（不生成文件内容，只 JSON 数组）。
- **协议**：REST · JSON 文件下载（HTTP `GET`）
- **请求**：`GET /api/evidence/export`；无请求体。
- **需要什么参数**：
  - Query（全部选填）：`query`（1–120 字符）、`taskId`（1–128）、`nodeId`（1–128）、`findingId`（1–128）、`starred`（布尔）、`type`（`snapshot|document|log|structured`）、`linked`（布尔）、`from`、`to`（`YYYY-MM-DD`，含当天；`to` 不得早于 `from`）。
  - **没有 `limit` / `cursor`**；传了属于未知 query，400 `BAD_REQUEST`。
- **成功响应**：`200`，Content-Type `application/json`，响应体是 `Evidence[]`（普通数组，**不是** `EvidencePage` envelope），已按列表相同顺序排列；`Content-Disposition` 为附件（默认文件名 `evidence-export.json`）。筛选与 EVD-01 的语义一致：`linked`、`findingId`、`starred`、日期等都同样生效。
- **错误**：筛选值非法 400；内部异常 503 `UNAVAILABLE`。不存在的筛选值只返回空数组（200）。

### FND-04 · 导出发现

- **接口是干什么的**：按与 FND-01 相同的筛选导出**所有**命中的 finding（含证据编号与复核历史），不受列表分页影响。
- **协议**：REST · JSON 文件下载（HTTP `GET`）
- **请求**：`GET /api/findings/export`；无请求体。
- **需要什么参数**：
  - Query（全部选填）：`query`（1–120 字符）、`taskId`（1–128）、`evidenceId`（1–128）、`severity`（`info|low|medium|high|critical`）、`status`（`candidate|verified|rejected`）、`from`、`to`（`YYYY-MM-DD`，含当天；`to` 不得早于 `from`）。
  - **没有 `limit` / `cursor`**；传了返回 400。
- **成功响应**：`200`，Content-Type `application/json`，响应体是 `Finding[]`（不是 `FindingPage`，没有 `counts`/`nextCursor`）；每个元素含 `findingId/.../history/staleReportIds`，`history` 最新在前；`Content-Disposition` 默认文件名 `findings-export.json`。
- **错误**：非法枚举/日期 400；503。

### APR-04 · 导出审批记录

- **接口是干什么的**：按审批列表相同的筛选导出所有命中记录及已生效意见，忽略未提交草稿。
- **协议**：REST · JSON 文件下载（HTTP `GET`）
- **请求**：`GET /api/approvals/export`；无请求体。
- **需要什么参数**：
  - Query（全部选填）：`query`（1–120 字符）、`taskId`（1–128）、`sessionId`（1–128）、`nodeId`（1–128）、`engagementId`（1–128）、`status`（`pending|approved|denied|expired|cancelled`）、`from`、`to`（`YYYY-MM-DD`，含当天；`to` 不得早于 `from`）。
  - **没有 `limit` / `cursor`**；传了返回 400。
- **成功响应**：`200`，Content-Type `application/json`，响应体是 `Approval[]`（与 APR-01 的列表元素同形，包括 `serverTime`）；`Content-Disposition` 默认文件名 `approvals-export.json`。
- **注意**：`serverTime` 会随请求时间变化；比较导出与列表时不要把它当稳定字段。审批 `status` 过滤按状态精确筛选。

## 3. 快速联调

```bash
BASE=http://127.0.0.1:3851
TASK=task_xxx
EVIDENCE=ev_xxx
FINDING=f_xxx

# TSK-10（If-Match 取 GET task 的 task.version）
curl -sS -X PUT "$BASE/api/tasks/$TASK/config" \
  -H 'If-Match: "1"' -H 'Idempotency-Key: config-demo-1' -H 'Content-Type: application/json' \
  --data '{"mode":"custom","defaultsVersion":1,"overrides":{"budget":{"workers":4}}}'

# EVD-05（If-Match 取 GET evidence 的 version）
curl -sS -X PUT "$BASE/api/evidence/$EVIDENCE/bookmark" \
  -H 'If-Match: "1"' -H 'Idempotency-Key: star-demo-1' -H 'Content-Type: application/json' \
  --data '{"starred":true}'

# 三个导出：响应体是数组，不是 Page
curl -sS -D - "$BASE/api/evidence/export?taskId=$TASK&starred=true" -o evidence-export.json
curl -sS -D - "$BASE/api/findings/export?taskId=$TASK&status=candidate" -o findings-export.json
curl -sS -D - "$BASE/api/approvals/export?taskId=$TASK&status=pending" -o approvals-export.json
```

## 4. 本轮未改变的部分

- 不新增事件类型（仍 22 MUST + 8 RESERVED）；TSK-10 用现有 `task.updated` / `budget.updated`，EVD-05 用现有 `activity.created` 触发刷新即可。
- 不新增 `EVD-06`/`FND-04`/`APR-04` 以外导出；不做知识库、设置写入、授权管理或 `EXE-04/06/08`。
- `resources` 的旧 0.4 结果接口字段没有变；本版只新增上述 5 个操作并允许 `Task.actions` 中的 `configure`。
