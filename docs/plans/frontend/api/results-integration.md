# Web 结果闭环接口 · 前端对接与调试

**状态：后端已接入 server，可联调。** 版本 `0.4.0-results.1`，契约见
[openapi.results.yaml](openapi.results.yaml)，范围见
[web-mvp2-results-scope.md](../../web-mvp2-results-scope.md)。原有 0.3.0 的 30 个操作不变。

> 后续已交付 `0.5.0-ops.1`：新增 TSK-10、EVD-05、EVD-06、FND-04、APR-04。
> 这 5 个接口的逐接口参数清单见 [ops-integration.md](ops-integration.md)。

本文件面向前端：只说怎么调、参数怎么传、什么响应、怎么判错。字段级定义以 OpenAPI 为准。

## 1. 连接与启动

- HTTP 基础地址：`http://127.0.0.1:3840`，所有路由前缀 `/api`。MVP 没有登录鉴权，只绑定 loopback。
- 默认 3840 可能跑着已有 CTF 数据。调试请用隔离 home 和别的端口：

```bash
pnpm build
node apps/server/dist/src/index.js --home /tmp/screwllum-results-debug --port 3851
# 另开终端（3851 是本例的隔离服务）
export BASE=http://127.0.0.1:3851
```

- 所有 JSON 用 `Content-Type: application/json`。不带 response schema 校验；前端应只读本文列出的字段。
- JSON 成功响应自动带：
  - `X-Request-Id`：请求排障编号，报问题时带上；
  - `X-Event-Cursor`：当前同步游标（仅 JSON 成功响应）；
  - `X-Synced-At`：当前服务时间。
- 文件下载成功响应只保证 `X-Request-Id` 与 `Content-Disposition`。不要依赖下载响应读 JSON envelope。

## 2. 接口清单（逐接口）

每个接口都按 **接口是干什么的 → 协议 → 请求 → 需要什么参数 → 成功响应** 列出。
路径里的 `{xxx}` 是 path 参数；下文「选填」表示可省略。通用分页、日期和错误格式见 §3 起。

### M6.1 · 执行记录历史

#### EXE-03 · 检索意图

- **接口是干什么的**：读取一个任务的历史意图列表，用于刷新后恢复执行记录，并可按意图状态、轮次、节点筛选。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/tasks/{taskId}/intents`；无请求体。
- **需要什么参数**：
  - Path：`taskId`（必填，1–128 字符）——任务编号。
  - Query：`query`（选填，1–120 字符，按 intentId/summary 模糊匹配）、`round`（选填，正整数）、`nodeId`（选填，1–128 字符）、`status`（选填：`pending|ready|running|done|blocked|exhausted|failed|cancelled`）、`limit`（选填，1–100，默认 20）、`cursor`（选填，1–512 字符，只传上一页 `nextCursor`）。
- **成功响应**：`200 IntentPage`，`{ items: Intent[], total, nextCursor }`。

#### EXE-05 · 检索事实

- **接口是干什么的**：读取一个任务的历史事实列表，用于刷新后恢复已验证/推断记录，并可按来源、置信度、轮次、节点筛选。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/tasks/{taskId}/facts`；无请求体。
- **需要什么参数**：
  - Path：`taskId`（必填，1–128 字符）——任务编号。
  - Query：`query`（选填，1–120 字符，按 factId/summary 模糊匹配）、`round`（选填，正整数）、`nodeId`（选填，1–128 字符）、`confidence`（选填：`observed|inferred`）、`source`（选填：`target_response|tool_output|third_party_intel|operator_input|inference`）、`limit`（选填，1–100，默认 20）、`cursor`（选填，1–512 字符，只传上一页 `nextCursor`）。
- **成功响应**：`200 FactPage`，`{ items: Fact[], total, nextCursor }`。

#### EXE-07 · 读取活动与记录

