# Web MVP 3 · 操作与导出闭环开发方案

**状态：后端已完成，可联调；前端尚未接入。**（2026-12-27）

- 接口契约：[openapi.ops.yaml](frontend/api/openapi.ops.yaml)（`0.5.0-ops.1`，50 个 HTTP 操作）
- 前端逐接口清单与调试：[ops-integration.md](frontend/api/ops-integration.md)
- 上一轮结果闭环：[web-mvp2-results-scope.md](web-mvp2-results-scope.md)

## 1. 本批范围

在 0.4.0-results.1 的 45 个操作上新增 5 个，补齐“结果看完之后能操作/能交付”的动作：

| 编号 | 操作 | 目标 |
|---|---|---|
| TSK-10 | `PUT /api/tasks/{taskId}/config` | 未开始或已暂停任务修改模型/参数/预算，或恢复继承 |
| EVD-05 | `PUT /api/evidence/{evidenceId}/bookmark` | 收藏/取消收藏，并让 `starred` 查询真正生效 |
| EVD-06 | `GET /api/evidence/export` | 按 EVD-01 筛选导出所有证据元数据的 JSON 数组 |
| FND-04 | `GET /api/findings/export` | 按 FND-01 筛选导出所有发现（含复核历史）的 JSON 数组 |
| APR-04 | `GET /api/approvals/export` | 按 APR-01 筛选导出所有审批记录 |

参数直接采用 full 文档的完整要求，不裁剪：

- TSK-10：`If-Match`、`Idempotency-Key`、body `TaskConfigChange`（`mode` / `defaultsVersion` / `overrides`）；
- EVD-05：`If-Match`、`Idempotency-Key`、body `Bookmark`；
- 三个导出：与各自列表相同的全部筛选 query，**不带** `limit` / `cursor`，响应是 JSON 数组。

不做：知识库（13）、设置写入（10）、授权管理（5）、`EXE-04/06/08` 单条详情或备注。
不新增事件类型，继续 22 MUST + 8 RESERVED。

## 2. 契约 0.5.0-ops.1

- 以 0.4.0-results.1 为底，加 5 条完整 full path，共 50 个 HTTP 操作；`0.4.0` 文件原样保留，作为上一轮快照。
- **Task.actions 扩展**为 `start|pause|resume|end|configure`：`draft` 返回 `["start","configure"]`，`paused` 返回 `["resume","end","configure"]`；active 仍为 `["pause","end"]`，closing 和终态为空。前端用 `task.actions.includes('configure')` 控制 TSK-10 入口。
- 同步 full 的 `Task`、`ConfigOverrides`，新增 `TaskConfigChange`、`ModelOverrides`、`Bookmark`；TSK-10 需要 `Overrides` 支持 `models` / `budget` / `parameters`（原 0.4 的 ConfigOverrides 只含 budget，不能用来描述本轮完整参数）。
- 旧的 `POST /tasks` 创建请求仍只接受预算覆盖：把 0.4 的旧结构另名为 `BudgetOnlyConfigOverrides` 供 `NewTask.overrides` 引用，未把本轮 TSK-10 的模型/参数扩展带入旧创建接口。
- 0.5 的 `x-mvp.modelOverrides` 与 `x-mvp.modelParameterOverrides` 改为 true。
- 补了 full 中 TSK-10 引用的共享响应 `IDEMPOTENCY_CONFLICT__STALE_OPTIONS__STATE_CHANGED`；TSK-10 成功示例补了 0.4 `TaskDetail` 必填的 `sessionPolicy`。
- 契约测试 `packages/web-api/test/ops-contract.test.ts`：50 个操作、5 个新接口与 full 的方法/参数逐项一致；0.4 已有 45 条 path 与除 `Task`、`ConfigOverrides` 外的 schema 完全相等；所有 `$ref` 可解析，全部 JSON example 通过 0.5 schema。

## 3. 数据与规则

### 3.1 TSK-10

