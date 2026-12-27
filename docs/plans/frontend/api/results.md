# Web API v0.4.0-results.1 · 结果闭环增量草案

> 后续增量 `0.5.0-ops.1` 已新增 5 个操作，见 [ops-integration.md](ops-integration.md)。

[范围与数据决策](../../web-mvp2-results-scope.md) · [OpenAPI](openapi.results.yaml) ·
[冻结点 0.3.0-mvp.1](openapi.yaml) · [full 历史草案](full/README.md)

**状态：契约草案，未冻结，已接入 server。** 本文件只描述 `0.4.0-results.1` 相对 0.3.0 的增量；所有旧 30 个操作与它们的响应保持不变，事件仍是 22 MUST + 8 RESERVED，本版不新增事件。

## 新增 15 个操作（30 → 45）

### 执行记录历史 · EXE-03 / 05 / 07

| 编号 | 方法与路径 | 成功响应 |
|---|---|---|
| EXE-03 | `GET /tasks/{taskId}/intents` | `IntentPage` |
| EXE-05 | `GET /tasks/{taskId}/facts` | `FactPage` |
| EXE-07 | `GET /tasks/{taskId}/activity` | `ActivityPage` |

### 证据与发现只读 · EVD-01～04、FND-01～02

| 编号 | 方法与路径 | 成功响应 |
|---|---|---|
| EVD-01 | `GET /evidence` | `EvidencePage` |
| EVD-02 | `GET /evidence/{evidenceId}` | `Evidence` |
| EVD-03 | `GET /evidence/{evidenceId}/preview` | `Preview` |
| EVD-04 | `GET /evidence/{evidenceId}/file` | 文件下载 |
| FND-01 | `GET /findings` | `FindingPage` |
| FND-02 | `GET /findings/{findingId}` | `Finding` |

### 复核与报告 · FND-03、RPT-01～05

| 编号 | 方法与路径 | 成功响应 |
|---|---|---|
| FND-03 | `POST /findings/{findingId}/reviews` | `Finding` |
| RPT-01 | `GET /reports` | `ReportHeadPage` |
| RPT-02 | `POST /tasks/{taskId}/reports` | `202 ReportJob` |
| RPT-03 | `GET /report-jobs/{jobId}` | `ReportJob` |
| RPT-04 | `GET /reports/{reportId}/versions/{version}` | `ReportSnapshot` |
| RPT-05 | `GET /reports/{reportId}/versions/{version}/file` | 文件下载（`format=json|md`） |

`x-interface-id` 与 full 文档的编号一致。本轮直接按 full 文档保留每个操作的全部 query 参数与约束（包括 `nodeId`、`round`、`confidence`、`source`、`linked`、`starred`、`from` / `to` 等），没有截取子集；server 按同一份 contract 校验参数值和枚举。

## 新增的 schema

`IntentPage`、`FactPage`、`ActivityPage`、`EvidencePage`、`FindingPage`、`ReportHeadPage`、`ReportHead`、`ReportSnapshot`、`Section`、`Verdict`，以及下载响应需要的 `FileDisposition` header、`SOURCE_GONE` response。

`Intent`、`Fact`、`Activity`、`Evidence`、`Finding`、`VerdictRecord`、`ReportJob` 等沿用 0.3.0 已有的 schema（字段与 full 相同；时间例子按 0.3.0 统一为 UTC `Z`）。新增 schema 的例子也全部转成 UTC `Z`。

## 契约测试

新增 `packages/web-api/test/results-contract.test.ts`，在 `pnpm test` 内运行：

- `0.4.0-results.1` 共 45 个操作，新增 15 个编号/方法/路径/operationId 与上表一致；
- 0.3.0 的每条路径与每个旧 component schema 与基线逐项相等（没有偷偷改旧响应）；
- 所有 `$ref` 都能解析；
- 全部 JSON request/response 示例（229 个）通过 `0.4.0-results.1` 的 schema 校验，0 失败。

契约常量在 `packages/web-api/src/contract.ts`：`WEB_RESULTS_CONTRACT_VERSION`、`WEB_RESULTS_CONTRACT_RELATIVE_PATH`。这份文件仍是 `x-status: proposed`，server 与前端还没有接入。

## 实现状态

- v14：intent/fact 的 `node_id` / `round`、activity 的 `event_id`、evidence 的 `node_id`、finding_verifications 的 `finding_version`，旧行已回填。
- v14 写入：intent claim、fact/evidence 创建、finding 复核、activity.created 均写入对应持久字段；M5 的 intent/fact 事件与列表共用 DTO 投影。
- v15：`reports` / `report_versions` / `report_jobs`；报告快照与 Markdown 冻结在版本中。
- 15 个路由已接到 `WebApiPlugin`；报告生成异步执行，`POST` 返回 `202 ReportJob`，前端通过 `GET /report-jobs/{jobId}` 轮询直到 `succeeded`。
- 集成测试：`packages/web-api/test/web-results.test.ts`，覆盖 15 个操作、筛选、游标、Preview/下载、If-Match、幂等、报告版本与 stale 计算。
- 全量 `pnpm test`：120 个测试通过（含新增 6 个 case）。

前端对接与 cURL 调试说明见 [results-integration.md](results-integration.md)。开发方案见
[web-mvp2-results-implementation.md](../../web-mvp2-results-implementation.md)。