- **接口是干什么的**：读取一个任务的活动时间线，用于查看意图、审批、证据、发现、报告等操作记录，并可按分类和日期筛选。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/tasks/{taskId}/activity`；无请求体。
- **需要什么参数**：
  - Path：`taskId`（必填，1–128 字符）——任务编号。
  - Query：`query`（选填，1–120 字符，按 message/actor/eventId 模糊匹配）、`kind`（选填：`task|node|approval|intent|evidence|finding|report|note`）、`from`（选填，`YYYY-MM-DD`，上海时区起始日，含当天）、`to`（选填，`YYYY-MM-DD`，上海时区截止日，含当天；不得早于 from）、`limit`（选填，1–100，默认 20）、`cursor`（选填，1–512 字符）。
- **成功响应**：`200 ActivityPage`，`{ items: Activity[], total, nextCursor }`。

### M6.2 · 证据与发现只读

#### EVD-01 · 检索证据

- **接口是干什么的**：分页检索证据库，用于从任务、节点、关联发现、采集日期、类型等条件找到证据。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/evidence`；无请求体。
- **需要什么参数**：
  - Query：`query`（选填，1–120 字符，按 evidenceId/metadata 文本模糊匹配）、`taskId`（选填，1–128 字符）、`nodeId`（选填，1–128 字符）、`findingId`（选填，1–128 字符，筛被该 finding 引用的证据）、`starred`（选填，布尔值 `true|false`；0.5.0 起已支持 EVD-05 收藏写入）、`type`（选填：`snapshot|document|log|structured`）、`linked`（选填，布尔值，true=仅被 finding 引用，false=仅未引用）、`from`（选填，`YYYY-MM-DD`）、`to`（选填，`YYYY-MM-DD`，不得早于 from）、`limit`（选填，1–100，默认 20）、`cursor`（选填，1–512 字符）。
- **成功响应**：`200 EvidencePage`，`{ items: Evidence[], total, nextCursor }`。

#### EVD-02 · 查看证据

- **接口是干什么的**：查看一条证据的元数据、摘要、文件摘要与关联发现。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/evidence/{evidenceId}`；无请求体。
- **需要什么参数**：
  - Path：`evidenceId`（必填，1–128 字符）——证据编号。
  - Query：无。
- **成功响应**：`200 Evidence`，含 `title/type/source/file/summary/findingIds/state/downloadable/version`。

#### EVD-03 · 预览证据

- **接口是干什么的**：取证据的可预览文本；格式不支持或文件缺失时返回可展示的状态与原因。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/evidence/{evidenceId}/preview`；无请求体。
- **需要什么参数**：
  - Path：`evidenceId`（必填，1–128 字符）——证据编号。
  - Query：无。
- **成功响应**：`200 Preview`，`{ state, text, truncated, reason }`；仅 `state='ready'` 时 `text` 为文本（最多 65536 字符，超出则 `truncated=true`），否则 `text=null`。

#### EVD-04 · 下载证据文件

- **接口是干什么的**：按证据编号下载归档的原始文件字节（不是 JSON）。
- **协议**：REST · 文件下载（HTTP `GET`）
- **请求**：`GET /api/evidence/{evidenceId}/file`；无请求体。
- **需要什么参数**：
  - Path：`evidenceId`（必填，1–128 字符）——证据编号。
  - Query：无。
- **成功响应**：`200`，响应体为文件字节，`Content-Type` 为该证据的 mediaType，`Content-Disposition: attachment` 带文件名；文件不存在时 `410 SOURCE_GONE`。

#### FND-01 · 查询发现与统计

