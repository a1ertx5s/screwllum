# Web MVP 2 · 结果闭环范围（评审稿 v1.1）

> 状态：后端结果闭环 R0–R2、R4–R5 已实现（2026-12-27），前端 R3 尚未开始；本文不改 `0.3.0-mvp.1`。用户已确认按初始 API 文档的**全部参数**实现 15 个操作，参数以 `openapi.results.yaml` 为准。
> 基线：Web MVP 30 操作 / 22 MUST 事件已交付；M5 冻结在 `ed1b77a`（后端）、`46772b2`（live 前端）、`09cc427`（Markdown）、`40744ce` / `5ca3a56`（验收记录）。
> 来源契约：[full/README.md](./frontend/api/full/README.md)（历史设计，`0.2.0-draft.2`）。本轮只借用其中被点名的接口与 schema，不是把 87 个操作整份解冻。

## 1. 一句话

MVP 已经能「创建 → 执行 → 审批」，但结果拿不出来：

- live 的意图、事实、活动只存在当前页面的 SSE 缓存里，刷新就没了；
- 证据库、发现详情和报告在 live 模式仍隐藏，只剩任务上的数量；
- 没有可回看的证据列表、finding 复核入口或版本化报告。

**下一版目标：让一次 Task 的产出在刷新、重开历史页后仍然可查、可复核、可交付。**

## 2. 本稿采用的决定

| # | 决定 |
|---|---|
| D1 | 按 **M6.1 执行记录历史 → M6.2 证据/发现只读 → M6.3 复核与报告** 的顺序做，每段可单独交付。 |
| D2 | 新增 `activity.event_id` 持久列（不再另造 `act_<id>` 作为新记录的规范 id）；旧行能回填则回填，不能回填时读侧回退 `act_<id>`。详见 4.2。 |
| D3 | 响应 **DTO 结构照 full 文档**；本轮只是新增契约，不发明新字段。已按用户指示直接采用 full 文档中 15 个操作列出的**全部 query/header/path 参数**（含 Evidence 的 `nodeId` / `findingId` / `starred` / `linked` 与 Findings 的 `evidenceId`），不再截子集。 |
| D4 | 报告按 full 契约做**异步作业**（`queued/running/succeeded/failed`），首版用进程内 `setImmediate` 调度，不引入外部队列。 |
| D5 | 本轮**不提升任何 RESERVED 事件**：继续 22 MUST + 8 RESERVED。新页面靠查询/手动刷新/现有 `task.updated` 失效刷新，不假装有 `evidence.created` 等实时事件。 |
| D6 | 不改现有 30 个操作与它们的响应；新接口进入增量版本 **`0.4.0-results.1`**。 |

> 未被否决即按以上决定进入契约草案。仍待产品确认的小项集中放在文末 §9。

## 3. 范围

### 3.1 M6.1 · 执行记录历史（先做，只读）

| 操作 | 接口 | query | 响应 |
|---|---|---|---|
| EXE-03 | `GET /api/tasks/{taskId}/intents` | `query`, `round`, `nodeId`, `status`, `limit`, `cursor` | `IntentPage` |
| EXE-05 | `GET /api/tasks/{taskId}/facts` | `query`, `round`, `nodeId`, `confidence`, `source`, `limit`, `cursor` | `FactPage` |
| EXE-07 | `GET /api/tasks/{taskId}/activity` | `query`, `kind`, `from`, `to`, `limit`, `cursor` | `ActivityPage` |

- 响应元素就是 `Intent` / `Fact` / `Activity`，与现有 SSE payload **同形同值**；页对象为 `{items,total,nextCursor}`，沿用现有列表 cursor 规则。
- 排序建议（首次明确）：intent 按 `updatedAt DESC, intentId DESC`；fact 按 `createdAt DESC, factId DESC`；activity 按 `occurredAt DESC, id DESC`。游标必须绑定筛选条件。
- 404（`taskId` 不存在）在查询前判断；空列表是 200 `items:[]`，不是 404。未知/跨筛选 cursor 按现有规则 400 `BAD_REQUEST`。
- 默认顺序/条数与契约一致：`limit` 默认 20、1–100；`query` 匹配 id 或 summary，大小写不敏感模糊匹配。
- 这是最直接补齐 M5 遗留体验的一步：当前 `useExecutionRecords` 在 live 只靠事件累积，刷新后明细丢失。接入这三个列表后：
  - 刷新 / 重新打开任务仍能看到历史意图、事实、活动；
  - SSE 仍沿用，列表与事件用业务 id + version 合并，不能重复；
  - `Execution` 快照上的计数仍可保留，但不再代替列表。
