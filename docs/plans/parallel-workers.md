# 并行 Worker（一个 Planner → 多个并发 Worker）

状态：已实现（2026-12-25）：默认 `maxWorkers=3`，`--workers 1..8` 可覆盖；`pnpm test`
49 个测试全部通过。

## 1. 目标

Planner 一轮可以创建多个 Intent；`task run` 按需同时启动多个 Worker 会话并行执行这些
Intent。仍由单一宿主调度器控制并发、预算、状态和收尾；Worker 不自行创建 Worker。

非目标（本阶段不做）：

- 后台 daemon、跨进程调度、分布式 Worker；
- 多个 Engine 同时驱动同一个 Task；
- Worker 之间共享实时对话或互相修改 Finding/Fact；
- Planner 在 Worker 仍在运行时重规划；
- 心跳续租/自动重领（保持现有租约语义，见 §5）。

## 2. 现状分析

### 2.1 已有基础

- Planner 已经可以一轮创建多个 Intent。数量上限是
  `min(4, normalTurnsAfterPlanner, toolCallsAvailable)`；所有 Intent 进入 `ready`，由
  `claimNextReadyIntent` 按 `priority DESC, rowid ASC` 选择。
- `claimNextReadyIntent(taskId, workerId, claimToken, ...)` 已经在 SQLite 事务中原子领取，
  `workerId` 参数可传任意值；只是 `EngineService.runTask` 当前固定传 `'worker-1'`。
- `BudgetService.reserve/settle` 是事务化原子操作，多个 Worker 并发争用同一 Task 的
  `turns`/`toolCalls` 预算时不会超卖。
- 每个 Worker 的 Pi 子进程拥有独立的 `RunControl`、AbortController、scratch 目录、工具
  结果缓存和完成 Promise；`PiRuntimeService.active` 是 `Set`，没有全局单 child 限制。
- Worker 执行后写 Fact/Finding；Planner 下一轮 snapshot 已包含最近 Facts 和 Findings 摘要。
- Worker 自己遇到 `toolCalls` 预算耗尽时已有 in-run wrap-up，并可被取消/计时器中止。

### 2.2 实际串行的地方

1. `runTask` 固定以 `worker-1` 领取一个 Intent，随后 `await runWorkerIntent`；一个 Worker
   完成后才进入下一轮循环。
2. `runningTasks` 防止同一 Engine 对同一 Task 重复 `runTask`；保留它，不变成“每个 Worker
   一个 runTask”。
3. Worker 的 turn 预算是“先 claim、后在 `runWorkerIntent` 中 reserve”。单并发下不会出问题，
   并发下可能出现已 claim 但 turn 不够，留下 `running` Intent 的风险。
4. wrap-up 和 Planner 的进入条件都假设当前没有在途 Worker。
5. `FakePiService` 现阶段只按顺序 `scriptIndex++` 提供脚本，缺少用于证明并发重叠的延迟/
   barrier 和并发度观测。

结论：数据库和 Pi 运行时已具备基础；主要工作是把 Engine 改成**有界并发调度器**，并正确
处理预算预留、屏障、wrap-up、取消与步骤计数。

## 3. 调度语义（建议采用）

### 3.1 并发模型

- 每个 `runTask` 一个调度器；该调度器最多同时运行 `maxWorkers` 个 Worker。
- 每个运行中的 Worker 对应一个已领取 Intent、一个独立 `workerAbort`、一个独立
  `screwPi.run` 子进程；worker id 使用槽位 `worker-1..worker-N`。
- 第一版 `maxWorkers` 取值范围 `1..8`，通过 CLI `--workers N` / 
  `EngineRunTaskOptions.maxWorkers` 传入。
- 默认 `3`；`--workers N` 可在 `1..8` 内覆盖，`--workers 1` 恢复逐条串行。
- 同一 Task 仍同时只允许一个 `runTask`（现有 `runningTasks` 锁）；不同 Task 的 runTask
  之间不新增全局上限（本阶段不做）。

### 3.2 主循环

每个调度 tick 的优先级：