- **接口是干什么的**：分页检索安全发现，返回各等级计数（`counts`），用于发现列表和筛选面板。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/findings`；无请求体。
- **需要什么参数**：
  - Query：`query`（选填，1–120 字符，按 findingId/title/summary 模糊匹配）、`taskId`（选填，1–128 字符）、`evidenceId`（选填，1–128 字符，筛引用该证据的发现）、`severity`（选填：`info|low|medium|high|critical`）、`status`（选填：`candidate|verified|rejected`）、`from`（选填，`YYYY-MM-DD`）、`to`（选填，`YYYY-MM-DD`，不得早于 from）、`limit`（选填，1–100，默认 20）、`cursor`（选填，1–512 字符）。
- **成功响应**：`200 FindingPage`，`{ items: Finding[], total, nextCursor, counts }`；`counts` 保持其他筛选、忽略 severity 与分页。

#### FND-02 · 查看发现与历史

- **接口是干什么的**：查看一条安全发现的详情、当前证据、复核历史和受影响的 stale 报告。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/findings/{findingId}`；无请求体。
- **需要什么参数**：
  - Path：`findingId`（必填，1–128 字符）——发现编号。
  - Query：无。
- **成功响应**：`200 Finding`，含 `findingId/taskId/title/severity/status/summary/advice/evidenceIds/createdAt/version/history/staleReportIds`。

#### FND-03 · 提交人工复核

- **接口是干什么的**：对一条 `candidate` 发现提交 verified 或 rejected 的复核结论，并追加一条复核历史。
- **协议**：REST · JSON（HTTP `POST`）
- **请求**：`POST /api/findings/{findingId}/reviews`；请求体为 JSON `Verdict`。
- **需要什么参数**：
  - Path：`findingId`（必填，1–128 字符）。
  - Header：`If-Match`（必填，带双引号的正整数，例如 `"1"`，等于 GET finding 返回的 `version`）；`Idempotency-Key`（必填，1–128 字符）。
  - Body（JSON）：`status`（必填：`verified|rejected`）、`note`（必填，1–500 字符，不能仅空白）、`evidenceIds`（必填，至少 1 项且不重复，每项 1–128 字符；必须是同任务已有证据）。
  - Query：无。
- **成功响应**：`200 Finding`（更新后的 finding：`version` 加 1、`history` 新增一条）。版本过期 `412 VERSION_CONFLICT`（有 `currentVersion`）；非 candidate `409 STATE_CHANGED`。

### M6.3 · 复核与报告

#### RPT-01 · 列出任务报告

- **接口是干什么的**：列出每个任务的报告入口：最新成功版本、是否 stale、最近作业和能否生成。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/reports`；无请求体。
- **需要什么参数**：
  - Query：`query`（选填，1–120 字符，按 taskId/taskName/reportId 模糊匹配）、`taskId`（选填，1–128 字符）、`stale`（选填，布尔值 `true|false`）、`limit`（选填，1–100，默认 20）、`cursor`（选填，1–512 字符）。
- **成功响应**：`200 ReportHeadPage`，`{ items: ReportHead[], total, nextCursor }`。从未生成过报告的 task 也在列表内，`reportId=null`、`latestVersion=null`。

#### RPT-02 · 生成或更新报告快照

- **接口是干什么的**：提交一次报告生成/更新作业（异步），成功返回作业编号；已有同任务 queued/running 作业时返回该作业。
- **协议**：REST · JSON（HTTP `POST`）
- **请求**：`POST /api/tasks/{taskId}/reports`；无请求体（不要带 If-Match）。
- **需要什么参数**：
  - Path：`taskId`（必填，1–128 字符）。
  - Header：`Idempotency-Key`（必填，1–128 字符）。
  - Query：无。
- **成功响应**：`202 ReportJob`，随后用返回的 `jobId` 轮询 RPT-03。作业成功后 `version` 为新版本号、`previousVersion` 为提交前最近成功版本（首次 null）；失败时 `retryable=true` 且 `reason` 可展示。

#### RPT-03 · 核对报告作业状态

- **接口是干什么的**：按作业编号查询报告生成作业是否排队、运行、成功或失败；成功后用它返回的 version 去取预览。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/report-jobs/{jobId}`；无请求体。
- **需要什么参数**：
  - Path：`jobId`（必填，1–128 字符）——报告作业编号。
  - Query：无。