- 不包含 `EXE-04`（意图详情）、`EXE-06`（事实详情）、`EXE-08`（添加备注）：列表元素已含完整对象；add note 是写操作，后议。

### 3.2 M6.2 · 证据与发现只读

| 操作 | 接口 | query | 响应 |
|---|---|---|---|
| EVD-01 | `GET /api/evidence` | `query`, `taskId`, `nodeId`, `findingId`, `starred`, `type`, `linked`, `from`, `to`, `limit`, `cursor` | `EvidencePage` |
| EVD-02 | `GET /api/evidence/{evidenceId}` | — | `Evidence` |
| EVD-03 | `GET /api/evidence/{evidenceId}/preview` | — | `Preview` |
| EVD-04 | `GET /api/evidence/{evidenceId}/file` | — | 文件下载（保留文件名） |
| FND-01 | `GET /api/findings` | `query`, `taskId`, `evidenceId`, `severity`, `status`, `from`, `to`, `limit`, `cursor` | `FindingPage`（含 `counts`） |
| FND-02 | `GET /api/findings/{findingId}` | — | `Finding`（含 `history`） |

- `Evidence` / `Finding` 响应按 full schema 的必填字段全部提供；不返回未实现的可选能力。
- `FindingPage.counts` 保持「其他筛选不变、忽略 severity 与分页」的计数语义（full 文档定义）。
- `starred` 目前固定 `false`（未做 EVD-05 收藏写入），因此 `starred=true` 返回空页，`starred=false` 等价于不限。其余过滤参数由持久列/关联查询提供真实结果：`nodeId`、`linked`、`findingId`、`evidenceId`。
- 暂不做 `EVD-05` 收藏、`EVD-06` 证据导出、`FND-04` 发现导出。
- EVD-03 的 `Preview` 语义复用附件预览：文本 UTF-8 可读时为 `ready`（沿用附件预览的 65536 字符上限，超出则 `truncated=true`）；二进制 `unsupported`；文件缺失 `missing`。证据预览不需要额外脱敏规则（沿用现有证据内容），响应必须在样例中说明来源。
- 交付后，Web 用户第一次能在 live 模式看到「发现了什么、依据是什么」，并从 finding 打开 evidence。

### 3.3 M6.3 · 复核与报告（结果交付）

- **FND-03** `POST /api/findings/{findingId}/reviews`：把已有 `verifyFinding` 流程接成 API。输入按 full：`status: verified|rejected`、`note`（1–500）、`evidenceIds`（至少 1、同 task 的已有证据）、`If-Match`、`Idempotency-Key`；只处理 `candidate`。
- **RPT-01～05**：列出任务报告、生成/更新快照、查看作业、按固定版本预览与下载（`format=json|md`）。
  - RPT-01 的 query 按 full：`query`、`taskId`、`stale`、`limit`、`cursor`；RPT-04/05 用 path 的 `reportId` / `version`，RPT-05 另有 `format`；
  - 一个任务对应一个稳定 `reportId`；首次生成前可为 null。
  - 首次生成和更新都追加版本；旧版本不因新一轮执行或复核而变。
  - 生成/更新作业状态：`queued | running | succeeded | failed`；一个任务同时最多一个未完成作业；第一个请求创建作业，后续冲突请求按 full 文档先核对。
  - 作业成功后追加 `version`；`ReportSnapshot` 是冻结快照（含当时任务、授权、findings、evidence、approvals、sections、formats）。
  - `stale`：最新成功版本的 `sourceDigest` 与当前可生成输入的摘要不同则为 true；复核/新 evidence 变化后应能显示 stale。
- 暂不做 `TSK-10` 配置编辑、手动 top-up、报告定时生成。

### 3.4 本轮明确不做

- 知识库、设置写入、授权管理/历史、多用户/ACL；
- EVD-05 收藏、EVD-06 证据导出、FND-04 发现导出、APR-04 审批导出；
- TSK-10 配置、手动 top-up（属于下一块「操作闭环」）；
- 新模型、新工具、自主循环模式；
- 任何 `0.3.0-mvp.1` 原有 30 操作的响应变更。

## 4. 数据、迁移与投影

`full/` 的 DTO 比当前 core 记录丰富。**不要用假数据填满后声称完成**；下面是每个缺口的确定处理。

### 4.1 新增/回填的持久字段（迁移 v14）

```text
intents             + node_id TEXT, round INTEGER NOT NULL DEFAULT 1
facts               + node_id TEXT, round INTEGER NOT NULL DEFAULT 1
activity            + event_id TEXT
evidence            + node_id TEXT
finding_verifications + finding_version INTEGER
```