```text
1. 如果有 Worker 完成：收结果、释放槽位、记录 steps 对应的 outcome
2. 如果 maxWorkers 有空槽且停止标志未置位：
     先为 Worker 预留 1 turn（必须留出 WRAPUP_RESERVE_TURNS）
     再原子领取一个 ready Intent；领取失败则释放 turn 预留
     启动 runWorkerIntent(..., turnReservation)
3. 如果没有运行中的 Worker：
     a. 有待执行 wrap-up（预算触发的屏障） -> enterWrapupOrStop 一次
     b. 达到 maxSteps -> 返回 max-steps-reached，不启动 Planner/新 Worker
     c. 没有 ready Intent -> 满足条件时运行一轮 Planner
     d. 预算不足 -> 进入现有 wrap-up/暂停路径
4. 如果只有运行中的 Worker（没有空槽或条件不满足）：
     等待至少一个完成；不启动 Planner，不启动 wrap-up
```

具体规则：

- **Planner 只在静默点运行**：没有 active Worker 且没有 ready Intent。Worker 完成后必须
  先 drain 当前队列；队列空后才 Planner。Planner 得到的是所有并发 Worker 已提交的 Facts/
  Findings。不在 Worker 运行中动态重规划。
- **ready 队列有 Intent 时不调用 Planner**，优先填满可用 Worker 槽位（与当前“先领取再规划”
  一致）。
- 一个 Worker 失败（业务失败）不阻止其他已启动 Worker 完成；之后仍按 ready 队列继续。
  调度器自身捕获到未预期异常时，停止派发新 Worker，等待在途 Worker 收尾后处理错误，绝不
  留下未 await 的 Promise。
- `runTask` 返回前必须保证所有已启动 Worker 都已 settle（成功、失败、取消或 wrap-up）。

### 3.3 预算与预检

- `turns`：把“预留 Worker turn”移到 claim 之前。调度器为待启动 Worker 预留 `turns: 1`，
  领取成功后把该 reservation 交给 `runWorkerIntent`，结束时 settle；领取失败则 release。
  这样并发下不会出现 claim 后 turn 不足。
- 任何派发前都必须保留至少 `WRAPUP_RESERVE_TURNS`（1）个 turn 给 wrap-up。例如 Planner
  用 1 turn、3 个 Worker 用 3 turn，则至少需要总 turns 5 才能三者并行并仍能 wrap-up。
- `toolCalls` 不在 Worker 派发时整块预留；每个实际工具调用仍由 ToolGateway 原子预留
  1 个 `toolCalls`。多 Worker 并发竞争时失败的一方得到 `budget_exhausted` 并进入自己的
  in-run wrap-up。
- 调度器在派发前检查剩余 `turns`/`toolCalls`；资源不足时不启动新 Worker。

### 3.4 预算耗尽的屏障

当前单 Worker 在 `runWorkerIntent` 返回 `budgetBlocked: true` 后，`runTask` 立刻调用
`enterWrapupOrStop`。并发时必须改成：

1. 任一 Worker 返回 `budgetBlocked`（或其工具调用已触发 toolCalls 耗尽）时，设置调度器
   `stopLaunching = true`，记录触发原因；**不再启动新 Worker**。
2. 等待所有已启动 Worker 完成。它们仍可调用 `record_fact`/`report_finding`，不能执行新的
   外部工具；工具预算已由 ToolGateway 原子封顶。它们各自的 in-run wrap-up 计时器继续生效。
3. 所有 active Worker 归零后，只调用**一次** `enterWrapupOrStop` / wrap-up Planner。不能
   因为两个 Worker 返回 budgetBlocked 而运行两次 wrap-up。
4. 尚未领取的 `ready` Intent 保留（沿用现有语义）；任务暂停后 `budget top-up` + resume，
   这些 Intent 继续执行。

若只是达到 `maxSteps`，不设置预算触发标志：drain 在途 Worker 后返回
`max-steps-reached`，任务保持 active。若在途 Worker 在步骤上限用尽时触发预算耗尽，
仍优先完成一次 wrap-up（与当前“预算耗尽后跑 reserved wrap-up”行为一致）。

### 3.5 取消与关闭

- 外部 `signal` abort：取消全部在途 Worker（各自 `screwPi` 发送 cancel + AbortSignal），
  await 所有 settle，清空 active map；不启动 Planner/wrap-up；返回 `aborted`。
- `ctx.fiber.dispose()` / Pi 插件关闭：PiRuntime 取消所有 child；Engine 必须 await 在途
  workers，不能让 `runTask` 提前返回或留下未处理 Promise。
- `runningTasks` 在 finally 中清理；清理时刻一定不晚于所有 Worker settle。
- Activity 的 worker 相关 data 增加 `workerId`（start/finish/budget 等），便于并发审计。