- **成功响应**：`200 ReportJob`，`{ jobId, taskId, reportId, status, version, previousVersion, retryable, reason, updatedAt }`。

#### RPT-04 · 预览指定报告版本

- **接口是干什么的**：读取固定版本的报告快照，包含当时任务、授权、审批、发现、证据、章节，历史版本不受后续复核影响。
- **协议**：REST · JSON（HTTP `GET`）
- **请求**：`GET /api/reports/{reportId}/versions/{version}`；无请求体。
- **需要什么参数**：
  - Path：`reportId`（必填，1–128 字符）；`version`（必填，正整数 ≥ 1）。
  - Query：无。
- **成功响应**：`200 ReportSnapshot`，含 `reportId/taskId/version/asOf/generatedAt/task/engagement/sections/approvals/findings/evidence/formats`。

#### RPT-05 · 按版本下载报告

- **接口是干什么的**：按指定报告版本下载同一份冻结快照：JSON 快照或 Markdown 文档。
- **协议**：REST · 文件下载（HTTP `GET`）
- **请求**：`GET /api/reports/{reportId}/versions/{version}/file?format=json`（或 `format=md`）；无请求体。
- **需要什么参数**：
  - Path：`reportId`（必填，1–128 字符）；`version`（必填，正整数 ≥ 1）。
  - Query：`format`（**必填**：`json|md`）。`json` 响应为同版本 `ReportSnapshot`（`application/json`），`md` 为 `text/markdown`；不传或不支持返回 400。
- **成功响应**：`200` 文件字节，带 `Content-Disposition`（如 `screwllum-report-<reportId>-v<version>.json`）。

## 3. 通用列表与游标

- 所有 `*Page` 都是 `{ items, total, nextCursor }`。`FND-01` 额外有 `counts`。
- `limit` 默认 20，范围 1–100；`limit=0`、`101`、非整数都是 400。
- `cursor` 是 `nextCursor` 返回的不透明字符串，**不要解析/拼装**。下一页必须保持除 `cursor` 外完全相同的筛选和 `limit`；改变任一筛选后清空 cursor 从第一页重查。跨筛选传 cursor 返回 400 `BAD_REQUEST`。
- `total` 是所有命中条数，不是当前页条数；`nextCursor=null` 表示末页。
- `query` 是大小写不敏感子串搜索，1–120 字符；不要传空字符串（400）。搜索范围为各资源编号/标题/摘要（activity 是 message/actor/eventId）。
- `from` / `to`：`YYYY-MM-DD`，**Asia/Shanghai 自然日且首尾包含**；`to < from` 返回 400。日期不合法的参数名在 `fields[].field`。

### 3.1 三个执行记录列表（EXE-03/05/07）

- 都按 `taskId` 校验任务存在；不存在返回 404；空结果是 200 `items: []`。
- `round`：正整数。`nodeId`：如 `node-planner`、`node-worker-1`。
- Intent 的状态枚举：`pending ready running done blocked exhausted failed cancelled`。
- Fact 的 `confidence`：`observed inferred`；`source`：`target_response tool_output third_party_intel operator_input inference`。
- Activity 的 `kind` 是**投影后**的分类：`task node approval intent evidence finding report note`；可用 `from`/`to` 过滤。
- 排序：intent 按 `updatedAt DESC, intentId DESC`；fact 按 `createdAt DESC, factId DESC`；activity 按 `occurredAt DESC, id DESC`。
- 列表元素和同记录的最近 SSE payload 同形同值（`intent.updated`、`fact.created`、`activity.created`）。去重用 `intentId` / `factId` / `eventId`。

### 3.2 Evidence（EVD）