- 新写入：
  - `createIntent` 写 `node_id='node-planner'`, `round=当前 task_runtime.planner_round`（>=1）；claim / finish 时更新为当前 worker 节点。
  - `recordFact` 写当前 worker 节点与 round。
  - `appendActivity` 写完活动、`activity.created` 事件拿到 eventId 后，在同一事务把 `activity.event_id` 更新为该 eventId（保持 `payload.eventId === frame.eventId` 的现有承诺）。
  - 工具写 Evidence 时写 `node_id`（来自当前 intent/worker）。
  - `verifyFinding` 写 verification 的 finding_version（新 revision）。
- 旧数据回填：优先从 `events` 中该 id 的最新 `intent.updated` / `fact.created` payload 取 `nodeId` / `round`；`activity.event_id` 用同 task + occurredAt 的 `activity.created` 帧匹配；`evidence.node_id` 用 `metadata.intentId → intents.node_id`。不能唯一匹配时不要瞎猜：intent/fact 的 node 回退 `node-planner` 且把 round 回退到 `task_runtime.planner_round`/1；activity 读侧回退 `act_<numeric id>`；evidence 读侧回退 `node-planner`。这些回退是兼容口径，须在契约中写明。
- 索引：按新的过滤字段补组合索引（至少 `(task_id,status)`、`(task_id,round)`、`(task_id,node_id)`、`activity(task_id,kind,occurred_at)`）；迁移测试要建立旧版本库、升级后逐字段核对旧数据仍在。
- 迁移编号从现有最大 13 接上，建议 v14 = 历史字段，v15 = 报告表（见 4.5）。

### 4.2 Activity.eventId

- 规范：`Activity.eventId` **对同一条 activity，在列表与 SSE 中完全相同**。当前 SSE 的 payload.eventId 就是 frame.eventId；新增 `activity.event_id` 保留这个值。
- 列表取 `activity.event_id ?? 'act_' + activity.id`（只在旧行/回填失败时用回退；该 id 从未出现在 SSE，因此不会与重放冲突）。
- 列表与 SSE 合并按这个字符串去重，不能使用 activity 的自增数字 id 作为对外 id。
- 验收：新建 activity 的 `GET /activity` 返回的 eventId 与对应 `activity.created` payload eventId 逐条相等；重放不重复。

### 4.3 Intent / Fact 的列表 DTO

- 复用目前埋在 `web-m4.ts` 的 `emitIntentUpdated` / `emitFactCreated` 的投影逻辑，抽成共享 `web-result-presenters.ts`（或同等位置）；事件和列表不能各写一份，否则字段漂移。
- Intent: `intentId, taskId, nodeId, round, title(任务名≤60), summary(≤500), links:[], version=revision+1, updatedAt, status, reason:null, dependsOn:[]`。
- Fact: `factId, taskId, nodeId, round, title, summary(≤500), links:[], version:1, updatedAt=createdAt, source, confidence, evidenceIds`。
- `source` / `confidence` 已是契约枚举，不用转换。`nodeId` 用本次新增的持久列（不是 `claimed_by`；finish 后它会被清空）。
- 分页过滤示例：intent 的 `status`、fact 的 `confidence`/`source` 直接走列；`round`/`nodeId` 走新列；`query` 对 id / summary 做低层大小写不敏感匹配。

### 4.4 Evidence / Finding 映射

**Evidence**（`GET /evidence` 与 `/evidence/{id}` 共用同一投影）：

| 字段 | 取值 |
|---|---|
| `evidenceId` | `id` |
| `taskId` | `taskId` |
| `nodeId` | `evidence.node_id`；缺失时 `node-planner` 回退（仅旧数据） |
| `title` | `metadata.title` 若有；否则 `<capability> 证据`（如 `http_probe 证据`），再否则 `证据 <id>` |
| `type` | `application/json` → `structured`；`text/markdown` → `document`；`text/plain`/日志文本 → `log`；其余 → `snapshot` |
| `source` | `metadata.capability` 或 `builtin:<toolName>` 的来源说明 |
| `file` | `name = metadata.fileName ?? evidence-<id>.<按 mediaType 取扩展名>`；`mediaType` / `bytes=size` / `sha256` |
| `summary` | `metadata.summary` 若有；否则 `由 <capability> 采集的证据` |
| `collectedAt` | `createdAt` |
| `findingIds` | 扫描 `findings.evidence_refs_json`，列出引用该 evidence 的 finding id |
| `starred` | 本轮无 EVD-05 → 固定 `false` |
| `state` | 按 EVD-03 的判定：可预览文本 `ready`、二进制 `unsupported`、文件不存在 `missing` |
| `downloadable` | blob 存在 |
| `version` | 无收藏/编辑写入 → 固定 `1` |

