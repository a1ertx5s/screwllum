# Web MVP 2 结果闭环 · 15 接口开发方案与实现记录

**状态：后端已完成，可直接联调；前端尚未接入。**（2026-12-27）

- 范围：[web-mvp2-results-scope.md](web-mvp2-results-scope.md)
- 契约：[openapi.results.yaml](frontend/api/openapi.results.yaml)（`0.4.0-results.1`）
- 前端对接/调试：[results-integration.md](frontend/api/results-integration.md)

## 1. 目标

在不改动冻结的 `0.3.0-mvp.1` 30 个操作的前提下，交付 15 个结果闭环接口，按
**M6.1 执行记录历史 → M6.2 证据/发现只读 → M6.3 复核与报告** 上线：

| 组 | 操作 |
|---|---|
| 执行记录 | EXE-03 `GET /tasks/{taskId}/intents`、EXE-05 `GET /tasks/{taskId}/facts`、EXE-07 `GET /tasks/{taskId}/activity` |
| 证据 | EVD-01 `GET /evidence`、EVD-02 `GET /evidence/{evidenceId}`、EVD-03 `GET /evidence/{evidenceId}/preview`、EVD-04 `GET /evidence/{evidenceId}/file` |
| 发现 | FND-01 `GET /findings`、FND-02 `GET /findings/{findingId}`、FND-03 `POST /findings/{findingId}/reviews` |
| 报告 | RPT-01 `GET /reports`、RPT-02 `POST /tasks/{taskId}/reports`、RPT-03 `GET /report-jobs/{jobId}`、RPT-04 `GET /reports/{reportId}/versions/{version}`、RPT-05 `GET /reports/{reportId}/versions/{version}/file` |

**参数口径**：用户已确认直接对照初始 API 文档（`full/`）的**全部参数要求**，不截子集。
新增 15 个操作保留 full 的 path、全部 query、`If-Match`、`Idempotency-Key`、`format`
要求及其枚举/日期/长度/分页约束。server 对新请求体用 `0.4.0-results.1` 的 validator 校验。

## 2. 存储与迁移

### v14 `result_history_projections`

- `intents` 加 `node_id TEXT`、`round INTEGER NOT NULL DEFAULT 1`
- `facts` 加 `node_id TEXT`、`round INTEGER NOT NULL DEFAULT 1`
- `activity` 加 `event_id TEXT`
- `evidence` 加 `node_id TEXT`
- `finding_verifications` 加 `finding_version INTEGER`
- 加 `(task_id,status)` / `(task_id,confidence)` / `(task_id,occurred_at)` 索引
- 旧行回填：
  - intent/fact 优先取 events 最新 `intent.updated` / `fact.created` 的 `nodeId` / `round`，否则 `node-planner` / `task_runtime.planner_round` / 1；
  - evidence 由 `metadata.intentId` 关联 intent 的 node，缺失回退 `node-planner`；
  - activity 同任务、同 occurredAt、同摘要匹配 `activity.created` 的 eventId；无匹配读侧回退 `act_<id>`；
  - verification 回填 finding 当前 revision，缺失回退 1。

新写入：`createIntent` 写 planner 与当前 round；claim 时写 `node-<worker>`，finish 后仍保留
node_id（不从 `claimed_by` 现算）；`recordFact` 复制 intent 的 node/round；证据 metadata 带
intentId 时写 node；`verifyFinding` 写本次 revision；`appendActivity` 在同一事务内拿
`activity.created` 的 eventId 并回写 `activity.event_id`。

### v15 `result_reports_and_versions`

```text
reports            (id PK, task_id UNIQUE, created_at)
report_versions    (report_id, version, generated_at, as_of, source_digest, snapshot_json, markdown, PK(report_id,version))
report_jobs        (id PK, task_id, report_id, status, version, previous_version, retryable, reason, created_at, updated_at)
```

- 任务首次生成时建稳定 `reportId`；每个成功作业追加一个 version，旧版本不可覆盖。
- `ReportSnapshot` 冻结：`task`（当前 TaskView）、`engagement`（task 的
  engagement_snapshot）、`sections`（任务概况/安全发现/证据）、`approvals`、`findings`、
  `evidence`、`formats: ['json','md']`。
- `source_digest` 对 task、findings、verifications、evidence、approvals 的原始行取
  SHA-256。RPT-01 的 `stale = latest.source_digest !== 当前 digest`。复核或新证据后
  `stale=true`，`Finding.staleReportIds` 返回该报告编号；成功生成新版本后复原。
- `POST /reports` 返回 202；同 task 有 queued/running 时返回该作业，不再开第二个。
  `setImmediate` 执行 queued → running → succeeded/failed。失败 `retryable=true`，
  `reason` 可展示；构造 WebResultsService 时把重启遗留的 queued/running 标为 failed，
  不留下永久 running。
- 本轮**不提升** RESERVED 事件：没有 `report.updated` 推送，前端应轮询 RPT-03。

## 3. 投影

`packages/host/src/web-result-presenters.ts` 新增共享 DTO 投影：

- `presentIntent`：`version = revision + 1`，`summary ≤ 500`，`title = task.title ≤ 60`，
  `links=[]`、`reason=null`、`dependsOn=[]`、`nodeId`/`round` 来自 v14 列。