- `starred`：省略不限，`true` 仅收藏，`false` 仅未收藏。0.5.0-ops.1 起可通过 EVD-05 修改（见 [ops-integration.md](ops-integration.md)），新证据默认 `starred=false`；收藏状态变化会递增 `version`。
- `type`：`snapshot document log structured`。
- `linked=true/false`：是否被任意 finding 的 `evidenceIds` 引用；`findingId` 则筛引用指定 finding 的证据。
- `nodeId`：采集所属拓扑节点；`taskId` 可以省略（跨任务证据库）。
- `Evidence.state` / `Preview.state`：`ready` 可预览文本；`unsupported` 格式不支持；`missing` 文件不存在；`expired` 预留给有效期的未来状态。
- `EVD-03` 返回 `{ state, text, truncated, reason }`：
  - 只有 `state === 'ready'` 时 `text` 是非空字符串，其他状态 **null**；
  - 文本最大 65536 字符，超出 `truncated: true`；
  - `reason` 只在不可预览时有文本，否则 null。
- `EVD-04` 是原始已归档字节（不是 JSON）。`Content-Disposition` 含 `filename` 和 `filename*`，保留 `metadata.fileName`；缺失时生成 `evidence-<evidenceId>.<ext>`。
- 如果 metadata 存在但文件已经被移走：列表 `state='missing'`、`downloadable=false`，详情仍 200；`EVD-04` 返回 **410 `SOURCE_GONE`**（`Problem`）。
- `file.bytes` 是字节数，`file.sha256` 是 64 位十六进制；请用 `EVD-04` 读 `body`，不要假定是 UTF-8。
- 列表筛选 `query` 在 id 和 metadata 文本上做匹配（因此标题/摘要/来源词可搜到）。

### 3.3 Finding（FND）

- `severity`：`info low medium high critical`；`status`：`candidate verified rejected`。
- `FND-01` 的 `counts` 是 `{ info, low, medium, high, critical }`，语义：**保持其它筛选（query/taskId/evidenceId/status/from/to）不变，忽略 severity 和分页**后的计数。例如同时按 `severity=high&status=candidate` 查询时，`counts.high` 仍是各等级计数，而 `total` 只算 high+candidate。
- `Finding.history` 最新在前：`{ status, note, evidenceIds, version, actor, reviewedAt }`。`version` 是本次复核完成后的 finding version；`actor` 当前为 `operator`。
- `Finding.advice` 当前是固定的提示语，不是模型建议：`请依据关联证据人工复核后提交 verified 或 rejected。`
- `staleReportIds`：该 finding 的 task 当前存在 `stale=true` 的 report 时会包含它的 `reportId`，否则 `[]`。

### 3.4 FND-03 复核：先读 If-Match 再提交

请求：

```http
POST /api/findings/{findingId}/reviews
If-Match: "2"
Idempotency-Key: review-20261227-01
Content-Type: application/json

{
  "status": "verified",
  "note": "对照归档响应头确认。",
  "evidenceIds": ["ev_xxx"]
}
```

- `If-Match` 必填：带双引号的十进制正整数，值等于 `GET /api/findings/{id}` 返回的 `version`（当前 candidate 初始为 `"1"`）。
  - 缺失/格式错（如 `2` 不带引号）→ 400 `BAD_REQUEST`；
  - 版本旧 → 412 `VERSION_CONFLICT`，响应顶层有 `currentVersion`，重新 GET 后再提交；
  - finding 已不是 candidate（已经 verified/rejected）→ 409 `STATE_CHANGED`，响应有 `currentVersion`。
- `note` 1–500 字符且**不能仅空白**；`evidenceIds` 至少 1 项、不重复、且必须存在且属于同一 task，否则 422 `REFERENCE_INVALID`。
- 成功 200 返回更新后的 `Finding`：`status` 变 verified/rejected，`version` 加 1，`history` 新增一条。
- `Idempotency-Key` 必填，1–128 字符。同 key + 同请求 hash 重放会返回第一次的 200/同一响应；同 key 不同 body 或不同 `If-Match` → 409 `IDEMPOTENCY_CONFLICT`，修改内容后用新 key。提交 412 后要重新读取版本，用**原 key**重试是允许的（失败请求不占用幂等记录）。
- 现有 `verifyFinding` 会把本次 `evidenceIds` 合并进 finding 的 `evidenceIds`（去重）；响应的 `evidenceIds` 是合并后的完整列表。

