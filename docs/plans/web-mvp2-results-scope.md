# Web MVP 2 · 结果闭环范围（草案）

> 状态：范围草案，待确认（2026-12-27）。本文不修改 `0.3.0-mvp.1` 的冻结契约，也还没有实现。
> 基线：Web MVP 30 操作 / 22 MUST 事件已交付；M5 冻结在 `dfd47f1`（后端）、`e63d31b`（live 前端）、`f46ecb8`（Markdown）、`645db56` / `ea0fc25`（验收记录）。

## 1. 一句话

MVP 已经能「创建 → 执行 → 审批」，但结果拿不出来：

- live 的意图、事实、活动只存在当前页面的 SSE 缓存里，刷新就没了；
- 证据库、发现详情和报告在 live 模式仍隐藏，只剩任务上的数量；
- 没有可回看的证据列表、finding 复核入口或版本化报告。

**下一版目标：让一次 Task 的产出在刷新、重开历史页后仍然可查、可复核、可交付。**

## 2. 建议切法

不要一次放开 `full/` 的全部 57 个暂缓操作。按三条可独立验收的结果链走：

### M6.1 · 执行记录历史（先做，只读）

| 操作 | 接口 | 结果 |
|---|---|---|
| EXE-03 | `GET /api/tasks/{taskId}/intents` | 意图分页；`IntentPage`，元素与 `intent.updated` payload 同形 |
| EXE-05 | `GET /api/tasks/{taskId}/facts` | 事实分页；`FactPage` |
| EXE-07 | `GET /api/tasks/{taskId}/activity` | 活动时间线分页；`ActivityPage` |

这是最直接补齐 M5 遗留体验的一步：当前 `useExecutionRecords` 在 live 只靠事件累积，刷新后明细丢失。接入这三个列表后：

- 刷新 / 重新打开任务仍能看到历史意图、事实、活动；
- SSE 仍沿用，列表与事件用业务 id + version 合并，不能重复；
- `Execution` 快照上的计数仍可保留，但不再代替列表。

### M6.2 · 证据与发现只读

| 操作 | 接口 | 结果 |
|---|---|---|
| EVD-01 / EVD-02 | `GET /api/evidence` · `GET /api/evidence/{evidenceId}` | 证据列表与详情，可从 finding / fact / activity 跳转 |
| FND-01 / FND-02 | `GET /api/findings` · `GET /api/findings/{findingId}` | 候选 / 已确认 / 已驳回的发现列表、详情与复核历史 |
| EVD-03 / EVD-04（建议同批） | 证据预览 / 下载 | 任务产生的东西能真正打开核对 |

交付后，Web 用户才第一次能在 live 模式看到「发现了什么、依据是什么」。

### M6.3 · 复核与报告（结果交付）

- FND-03 `POST /api/findings/{findingId}/reviews`：把已有 `verifyFinding` 流程接成 API；
- RPT-01～05：列出任务报告、生成/更新快照、查看作业、按固定版本预览与下载；
- 一个任务一个稳定报告编号；首次生成和更新都追加版本；旧版本不因新一轮执行或复核而变。

### 暂不纳入本轮

- 知识库、设置写入、授权管理、多用户/ACL；
- EVD-05 收藏、EVD-06 证据导出、FND-04 发现导出（可后补）；
- TSK-10 任务配置编辑，以及手动 top-up（属于下一块「操作闭环」，不混入只读结果）；
- 新模型、新工具、自主循环模式。

## 3. 契约影响

- **不能改冻结的 `0.3.0-mvp.1`**。建议以增量版本 `0.4.0-results.1` 发布：保留原 30 个操作，再从 `docs/plans/frontend/api/full/` 挑选上面这组，重写/校对该版本的参数与示例。
- `full/` 的契约还标注着 `0.2.0-draft.2 / 前端提议 / 待确认`。可以复用 schema 和接口编号，但不能直接整份当成已实现承诺。
- M6.1 / M6.2 的只读操作未加入前，前端不能调用模拟版遗留的 `/tasks/{taskId}/intents`、`/facts`、`/activity` 路由。
- 事件：
  - M6.1 可直接复用已有的 `intent.updated` / `fact.created` / `activity.created`；
  - 如果 M6.2/M6.3 的列表要在页面打开时实时变化，需要把当前 `RESERVED` 的 `evidence.created` / `finding.updated` / `report.updated` 提升为 MUST 并接真实发送点；不做就只能在进入页面/手动刷新时拉取，需在契约里明确，不能假装有推送。

## 4. 数据与投影缺口（实现前必须拍板）

`full/` 的 DTO 比当前 core 记录丰富。以下是已确认的缺口，不要用假数据填满后声称完成：