- 仅 `draft` / `paused` 可配置；其它状态 409 `STATE_CHANGED`（带 currentVersion）。`If-Match` 沿用 `task.version = revision + 1`；版本旧 412。
- `defaultsVersion` 必须等于当前 settings 的默认版本，否则 409 `STALE_OPTIONS`。
- `custom`：以当前默认配置为底，`overrides.models` / `budget` / `parameters` 逐项替换，`source='custom'`。`inherit`：直接回到当前默认，`source='inherited'`。
- 模型编号必须能在 settings 的 enabled 模型中找到，否则 422 `VALIDATION_FAILED`。模型快照和 `unavailableModelIds` 按最终 models 重新计算。
- 预算 `turns` / `calls` 不得低于 `budget_accounts.used_value`，否则 422；更新只改 `limit_value`，不重置已用量（已用/预留字段保留）。还会按会话 `budgetEnvelope` 的上限做 422 检查。
- 成功后：`tasks.config_json` 更新；`tasks.revision +1`；`tasks.budget_version +1`；`budget_accounts` 两个限额更新；`chat_task_budgets` / `chat_sessions.budget_state_json` 的分配通过新的 `setTaskBudgetAllocation` 对齐并保留 `topups`；`ensureNodes` 为增加的 workers 补节点（**不删除**已有 worker 节点，历史记录不丢）；追加 `task.config-changed` 活动，并发出既有 `task.updated`、`budget.updated`。
- `Idempotency-Key` 复用 `screwIdempotency`：同 key 同 hash 重放，不同 hash 409。

### 3.2 EVD-05

- 迁移 v16：`evidence.starred INTEGER NOT NULL DEFAULT 0`、`evidence.version INTEGER NOT NULL DEFAULT 1`，并加 `evidence(starred)` 索引；`EvidenceView` 改读持久值（原来的 `starred:false`/`version:1` 常量移除）。
- EVD-01/06 的 `starred` 过滤改走列。收藏/取消：`version` 比较；状态真的改变时 `version +1`，追加 `activity.created`（kind=evidence）；已等于目标值则幂等返回当前记录且不加版本。成功后旧 `If-Match` 失效。
- 报告 source digest 的 evidence 行已包含 `starred` 和 `version`：收藏会令旧报告 stale，新报告快照包含当时收藏状态。
- 错误：`If-Match` 缺/格式错 400；旧版本 412 带 `currentVersion`；不存在 404；body 非法 422；同 key 不同内容 409。

### 3.3 三个导出

- EVD-06 与 EVD-01 共用同一个 `evidenceWhere` 过滤构造；FND-04 与 FND-01 共用 `findingWhere`；APR-04 通过 `exportApprovals` 复用审批列表过滤（以 100 条分页向后取尽，不返回分页字段）。
- 导出的 query 白名单与各自列表相同，但**去掉 `limit` 和 `cursor`**；即使数据超过 100 条，也导出全部。返回 `application/json` 的**数组**（不是 `*Page`），带 `Content-Disposition: attachment`（`evidence-export.json` / `findings-export.json` / `approvals-export.json`），不带 `X-Event-Cursor`。
- FND-04 的 `Finding` 包含 `history` 与 `staleReportIds`；APR-04 与 APR-01 一样有随请求变化的 `serverTime`；EVD-06 不含文件字节。

## 4. 文件与测试

- 新契约：`docs/plans/frontend/api/openapi.ops.yaml`
- 新说明：`docs/plans/frontend/api/ops-integration.md`（逐接口清单）、本文件
- 代码：`packages/host/src/web-m4.ts`（`updateTaskConfig`、`exportApprovals`）、`packages/host/src/web-results.ts`（bookmark / export / v16 行字段）、`packages/host/src/store.ts`（v16）、`packages/host/src/web-presenters.ts`（configure action）、`packages/host/src/chat-sessions.ts`（setTaskBudgetAllocation）、`packages/web-api/src/server.ts`（5 路由与 ops validator）、`packages/web-api/src/contract.ts`（0.5 常量）。
- 测试 harness 的运行时 validators 切到 0.5（因为 Task.actions 扩大了合法枚举）；`contract.test.ts` 仍只验证冻结的 0.3.0。
- `packages/web-api/test/web-ops.test.ts`：6 个 case，覆盖 TSK-10 的 400/409/412/422、版本、defaultsVersion、预算已用保护和继承；EVD-05 的版本/幂等/收藏筛选；3 个导出的数组形状、同筛选与完整导出；APR-04 的 pending/approved 过滤和日期过滤。
- `pnpm test`：**130/130 通过**（原 120 + 新 `web-ops` 6 + 新 `ops-contract` 4）；`pnpm build` 通过。
- v16 在 v13 真实 CTF 库的副本上成功升到 v16：76 条 evidence 的 `starred=0`、`version=1`；原库未动。

## 5. 后续

前端接入 5 个接口：按 `task.actions` 显示/隐藏配置入口，按 `config.defaultsVersion`、`If-Match`、`Idempotency-Key` 提交配置；EVD-05 用当前 `Evidence.version`；三个导出直接 `Blob` 下载数组 JSON。之后再做知识库/设置/授权管理批次。