### 3.5 报告（RPT-01～05）

**列表** `GET /api/reports`

- 每个 task 一行：`ReportHead = { taskId, taskName, reportId, latestVersion, stale, asOf, jobId, canGenerate, reason }`。
- 从未生成过报告：`reportId=null`、`latestVersion=null`、`asOf=null`。`jobId` 是最近一次作业（没有为 null），请用 `jobId` 到 RPT-03 查状态，不要假定 `jobId != null` 表示正在跑。
- `stale=true` 表示最新成功版本的 `source_digest` 与当前任务/发现/证据/审批摘要不同，需要重新生成；从未生成过报告为 `false`。
- `query` 搜 taskId / taskName / reportId；`taskId` 精确筛；`stale` 布尔。
- 当前 `canGenerate` 对所有存在的 task 为 `true`，`reason` 为 null；不要用它推断任务是否已结束。

**生成** `POST /api/tasks/{taskId}/reports`

- 无 body。必须带 `Idempotency-Key`（缺失/超过 128 → 400）。**不要带 If-Match**（full 没有这个要求）。
- 成功 202 返回 `ReportJob`。状态顺序 `queued → running → succeeded | failed`；`version` 只在 succeeded 后有值，`previousVersion` 是提交前最近成功版本（首次为 null）。
- 同一 task 已有 `queued/running` 作业时提交新 key，会返回该正在进行的 `ReportJob`（202，不再开第二个作业）。
- 作业异步执行，`202` 的响应只是提交时快照。轮询 `GET /api/report-jobs/{jobId}`，直到 `status === 'succeeded'`；**本轮没有 `report.updated` SSE 事件**，不能靠事件推送。
- `failed`：`retryable=true`，`reason` 是可展示原因（≤500 字符）；用**新** `Idempotency-Key` 重新 POST。`succeeded`：`retryable=false`，`version` 即要预览的版本。
- 进程重启会把未完成的作业标为 `failed / retryable=true`（原因：服务重启，报告作业中断，可重新生成），不会永久 running。

**预览与下载**

- `GET /api/reports/{reportId}/versions/{version}` → 200 `ReportSnapshot`。快照冻结：`task`、`engagement`、`sections`、`approvals`、`findings`、`evidence`、`formats` 都是该 version 生成时的副本；之后复核不会改旧版本。
- 报告编号在第一次生成时为 task 创建且之后稳定；版本只增。新版本不会覆盖旧版本，旧 `reportId/version` 仍可读。
- `GET .../file?format=json` 的 body 就是同版本 `ReportSnapshot`；`format=md` 是 `text/markdown` 正文。不传 `format` → 400；不支持的 format → 400。
- 下载响应的 `Content-Disposition` 带附件名，例如 `screwllum-report-rpt_xxx-v1.json`。
- 报告生成后，复核 finding / 新 evidence 等会改变摘要：RPT-01 `stale=true`，`Finding.staleReportIds` 会含报告编号。再次生成成功（新 `version`）后 stale 复原为 false。
- 找不到 job / report / version → 404 `NOT_FOUND`。跨 task 不会返回其他任务快照。

## 4. 错误形状

所有非 2xx JSON 都是 0.3.0 的 `Problem`：

```json
{
  "code": "VERSION_CONFLICT",
  "message": "发现版本已变化，请重新读取",
  "requestId": "req_...",
  "retryable": false,
  "fields": [{ "field": "note", "reason": "..." }],
  "currentVersion": 2
}
```