### 3.6 步骤计数与 API

- `steps` 定义保持为“本轮 runTask 已启动的 Planner 或 Worker 角色运行次数”；并发不改变
  一次 Worker 记 1 步。每次启动 Worker 前 `steps += 1`。wrap-up Planner 沿现有计数规则。
- 新增 `EngineRunTaskOptions.maxWorkers?: number`（默认 3，允许 1..8，非法值抛参数错误）。
- CLI：`task run <id> [--max-steps N] [--workers N] [--json]`。
- 返回仍为 `{ taskId, status, reason, steps }`；不增加每个 Worker 的明细（明细在 Activity /
  task show / finding list 中）。如果需要，只新增 `workerRuns` 之类汇总字段作为后续扩展。

## 4. 并发安全点与实现位置

| 点 | 现有能力 | 需要做的改动 |
|---|---|---|
| claim | `claimNextReadyIntent` 事务、`LIMIT 1`、claimToken fencing | Engine 用 `worker-{slot}`；保持单调度器串行调用 claim |
| turn budget | `BudgetService.reserve` 事务 | 在 claim 前 reserve；把 reservation 传入 Worker；失败 release |
| tool budget | ToolGateway 每次调用 reserve | 保持不动；并发输家走现有 budgetBlocked wrap-up |
| Intent 状态 | `finishClaimedIntent(claimToken)` | 每个 Worker 使用自己的 claimToken；并发完成互不覆盖 |
| Fact/Finding | 各自独立 id；Evidence 文件按 sha256 | 不改；同一 Finding 的重复候选由后续人工去重 |
| Worker snapshot | 启动时读取 recentFacts/findings | 保持启动时快照；并发 Worker 看不到彼此未写入的 Facts，Planner 在屏障后看到全部 |
| wrap-up | 单 Worker 返回后立即进入 | 增加 stopLaunching + drain barrier + 单次进入 |
| Pi runtime | 每次 run 独立子进程/控制 | 无需改协议；增加并发 smoke 测试 |
| Engine lock | `runningTasks` Set | 保持；不要为每个 Worker 创建独立 runTask |
| lease | 启动时 orphan recovery；无 heartbeat | 本阶段不扩展；文档标明长任务 lease 风险仍在 |

## 5. 工作包

### PW-0：接口与测试缝

- `EngineRunTaskOptions.maxWorkers`；CLI `--workers` 解析/校验/帮助。
- FakePiService 增加：可配置 `delayMs`/barrier、记录每个 script 的活动区间、当前/最大并发数；
  支持按角色提供并发脚本。
- Activity 相关 data 增加 `workerId`。

### PW-1：Worker turn reservation 重构

- 调度器在 claim 前 reserve Worker turn，保留 wrap-up reserve 不变。
- `runWorkerIntent` 接收已预留的 turn reservation；收敛 settle 到 `finally`（确保异常路径
  也结算或 release）。
- 补充 claim 失败/未启动时 release 的测试。

### PW-2：有界并发调度器

- 替换 `runTask` 的单 Worker `await` 循环：
  - active map（workerId → promise/outcome/abort），
  - 填充槽位、等待任一完成、处理 ready 队列，
  - 静默点 Planner 屏障，maxSteps 语义，外部 abort 取消全部并 await。
- 调度器自身异常路径：停止派发、drain 在途、清理 `runningTasks`。
- 显式 `maxWorkers=1` 时与原单并发行为一致；默认值为 3。

### PW-3：wrap-up、取消与并发预算

- 增加 `stopLaunching`/wrap-up trigger 状态；
- 预算耗尽屏障：drain 后在途 Worker 归零，再单次 `enterWrapupOrStop`；
- 确认每个 Worker 的 in-run wrap-up 计时器、toolCalls 封顶与共享 Task 预算不会重复扣账；
- 测试并发 abort、dispose、task 非 active、Worker 失败不影响兄弟 Worker。

### PW-4：测试、文档与回归

必须通过原有全部 42 个测试，并新增至少以下用例（当前总数 49）：

1. **3 个意图 / 3 个 Worker 并发**：Planner 创建 3 个 Intent，`maxWorkers=3`，FakePi 观测
   最大并发 = 3；三个 Intent 最终全部 done，Facts/Findings 汇总，steps = Planner 轮数 +
   Worker 数。