- `presentFact`：`version=1`、`updatedAt=createdAt`，`evidenceIds` 解析引用，
  `title/summary/links` 同 Intent。
- `presentActivity`：`kind` 投影到 8 类；`eventId = activity.event_id ?? act_<id>`，
  `actor` 空白回退 `system`，`summary` 空白回退 `活动记录` 并截 500。
- M5 的 `emitIntentUpdated` / `emitFactCreated` 已改用同一投影，事件和列表不会字段漂移。

Evidence/Finding 的取数按范围文档 §4.4：
Evidence `nodeId/title/type/source/file/summary/findingIds/starred/state/downloadable/version`
都从 evidence 行、metadata、关联 finding 和 blob 读取；类型按 media type 映射；预览文本
65,536 字符截断；blob 缺失时 `state=missing`、`downloadable=false`，下载 410 `SOURCE_GONE`。
Finding 的 `advice` 是固定提示，`summary` 截 500；`history` 从 finding_verifications 最新在
前，`version` 来自 v14 `finding_version`（回退 finding revision）；`staleReportIds` 按 task
的 stale 报告返回。

## 4. 路由与校验

- 新服务 `WebResultsService`（`packages/host/src/web-results.ts`）承担查询/作业；
  `WebApiService` 只做 transport 校验与响应封装。
- 每个列表严格使用 `assertAllowedQuery` 白名单，非法枚举/日期/limit/cursor 都返回 400
  Problem；`taskId` 不存在 404；空列表 200。分页沿用 `decodeOffsetCursor` +
  `nextOffsetCursor`，scope 包含**所有筛选与 limit**；`total` 为筛选后的全量数。
- FND-01 `counts`：保持其它筛选，忽略 severity 与分页。
- `from`/`to` 转换为 Asia/Shanghai 当日边界（`00:00:00.000+08:00` 到 `23:59:59.999+08:00`），
  再与 UTC 时间列比较。
- FND-03：`If-Match` 引号正整数对照 finding `revision`，错 412（带 currentVersion）；
  非 candidate 409 `STATE_CHANGED`；`Verdict` 用新 contract validator；note 非空（不能仅
  空白）；`evidenceIds` 至少 1 且同 task，跨 task 422 `REFERENCE_INVALID`；成功走既有
  `verifyFinding`（写 verification、finding revision+1、activity），响应版本更新后的 Finding。
- FND-03 和 RPT-02 复用 `screwIdempotency`：同 key 同 hash 重放，不同 hash 409
  `IDEMPOTENCY_CONFLICT`；RPT-02 不带 If-Match。
- 下载经 `sendDownload` 设置 `Content-Disposition`（ASCII fallback + filename*）与正确
  media type；EVD-04 是原字节，RPT-05 `format=json` 是快照、`md` 是同版本文本。
- 旧的 0.3.0 validator 保留在 `this.contract`，新请求体用 `this.resultsContract`；
  `WebApiPlugin` 的 inject 已加 `screwWebResults`，所有 Web 测试 harness / profile 已加载
  `WebResultsPlugin`。

## 5. 文件清单

- 新增：`packages/host/src/web-results.ts`、`packages/host/src/web-result-presenters.ts`、
  `packages/web-api/test/web-results.test.ts`
- 修改：`packages/host/src/store.ts`（v14/v15、activity event_id、appendActivity 事务）、
  `packages/host/src/repositories.ts`（claim 写 node_id）、`engagement.ts`（intent/fact
  投影列）、`evidence.ts`、`findings.ts`（finding_version）、`web-m4.ts`（共享投影）、
  `contracts.ts`、`index.ts`、`packages/composition/src/index.ts`、`packages/web-api/src/server.ts`
- 测试 harness：`packages/web-api/test/scripted-harness.ts`、`web-api-batch-cd.test.ts`
  （加载 WebResultsPlugin）

## 6. 验证

- `pnpm build` ✅
- `pnpm test` ✅ **120/120**（含新增 `web-results.test.ts` 的 6 个 case）
- 新测试覆盖：EXE 三列表所有过滤/游标/404/非法参数；EVD 列表过滤、详情、Preview、
  原字节下载；FND 列表计数、详情 history、FND-03 400/412/422/409/幂等/版本；RPT 列表、
  首次生成、轮询、Snapshot、JSON/MD 下载、stale、二版不改一版。
- v14 回填在 v13 的 CTF 真实库副本上试迁移：19 intent、22 fact、76 evidence 的 node
  全部非空；intent 的 round 分布 1–4；activity 有 event 的保留 eventId，无 event 的
  走 act_ 回退；v15 三表创建成功。原库未动（使用副本）。
- 现有 114 项（0.3.0 契约与 M1–M5）全绿，说明旧 30 操作/事件未回归。

## 7. 交付后下一步

前端按 [results-integration.md](frontend/api/results-integration.md) 对接：
1. M6.1 三个列表接进执行记录（刷新恢复 + 与 SSE 业务 id/version 合并）；
2. 证据/发现列表+详情、finding→evidence 互跳；
3. FND-03 复核表单、RPT 报告中心轮询与版本下载。
前端未完成前，本文“已完成”仅指 server/契约/测试，不包含 UI 页面。
