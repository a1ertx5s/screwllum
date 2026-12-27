# Web API v0.4.0-results.1 · 结果闭环增量草案

[范围与数据决策](../../web-mvp2-results-scope.md) · [OpenAPI](openapi.results.yaml) ·
[冻结点 0.3.0-mvp.1](openapi.yaml) · [full 历史草案](full/README.md)

**状态：契约草案，未冻结、未接入 server。** 本文件只描述 `0.4.0-results.1` 相对 0.3.0 的增量；所有旧 30 个操作与它们的响应保持不变，事件仍是 22 MUST + 8 RESERVED，本版不新增事件。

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

`x-interface-id` 与 full 文档的编号一致。每个操作的 query 只采用范围文档 §3 列出的子集；未列的 full 过滤参数还没有进这份协议。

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

## 下一步

按范围文档 R1 开始迁移 v14 与共享 DTO 投影，再接三个执行记录列表路由。实现前若调整字段/query，先改本契约与测试，并重跑 contract 测试；不要只改手写 DTO。