2. **2 槽位 + 4 个 Intents**：最大并发 ≤ 2，四个 Intent 都执行完，槽位按优先级补位。
3. **显式 1**：`--workers 1` 时逐条串行；不带参数时默认并发 3 路。
4. **turns 预留**：turns 足够 planner + 3 workers + wrap-up；验证 wrap-up 仍可运行且
   Worker 预留/结算不超卖。
5. **turns=5 / 两槽位**：Planner 一轮提出 3 个 Intent、`maxWorkers=2` 时，槽位释放后
   第三个 Worker 仍能执行；最后一个 turn 保留给 wrap-up。
6. **toolCalls 耗尽屏障**：一个 Worker 预算耗尽时另一个仍在运行；调度器不立即跑 wrap-up，
   等另一个完成，只运行一次 wrap-up planner；两个 Worker 的 Fact 都保留。
7. **取消**：3 个 Worker 在途时 abort，全部取消并 settle，无 active child、无未完成 Promise、
   `runningTasks` 清空。
8. **Pi 服务并发 smoke**：真实 Pi 子进程同时启动 ≥2 个 run，active count 达 2 并全部收尾；
   验证 runtime 层不是隐性单并发。
9. CLI `--workers` 非法值/边界值测试；帮助文本、README 更新。

建议新增测试放：

- `packages/host/test/engine-parallel.test.ts`（调度、预算、屏障、取消）；
- `packages/plugin-pi/test`（双 run 并发 smoke）；
- `apps/cli/test`（`--workers` 传递与校验）。

## 6. 风险与取舍

- **并行 Worker 会加快消耗 turn/toolCalls**：预算是共享账本，并行不改变总额；用户要并行
  3 Worker 时至少准备 planner + 3 worker + wrap-up 的 turns。文档必须给示例。
- **并发 Worker 事实可见性延迟**：Worker 启动时快照读取已有 Facts/Findings；同时运行的
  Worker 看不到彼此新记录的内容。采用“批次结束 → Planner”屏障解决，不在 Worker 之间
  共享实时状态。
- **重复探索/重复 Finding**：Planner 虽然按 dedupeKey/摘要去重，但不同 Worker 可能独立
  得到相同结果；可接受，后续可做 Finding 去重，但不影响本阶段并行调度。
- **预算耗尽的收尾延迟**：一个 Worker 触发耗尽不会立刻强杀其他 Worker；等待它们完成
  各自 in-run wrap-up/正常结束，保证已观察 Facts 有机会写回。wrap-up 计时器与 abort
  仍需测试。
- **lease/崩溃恢复**：不引入 heartbeat；并行不改变“进程崩溃后上次 running 在下次
  runTask 开始被标记 failed”的现状。长任务仍可能超 lease，这是独立待办。
- **资源**：每个 Worker 是一个 Pi 子进程；上限 8 是资源保护。后续可增加全局上限或配置项。
- **执行边界**：Bash 目标门按用户决策放在最后；并行本身不扩大或缩小它的权限。

## 7. 验收标准

- 默认 `maxWorkers=3` 时现有测试全部通过，且显式 `maxWorkers=1/2` 的边界行为正确。
- `--workers 3` 在 Planner 产生 3 个 Intent 时，确实有 3 个 Pi Worker 子进程在重叠时间
  执行（用 FakePi 并发观测 + Pi runtime smoke 双重验证）。
- 任一时刻每个 Task 的 active Worker 数不超过 `maxWorkers`；所有 Worker 在 `runTask`
  返回前 settle。
- 预算不超卖，至少保留一个 wrap-up turn；预算耗尽后只执行一次 wrap-up。
- 取消、dispose、Worker 失败不会留下悬挂进程/Promise。
- README/CLI help/plan 状态更新。

## 5.1 实现结果备注

- 修正了原计划对 turns 的示例推导：Planner 已按可用 turns/toolCalls 限制
  `maxNewIntents`，释放的槽位会补位执行剩余 ready Intent。因此验证的是
  `turns=5 / maxWorkers=2` 时三个 Worker 全部执行且 wrap-up 仍保留最后一个 turn。
- 默认 3 已在引擎、CLI help 与 README 生效。新增测试覆盖默认 3 路、显式 2 路补位、显式
  1 路串行、wrap-up turn 预留、toolCalls 耗尽 drain 屏障、取消清理，以及 Pi runtime
  双 session 并发 smoke。
- 并发 Worker 的启动快照语义保持不变：同一批 Worker 不共享实时中间 Fact/Finding；
  Planner 在批次屏障后看到所有已写入结果。
