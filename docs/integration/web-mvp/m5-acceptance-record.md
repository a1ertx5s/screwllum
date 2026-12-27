# Web MVP M5 真实验收记录（进行中）

> 最后更新：2026-12-27 12:01 CST。本文是验收台账，**未打勾的项不是通过**。
> 基线提交：后端 `dfd47f1`（5 个 MUST 事件）、前端 `e63d31b`（live 适配）、文档 `23f7d70`；后续前端 Markdown 排版为 `f46ecb8`。
> 契约版本始终是 `0.3.0-mvp.1`，本轮没有新增路由或字段。

## 1. 目前结论

- M1–M4 的 30 个 Web 操作与 22 个 MUST 事件都已有实现。
- 脚本化（FakePi）自动化覆盖已绿：
  - 后端 `pnpm test`：112/112；
  - 前端 `typecheck`、63 项单测、8 组 live 联调（含 M5，及后续 Markdown 组的回归）；
  - Batch C/D 冒烟 `pnpm run web:smoke:batch-cd` 通过。
- 真实模型 + 真实授权 CTF Task 在 `dfd47f1` 的 3840 服务重启后继续跑了（03:00:27Z 起）：真实发出了 `intent.updated` 16 帧、`fact.created` 4 帧、`budget.updated` 30 帧、`activity.created` 131 帧；181 帧都用冻结 `EventEnvelope` 校验通过（0 invalid）。这补上了 4 个 task-scoped 新事件的真实模型证据。
- `session.focus_changed` 用真实 HTTP 新建草稿会话生成并被校验（`session_dd3abf4d27834843` → `task_76b9749f1fb340ca`，seq 1498，version 2）；它是真服务实测，但不是模型相关，不启动 Task。
- 隔离 home 完成了真实模型双 Task 并发 + `kill -9` 重启验收（3.4）：两个 Task overlap、重启后续跑、暂停不再自动恢复、并发审批通过；292 帧全部 schema valid。
- M5 仍不能签字：24h 保留期、更完整的崩溃恢复矩阵、日志脱敏审计和 as-built 文档最终状态还没有验收记录。

## 2. 已完成的自动化证据

| 项 | 结果 | 证据 |
|---|---|---|
| 冻结契约/30 操作/22 MUST 清单 | 通过 | `pnpm test` 的 contract 测试（frozen Web API contract exposes…） |
| 5 个新事件投影与 schema | 通过 | `packages/web-api/test/web-api-batch-cd.test.ts`：intent 1→2→3、fact.created、budget version 递增、activity.created、focus_changed |
| 后端全量 | 112/112 | `pnpm test`，2026-12-27 |
| 前端类型/单测 | 通过 | `pnpm --dir screwllum-ui typecheck`；`pnpm --dir screwllum-ui test`：63/63 |
| 前端 live 联调 | 8/8 | `pnpm --dir screwllum-ui test:live`，含 `batch-m5.mjs` 与 Markdown 的 batch-c 组 |
| M5 前端刷新合并 | 通过 | 24 activity + 12 budget 帧 → 4 次 execution GET；再追加 120 activity → 额外 0 次 GET |
| 脚本化 C/D 冒烟 | PASS | `pnpm run web:smoke:batch-cd` |
| 真实模型 + 服务重启后的 Task 续跑 | 通过 | 03:00:27Z 起，新代码发 4 种 task-scoped 新事件 181 帧；schema 校验 0 invalid |
| 真 HTTP focus 绑定 | 通过 | 新建会话 + 草稿 Task，seq 1498 `session.focus_changed`，payload version 2；随后同版本 `session.updated` |

说明：上述数字是 2026-12-27 本次复核时的结果；新增文档本身不会改变测试统计。

