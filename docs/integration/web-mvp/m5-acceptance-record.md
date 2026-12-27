# Web MVP M5 真实验收记录（进行中）

> 最后更新：2026-12-27 11:40 CST。本文是验收台账，**未打勾的项不是通过**。
> 基线提交：后端 `dfd47f1`（5 个 MUST 事件）、前端 `e63d31b`（live 适配）、文档 `23f7d70`。
> 契约版本始终是 `0.3.0-mvp.1`，本轮没有新增路由或字段。

## 1. 目前结论

- M1–M4 的 30 个 Web 操作与 22 个 MUST 事件都已有实现。
- 脚本化（FakePi）自动化覆盖已绿：
  - 后端 `pnpm test`：112/112；
  - 前端 `typecheck`、60 项单测、7 组 live 联调（含 M5）；
  - Batch C/D 冒烟 `pnpm run web:smoke:batch-cd` 通过。
- 真实模型 + 真实授权 CTF 靶场已经跑过一条 Task（记录在 3.4）；但该次 Task **早于** `dfd47f1`，只能证明 M4 执行链路，不能当作 5 个新 MUST 事件的真实模型验收。
- M5 仍不能签字：真实模型在新事件代码上的复跑、崩溃恢复、保留期、并发/日志检查还没有完整验收记录。

## 2. 已完成的自动化证据

| 项 | 结果 | 证据 |
|---|---|---|
| 冻结契约/30 操作/22 MUST 清单 | 通过 | `pnpm test` 的 contract 测试（frozen Web API contract exposes…） |
| 5 个新事件投影与 schema | 通过 | `packages/web-api/test/web-api-batch-cd.test.ts`：intent 1→2→3、fact.created、budget version 递增、activity.created、focus_changed |
| 后端全量 | 112/112 | `pnpm test`，2026-12-27 |
| 前端类型/单测 | 通过 | `pnpm --dir screwllum-ui typecheck`；`pnpm --dir screwllum-ui test`：60/60 |
| 前端 live 联调 | 7/7 | `pnpm --dir screwllum-ui test:live`，含 `batch-m5.mjs` |
| M5 前端刷新合并 | 通过 | 24 activity + 12 budget 帧 → 4 次 execution GET；再追加 120 activity → 额外 0 次 GET |
| 脚本化 C/D 冒烟 | PASS | `pnpm run web:smoke:batch-cd` |

说明：上述数字是 2026-12-27 本次复核时的结果；新增文档本身不会改变测试统计。

## 3. 历史现场证据

### 3.1 真实模型普通对话

见 [phase-6.md 的「真实模型对话复核」](../../plans/frontend/phase-6.md#real-model)：用 3840 的 live 页面和本机网关 `local-gateway/auto/deepseek-v4.1-flash`，两轮对话均成功流式完成。这一条只证明普通会话，不证明 Planner / Worker。

### 3.2 真实 CTF Task（M4 基线；未覆盖 5 个新事件）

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

这组数据证明了：真实模型的 Planner 和 Worker 真的运行过、工具走审批、Evidence/Finding 正常、预算耗尽会暂停。但该 Task 于 `2026-12-27T02:26:38Z` 创建，早于 `dfd47f1`，当时还没有 5 个新 MUST 事件 —— 所以它**不是** M5 补齐事件的真实模型验收。该 Task 之后在 03:24Z 有恢复/暂停记录，状态和计数会继续变化；上表是冻结时刻的快照，不是最终结论。

### 3.3 5 个新事件的真实模型场景（待补）

目前只有 FakePi + 真 HTTP/SQLite/SSE/浏览器 的 `batch-m5.mjs` 验收和 `web-api-batch-cd.test.ts`：

- `session.focus_changed`：新任务绑定后 activeTaskId 更新，随后同版本 `session.updated`；
- `intent.updated`：Planner 创建（v1）→ Worker claim（v2）→ 完成（v3），nodeId 一致；
- `fact.created`：Worker 记录 fact 后收到；
- `budget.updated`：版本连续递增，最终与 `Execution.budget` 快照一致；
- `activity.created`：本地最多 100 条、payload.eventId 与 frame.eventId 一致、重放不重复。

还需用真实模型（同一个 gateway 或下一个可用模型）在新代码上跑一条新 Task 来补这一项，重点观察：事件是否仍然全部到达、正常续跑、`activity.created` 的真实量级与前端刷新合并。

## 4. M5 剩余关闭项

- [ ] 真实模型在新代码 `dfd47f1` / `e63d31b` 上重跑一条 Task，并记录 5 个新事件的 eventId 片段与计数。
- [ ] 真实模型下的多 Task 并发 / 重启恢复（`web-mvp-implementation.md` M5.2 旧清单）。
- [ ] 24h 事件/幂等保留期、`stream.reset`、7d task request 清理的现场验证。
- [ ] 日志/事件脱敏审计（无 apiKey、无本地路径泄漏）。
- [ ] 更新 as-built 验收记录到 `docs/architecture.md` / README 的最终状态（当前 M5 仍标「进行中」）。

已完成的项以上方测试结果为准；下次验收继续往本节补 evidence、eventId 和命令输出。