**Finding**：

| 字段 | 取值 |
|---|---|
| `findingId` | `id` |
| `taskId` / `title` / `severity` / `status` | 原字段 |
| `summary` | 现有 `summary` 最长 4000，DTO 上限 500；超长时截前 497 字符 + `...` |
| `advice` | 现有模型无建议字段；本轮固定「请依据关联证据人工复核后提交 verified 或 rejected。」（若要模型建议，另立字段，不在本版悄悄扩） |
| `evidenceIds` | `evidenceRefs` |
| `createdAt` | 原字段 |
| `version` | `revision`（每次 verify 递增） |
| `history` | `finding_verifications` → `{status=verdict,note,evidenceIds=evidenceRefs,version=finding_version,actor=verifiedBy,reviewedAt=createdAt}`，按最新在前 |
| `staleReportIds` | 引用该 finding 且 `stale=true` 的 report id 列表；没有报告的阶段为 `[]` |

- 现有 `verifyFinding` 的入参是 `verdict/note/evidenceRefs`，HTTP 层映射 full 的 `status/note/evidenceIds`；证据数组必须非空且同任务（现有 service 已有校验逻辑的雏形，需要提升为强制）。
- Finding 的 `advice`、`staleReportIds` 不是当前存储字段；上面给出确定来源，不把它们当「已经可以返回」而漏实现。

### 4.5 报告存储（迁移 v15）

现有 `buildTaskReport()` / `formatTaskReportMarkdown()` 只生成“当前快照”，没有表、没有版本、没有作业。新增最小表：

```text
reports            (report_id PK, task_id UNIQUE, created_at)
report_versions    (report_id, version, generated_at, as_of, source_digest,
                    snapshot_json, markdown, PRIMARY KEY(report_id, version))
report_jobs        (job_id PK, task_id, report_id, status, version, previous_version,
                    retryable, reason, created_at, updated_at)
```

- 从 `buildTaskReport` 的数据出发做 full `ReportSnapshot` 的适配（full 的 `sections/approvals/findings/evidence/formats` 字段要逐项实现）；`snapshot_json` 存冻结快照，`markdown` 存同版本的 Markdown，`RPT-04/05` 必须读同一版本的冻结数据。
- `source_digest`：生成时对可影响报告的任务快照（task / findings+verifications / evidence 引用）取摘要；列表的 `stale = 当前 digest != 最新版本 digest`。
- 作业：`POST /api/tasks/{taskId}/reports` 只在没有未完成作业时创建并 `setImmediate(() => runJob)`, 状态按 `queued→running→succeeded|failed`；`GET /api/report-jobs/{jobId}` 随时可查。进程重启把 `running` 作业标 failed/retryable，不得出现永远 running（与 full 语义一致）。
- 报告不新增事件（D5）；前端生成后轮询 RPT-03，成功后读 `RPT-04`；页面在 task.updated 或手动刷新时重取报告列表。
- 报告权限、授权到期等复用任务查询的现有校验；跨 task 的 reportId/version 一律 404，不返回别 task 的快照。

## 5. 契约 v0.4.0-results.1

- 以 `0.3.0-mvp.1` 为底，保留 30 个操作原样；**新增 15 个操作**：EXE-03/05/07（3）、EVD-01~04（4）、FND-01/02（2）、FND-03（1）、RPT-01~05（5）→ 共 45 个 HTTP 操作。
- 所有新增响应按 §2–§4 的 DTO；不新增任何原操作字段。示例必须可从真实响应生成，不能拿 full 的 `TSK-2026-048` 样例直接当本版样例不核对。
- 复用 `0.3.0` 的 `Problem`、headers、cursor 编码、日期（Asia/Shanghai 自然日）与版本头约定；新增列表操作不带幂等键（GET）；FND-03 带 `Idempotency-Key` 与 `If-Match`，RPT-02 按 full 只要 `Idempotency-Key`（没有 `If-Match`，成功为 202）；其余 GET 不带这两个头。
- 事件仍是 22 MUST + 8 RESERVED；`evidence.created` / `finding.updated` / `report.updated` **不提升**。新页面不依赖不存在的推送。
- 新增 `Evidence`/`Finding`/`ReportSnapshot` 等 schema 先复制 full 的字段定义，再逐字段核对本稿 4.4/4.5 的实际取值来源；对不上就改取值或裁字段，不能填占位。
- 契约文件已落在 [openapi.results.yaml](./frontend/api/openapi.results.yaml)，说明在 [results.md](./frontend/api/results.md)。**不动** `openapi.yaml`。