| 区域 | 已有 | 缺口 / 待定 |
|---|---|---|
| Intent | 状态、revision、时间；`intent.updated` 已会构造完整 `Intent` | 列表筛选需要的持久 `nodeId` / `round`；目前 `claimed_by` 会在 finish 后清空，`round` 只在 `task_runtime` 当前值。要把列表过滤做正确，需存下或可追溯当时的 node / round（或裁剪 filter 范围并写明）。 |
| Fact | source、confidence、evidenceRefs、时间；`fact.created` 已有完整 `Fact` | 同样缺持久的 `nodeId` / `round`；`links` 当前恒 `[]`。 |
| Activity | activity 行有数字 id、kind、actor、message；SSE payload 有 `eventId` | `Activity.eventId` 在列表和 SSE 必须是同一个稳定编号；当前数字 id 不对外，事件 id 由 events 表生成。建议加 `activity.event_id`（或稳定的 `act_<id>` 并同步改 SSE payload），否则刷新后列表与实时事件无法去重。 |
| Evidence | blob、sha256、mediaType、size、taskId、metadata、createdAt | `Evidence` 还要求 nodeId / title / type / source / summary / starred / state / downloadable / version。metadata 只能部分提供；需定义来源（工具入参 / intent / 节点）、默认字段，以及获取节点信息的可靠方式。EVD-05 收藏不在本轮时 `starred` 只能固定 false。 |
| Finding | candidate/verified/rejected、severity、summary、证据引用、revision、复核记录 | `Finding` 的 `advice`、`staleReportIds` 和 history 结构需要映射；`verifyFinding` 的入参 / 输出要按 FND-03 重新对齐（现有 service 是 `verdict + note + evidenceRefs`）。 |
| Report | `buildTaskReport()` + `formatTaskReportMarkdown()`（只读当前快照） | 没有 report 表、版本表、作业表；没有冻结快照的持久化。RPT-01～05 需要新迁移（建议 `reports` / `report_versions` / `report_jobs`）及生成作业；旧版本必须保持原样。 |
| 分页 | 现有 30 操作已有 cursor 规则与实现 | 新列表的 cursor、稳定排序、`total` 与过滤条件必须复用同一套约定，不能各自实现语义不一致的分页。 |

## 5. 建议的实现顺序

1. **契约草案**：从 `full/` 摘取 M6.1 + M6.2 的最小集合，写 `0.4.0-results.1`；同步 `events` 中要提升的事件等级；给前端确认。
2. **M6.1 后端**：抽出 `Intent` / `Fact` / `Activity` 共用的 DTO 投影（现在埋在 `web-m4.ts` 的事件发射里），补三个分页路由、过滤、404 和 SQLite 测试；处理第 4 节的持久字段。
3. **M6.1 前端**：`useExecutionRecords` 改用真实 `GET` 的 infinite query；保留 SSE 作为增量；验证刷新后仍有历史、列表与事件不重复。
4. **M6.2**：Evidence / Finding 只读接口与详情页，之后再加 FND-03 复核。
5. **M6.3**：报告存储、版本、作业和报告页；报告相关页面最后接。

每个阶段单独提交、单独验收；不要等全部做完才验证。

## 6. 验收（结果闭环的最低标准）

- 新库跑完一条任务后刷新任务详情：执行意图、事实、活动全部仍在，数量与 `/execution` 的计数一致；
- `Intent` / `Fact` 的 list 快照与 SSE 最新 payload 同 id、同 version，不倒退；`Activity` 的列表和 SSE `eventId` 相同，重放不重复；
- 从 finding 能打开 evidence，从 evidence 能回到 finding / task；
- 复核 finding 后状态变为 verified/rejected，历史留下一条 verification；报告标为 stale 并可以重新生成；
- 报告 `reportId + version` 的预览和下载是同一份冻结快照；生成新版本不改变旧版本；
- 所有新增 JSON 响应过 `0.4.0-results.1` 的 schema 校验；旧 30 操作和既有 22 MUST 测试全绿；
- 400/404/409/412/422 的边界按对应 full 文档写测试；未知 cursor、跨 task 引用、空列表、深分页都有用例。

## 7. 待确认

1. 是否接受「先 M6.1 执行记录历史，再 M6.2 证据/发现，最后 M6.3 报告」的顺序？
2. `Activity.eventId` 的稳定标识方案（新列还是 `act_<id>`，是否需要兼容旧数据）？
3. Evidence / Finding 的完整 full schema 字段是否都要一次交付，还是允许先裁剪本轮不需要的过滤器和写操作？
4. 报告是否需要异步作业（full 契约是作业模型），还是第一版同步生成、只做 `reportId + version` 的持久化？