- 400 `BAD_REQUEST`：未知 query、枚举非法、空 `query`、cursor 失效/不匹配、日期非法等。
- 404 `NOT_FOUND`：task/evidence/finding/report/job/version 不存在。
- 409 `STATE_CHANGED`：finding 已经复核；`IDEMPOTENCY_CONFLICT`：同 key 不同请求。
- 412 `VERSION_CONFLICT`：`If-Match` 对不上，顶层有 `currentVersion`。
- 422 `VALIDATION_FAILED` / `REFERENCE_INVALID`：字段约束或跨 task evidence 等引用校验。
- 410 `SOURCE_GONE`：证据 metadata 还在但归档文件已经被移走。
- 503 `UNAVAILABLE`：服务器异常，`retryable: true`，读请求可退避重试；写请求先用同一 Idempotency-Key 核对首次结果。

## 5. curl 快速联调

以下变量先按实际响应赋值（这里只是示例名）：

```bash
BASE=http://127.0.0.1:3851
TASK=task_xxx

# 三个执行记录列表
curl -s "$BASE/api/tasks/$TASK/intents?limit=20"
curl -s -G "$BASE/api/tasks/$TASK/facts" --data-urlencode 'confidence=observed' --data-urlencode 'limit=20'
curl -s -G "$BASE/api/tasks/$TASK/activity" --data-urlencode 'kind=finding' --data-urlencode 'limit=20'

# 证据列表 -> 详情 -> 预览 -> 下载
curl -s -G "$BASE/api/evidence" --data-urlencode "taskId=$TASK" --data-urlencode 'linked=true'
curl -s "$BASE/api/evidence/$EVIDENCE"
curl -s "$BASE/api/evidence/$EVIDENCE/preview"
curl -sS -D - "$BASE/api/evidence/$EVIDENCE/file" -o evidence.bin

# 发现列表/详情
curl -s -G "$BASE/api/findings" --data-urlencode "taskId=$TASK" --data-urlencode 'severity=high' --data-urlencode 'status=candidate'
curl -s "$BASE/api/findings/$FINDING"

# 复核：If-Match 的值来自 GET finding 的 version 字段（示例是 version=1）
curl -sS -X POST "$BASE/api/findings/$FINDING/reviews" \
  -H 'If-Match: "1"' -H 'Idempotency-Key: review-demo-1' -H 'Content-Type: application/json' \
  --data '{"status":"verified","note":"对照归档响应头确认。","evidenceIds":["'$EVIDENCE'"]}'

# 生成报告：202 后轮询；等 succeeded 后再读 snapshot
curl -sS -X POST "$BASE/api/tasks/$TASK/reports" -H 'Idempotency-Key: report-demo-1'
curl -s "$BASE/api/report-jobs/$JOB"
curl -s "$BASE/api/reports/$REPORT/versions/$VERSION"
curl -s "$BASE/api/reports/$REPORT/versions/$VERSION/file?format=json" | head -c 300
curl -s "$BASE/api/reports/$REPORT/versions/$VERSION/file?format=md"
```

## 6. 仍未提供的能力

- 0.5.0-ops.1 已补 `EVD-05` 收藏、`EVD-06`/`FND-04` 导出，见 [ops-integration.md](ops-integration.md)。
- 仍未提供 `EXE-04/06/08` 单条详情或备注，以及证据/审批之外范围的批量导出。
- 没有 `report.updated` 等新 SSE 事件（总事件仍是 22 MUST + 8 RESERVED）；本页用轮询 RPT-03 查 report job。
- 不提供 `EXE-04/06` 单独的意图/事实详情——列表元素已经是完整 `Intent` / `Fact` 对象。
- 报告 `sections` 是服务端按任务概况/发现/证据生成的只读展示段，不是可编辑模板；`advice` 固定。
- `limit` 不返回超过 100 的页；前端无限滚动以 `nextCursor` 为准，不建议自行计算 offset。