## 6. 实现顺序（可独立提交）

| 小步 | 内容 | 出口 |
|---|---|---|
| R0 | 写 `0.4.0-results.1` 契约章节与样例；contract 校验测试 | 新 schema 可过校验；原 30 操作样例不回归 |
| R1 | 迁移 v14 + 回填 + 共享 DTO 投影（`web-result-presenters`） | 旧库升级测试；现有 112 测试全绿 |
| R2 | M6.1 三个列表路由 + 查询/cursor/错误测试 | `GET` 取得与 SSE payload 同值；刷新恢复 |
| R3 | M6.1 前端：`useExecutionRecords` 的 live 查询改成真实 infinite query，SSE 合并；上/下拉加载 | live 刷新后 still has records；列表/SSE 不重复 |
| R4 | M6.2 Evidence/Finding 路由与详情/预览；前端页面和链接 | 从 finding/evidence 可互跳；EVD-03/04 可打开 |
| R5 | M6.3 复核 API + 报告表/作业/版本 + 页面 | 复核成功、stale、版本不覆盖；旧版本仍可读 |
| R6 | 跨 task、重启、深分页、错误与真实浏览器回归 | 结果闭环验收表全过，更新验收记录 |

- 每步都要自带测试；R1 之前不要先加路由（防 DTO 漂移）。
- 估计不写入日历工期，先按依赖推进；如果只能投入一个人，先交 R0–R3，已经能让结果在刷新后可见。

## 7. 测试与验收（DoD）

**自动化/契约**
- [ ] `0.4.0-results.1` 的请求、响应、error 样例全部通过 schema 校验；新增 45 操作数量/路由白名单可枚举。
- [ ] 旧 `0.3.0-mvp.1` 契约测试与 22 MUST/8 RESERVED 计数不变。
- [ ] 用旧 v13 数据目录升至 v14/v15：原数据行数/内容、旧 task/execution 响应不变；缺字段回填符合 §4.1。
- [ ] 三个列表路由：空页、默认 limit、100 上限、filter 组合、未知 cursor、404 task；跨 task 不串。
- [ ] 列表结果和同记录最近 SSE payload 的 `intentId/factId/eventId`、version、nodeId 相等；活动列表 `eventId` 与 SSE 相同。
- [ ] Evidence 的 `state`s / `downloadable` / `file.sha256` 与 blob 一致；`findingIds` 反查正确；Finding 的 history 最新在前且 version 正确。
- [ ] FND-03：缺 If-Match/错误版本 400/412、缺证据 422、非 candidate 409、幂等重放、成功后 revision + history。
- [ ] RPT：首次生成/更新/并发生成、失败可重试、`reportId + version` 的 JSON/Markdown 是同一冻结版本；新版本不改旧版本；`stale` 跟随 source digest；重启后 job 不永久 running。
- [ ] 现有后端 `pnpm test` 112 项、前端 `typecheck` / 单测 / live 套件全绿；新增结果相关浏览器用例（隔离 home、真实 HTTP/SSE）。
- [ ] 页面：刷新后能看历史；finding → evidence → finding 可回；390px 窄屏无横向溢出；列表加载更多不重复。

**手工现场检查**（独立临时 home）
- [ ] 空库 → 任务真实模型运行/脚本化产生至少 2 个 intent、1 个 fact、1 个 evidence、1 个 finding → 刷新详情 → 列表数、内容、分页正确。
- [ ] 在另一页签停在 finding 详情，worker 新增 evidence 后不会“假实时”；离开重进或刷新后数据正确（本轮没有提升事件）。
- [ ] 复核 finding 后 report stale=true；生成新版本后旧版本仍可打开；下载 Markdown 的版本号与预览一致。
- [ ] 重启服务后所有列表、复核、报告数据保留，无丢失/串 page。

## 8. 仍待确认 / 待产品回答

1. 报告第一版是否接受 `setImmediate` 作业（D4）而不是外部队列？若接受，重启时把 `running` 标 failed 的语义按 full 文档执行。
2. Finding 的 `advice` 是否接受固定提示文案（4.4），还是要求模型/工具写真实建议？若必须后者，需要新增写入点和字段。
3. 是否接受 Evidence/Finding 的第一轮 filter 子集（2.2）后续以兼容的新增 query 扩展？若必须一次全带，请先确认 `starred`/`linked` 的数据来源。
4. 是否认可 `activity.event_id` 回退旧行的显示规则（4.2）？