后续 `f46ecb8 feat(ui): render AI replies as Markdown` 只改前端：把 Pi 回复、历史回复和只读节点消息的 `text` / `summary` 按 GFM 排版（代码高亮、表格、复制等），未改后端、字段或 SSE。复测 `typecheck`、63 单测、8 组 live 通过；详见 [phase-6 · 6.7](../../plans/frontend/phase-6.md#chat-markdown)。

## 3. 历史现场证据

### 3.1 真实模型普通对话

见 [phase-6.md 的「真实模型对话复核」](../../plans/frontend/phase-6.md#real-model)：用 3840 的 live 页面和本机网关 `local-gateway/auto/deepseek-v4.1-flash`，两轮对话均成功流式完成。这一条只证明普通会话，不证明 Planner / Worker。

### 3.2 真实 CTF Task（跨 M5 重启续跑）

快照时间：`2026-12-27T03:39:44Z`（11:39 CST）。**只读查询，没有修改任务或触发执行**。

| 对象 | 值 |
|---|---|
| Engagement | `eng_a10d18efd4b14092` ·「CTF 授权 · 示例靶场」· policy `confirm_write` · active |
| Session | `session_48ea8608614c4a39` ·「CTF 验收 · 示例靶场」· version 7 |
| Task | `task_711b216bdc404238` ·「CTF 靶场入口侦察（worker 验收 2）」· paused · revision 6 |
| 授权范围 | 用户在本会话给出的 已授权的 CTF URL（host 限定；`allowed_risks: passive, active`） |
| 执行结果 | intents 15（done 7 / exhausted 3 / failed 4 / cancelled 1）· facts 21 · evidence 70 · findings 3（candidate） · nodeRecords 42 |
| 活动 / 审批 | activity 820 条 · approvals 112（approved 77 / expired 35） |
| 预算快照 | turns limit 25 / used 16 / reserved 4；toolCalls limit 130 / used 71 / reserved 0 |
| TaskRun | paused，reason `planner-failed:cancelled`（最后一段） |
| 节点 | worker-1/2/3 completed；planner failed；pi paused |

**Flag 证据**：

- `ev_c4efec6a36894bf6`，sha256 `cbdc4e7e97b40dcd145bf3feb27343663e466467bfa1e48a29f6097916ee1bdc`，536 bytes，创建于 `2026-12-27T02:29:09.891Z`。
- `finding_ea34932bf7b94a44`（candidate）引用了该 Evidence 与相关 facts；另两条 finding 也是 candidate。flag 明文不写进本文档。

这组数据证明了：真实模型的 Planner 和 Worker 真的运行过、工具走审批、Evidence/Finding 正常、预算耗尽会暂停。

该 Task 的早期阶段（02:26Z–02:57Z）早于 `dfd47f1`。3840 在 11:00 CST 重启并加载 `dfd47f1` 后，上午 11:00:27（03:00:27Z）它从旧游标继续，新事件从 seq 1250 开始出现：

| 新事件 | 帧数 | seq | 时间范围（UTC） |
|---|---:|---:|---|
| `intent.updated` | 16 | 1250–1467 | 03:00:27–03:24:09 |
| `fact.created` | 4 | 1332–1452 | 03:05:55–03:21:35 |
| `budget.updated` | 30 | 1253–1491 | 03:00:27–03:24:15 |
| `activity.created` | 131 | 1251–1495 | 03:00:27–03:26:37 |

用 `loadContract().validator` 对这 181 帧逐条跑 `validateSchema('EventEnvelope', frame)`：**0 invalid**。`activity.created` 的 `payload.eventId` 也与 frame.eventId 一致。

说明：03:24Z 的 resume/pause、03:26Z 的审批过期也发生在这些 seq 范围内；该 Task 最终 paused（`planner-failed:cancelled`）。上表是 11:39 CST 的快照，状态和计数不是最终结论。重启续跑是 M5 恢复场景的一个实例，不等于完整崩溃恢复矩阵。

### 3.3 `session.focus_changed` 真实 HTTP 实测

CTF Task 本身没有再次绑任务/切换 focus，所以该次续跑没有 `session.focus_changed`。为了验证这个事件，2026-12-27 11:42 CST 执行了一次不启动 Task 的 live HTTP 绑定：

- `POST /api/sessions`（Idempotency-Key `m5-focus-session-20261227`）→ `session_dd3abf4d27834843`，初始 version 1；
- `POST /api/tasks`（clientRequestId `m5-focus-task-20261227`）→ 草稿 `task_76b9749f1fb340ca`；未 start；
- 事件顺序：seq 1497 `session.updated` → **seq 1498 `session.focus_changed`** `{activeTaskId: task_76b9749f1fb340ca, version: 2}` → seq 1499 同版本 `session.updated` → seq 1500 `session.task_bound`；
- 该 frame 经 `EventEnvelope` schema 校验 valid；session 详情 `activeTaskId` 和 version 均为 2。

这是真实服务/SQLite/HTTP 的结果，不是脚本化 fake runtime；focus 事件本身与模型无关。该验收造了一个未启动的 draft 和一个新 session，留在临时验收 home 中（不进入测试断言）。

此外，`batch-m5.mjs`（FakePi + 真 HTTP/SQLite/SSE/浏览器）已验证 5 个事件完整交互：focus 不改变当前路由/收件人/草稿；intent 1→2→3；fact 一条；budget 连续版本；activity 本地最多 100 条、重放不重复、120 帧追加不产生 execution GET。

### 3.4 隔离 home：真实模型双 Task 并发 + `kill -9` 重启

2026-12-27 11:57–12:00 CST。使用独立 home `/tmp/screwllum-m5-concurrency-example/home`、独立端口 3850 和同一真实网关模型 `local-gateway/auto/deepseek-v4.1-flash`；**没有改 3840 的 CTF home**。Session `session_e232e7875dc34105`，新授权 `eng_b3d7efcdfaa74fce`（policy `confirm_write`，同一个已授权 CTF URL）。

**A/B：kill -9 时仍在 run，重启后继续**

| Task | 启动预算 | kill 前（03:58:02Z） | 重启后结果 |
|---|---|---|---|
| A `task_2de5cc97ee5143cb` | workers 2 / turns 8 / calls 16 | active，planner running，usedTurns 0 | paused `planner-no-new-intents`；intents 2 / facts 2 / evidence 2 / activity 38；turns used 3 reserved 1，calls used 2 |
| B `task_cc2d14089c4f4e85` | workers 2 / turns 8 / calls 16 | active，planner running，usedTurns 0 | paused `planner-no-new-intents`；intents 1 / facts 1 / evidence 1 / activity 26；turns used 2 reserved 1，calls used 1 |

- 03:58:02Z 对进程执行 `kill -9`（非 graceful）。两个 task 的 status 当时都为 `active`。
- 03:58:09Z 重启后两个 `task_runs` 都以 active 重新启动（started_at 03:58:09.341/.358）。事件流在 03:58:09.367Z 出现 A、B **同时有 worker running**（由 `execution.node_updated` 重建），随后 03:58:23/27 分别 paused。
- 重启后事件流中，A 有 2 个 intent（每个 1→2→3 的连续版本）、2 个 fact、17 帧 budget.updated；B 有 1 个 intent、1 个 fact、13 帧 budget.updated。**任务之间没有串**（taskId / payload.taskId / nodeId 全部对应；A、B 的 seq 交错）。
- 3.4 这组 A/B 阶段 session 154 帧用 `EventEnvelope` 校验，**0 invalid**。

**暂停中的 Task 不自动恢复**

A/B 都已 paused 后，把 3850 进程再次 `kill -9` 重启，等待 2 秒：两 task 的 status / revision / updated_at 不变（仍 paused），`task_runs` 仍是 ended 状态，事件 max seq 仍 154（0 新帧）。这验证了重启扫描只恢复 active，不碰 paused。

**C/D：并发审批**

为了强制走人工审批，只在**隔离库**把该 engagement 的 `auto_approve_risks_json` 临时改回 `[]`（默认 `confirm_write` 会自动放行 passive），再创建两个新 Task（C `task_cd1f7d0ebbd14aed`、D `task_ab714176e20c4e19`；workers 1 / turns 6 / calls 8）并在 03:59:48 同时启动。

- 两 task 各请求 1 个 passive 审批（`apr_e5fd8dc1dbcf4b60` → C，`apr_012b82a610ea4e53` → D），requested_at 03:59:57.538/.746Z。
- 两个审批在同一次轮询中用 `if-match` 提交（decided_at 03:59:58.770/.762Z，version 1→2），都 200 approved；之后 C 于 04:00:08.698、D 于 04:00:10.462 paused。
- 两 task 最终各 1 intent / 1 fact / 1 evidence / 1 approved approval / activity 26，预算 turns used 3、calls used 1。

**全量与双 SSE reader**

- 4 个 task 的 session 共 292 帧：`activity.created` 112、`budget.updated` 54、`intent.updated` 15、`fact.created` 5，以及既有 task/node/approval 事件。292 帧逐条 `validateSchema('EventEnvelope', frame)` → **0 invalid**；所有 task 事件的 taskId、payload.taskId（有该字段的类型）、nodeId 一致，非 task 的只有 session.updated/focus_changed。
- 两个并发 `GET /api/events?after=evt-f9c9f45e51f8-0` reader 从同一旧游标回放：各 292 帧、seq 1–292 连续、无重复，两路内容逐帧一致。未新开第二个 EventSource 类型。

隔离 home 与日志保留在 `/tmp/screwllum-m5-concurrency-example`，可用于复核；它是验收临时数据，不是 3840 现场。

## 4. M5 剩余关闭项

- [x] 真实模型在 `dfd47f1` 代码重启后继续一条 Task，产出 4 个 task-scoped 新事件（16/4/30/131 帧，schema 0 invalid）；`session.focus_changed` 用真实 HTTP 新建草稿会话覆盖（seq 1498）。
- [x] 一次服务重启后的 active Task 续跑与 orphan running intent 处理（03:00:27Z 起）。这只是一次实例。
- [x] 真实模型双 Task 并发：A/B kill -9 期间 active 后自动续跑；paused 不自动恢复；C/D 并发审批（3.4）。
- [ ] 更完整的崩溃恢复矩阵（不同执行阶段、租约竞态等；`web-mvp-implementation.md` M5.2 旧清单）。
- [ ] 24h 事件/幂等保留期、`stream.reset`、7d task request 清理的现场验证。
- [ ] 日志/事件脱敏审计（无 apiKey、无本地路径泄漏）。
- [ ] 更新 as-built 验收记录到 `docs/architecture.md` / README 的最终状态（当前 M5 仍标「进行中」）。

已完成的项以上方测试结果为准；下次验收继续往本节补 evidence、eventId 和命令输出。
