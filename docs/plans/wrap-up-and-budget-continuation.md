# Wrap-up 与预算续跑开发计划

状态：已实现（WP-1..WP-5，2026-12-25）；当时 35 个测试通过，后续 Pi 原生工具工作包完成后为 39 个  
日期：2026-12-25  
范围：M2b 控制面正确性；替代当前“预算耗尽立即暂停”的硬停止路径。

## 1. 背景与问题

当前 P0 已经做到：

- ToolGateway 返回结构化 `errorCode`，包括 `budget_exhausted`；
- Worker 的 `http_probe` 遇到 `toolCalls` 预算耗尽时，Engine 立即中止该 Pi 运行；
- Intent 标记为 `exhausted`，Task `paused`；
- `target_response` / `tool_output` Fact 必须引用 Evidence；
- Planner 在剩余预算不足以覆盖一轮时不再运行。

但这会丢失本轮尚未写回的成果：

1. Worker 在当前上下文里已经观察到、但还没来得及 `record_fact` 的内容，随中止一起丢失；
2. 预算只剩最后一个 turn 时直接暂停，不进行总结；
3. 没有一次强制收尾的 Planner 来把本轮 Facts 整理成 checkpoint；
4. 同一个 Task 不能追加预算，暂停后无法在原来的 Fact/Evidence 基础上继续迭代。

ARTEX 的对应做法是：

- 预留 wrap-up reserve；
- 预算接近耗尽时停止新的探测，让 Worker 写回未记录的资产、事实和 checkpoint；
- 做一次强制 wrap-up Planner；
- 预算耗尽后不再派新探索任务，而是明确停住。

本计划实现同样的**目标**，但不复制 ARTEX 的自适应 token/cost 估算、完整 wrap-up 状态机和代码。

## 2. 目标

### 2.1 必须达成

1. Worker 在 toolCalls 预算耗尽时，仍能用本轮已产生的 Evidence 写回 Facts；
2. 写回完成后 Intent 进入 `exhausted`，Task 最终 `paused`；
3. 在 Task 还有预留 turn 时，运行一次 wrap-up Planner，保存可读的 checkpoint；
4. 同一 Task 在操作员追加预算并 `resume` 后，下一轮 Planner 能看到上一轮的 Facts 和 checkpoint；
5. 收尾阶段绝不调用 `http_probe` 或任何新的外部动作；
6. 重复运行不会在已收尾且未加预算的 Task 上再次调用模型；
7. 现有 P0 回归测试（不伪造无证据观察 Fact、预算耗尽不假装完成）继续成立。

### 2.2 非目标

- 不加入新的扫描能力、自定义请求头或 POST；
- 不做多 Worker、daemon、心跳续租和完整崩溃恢复；
- 不在本工作包内实现 token/wallClock 预算的精确扣减；它们以后接入时复用同一个 wrap-up 入口；
- 不自动给任务追加预算，不自动 resume；
- 不做 Finding/验证/报告（M3）。

## 3. 核心设计

### 3.1 预算保留

新增常量：

```text
WRAPUP_RESERVE_TURNS = 1        // 留给一次 wrap-up Planner
```

保留规则（只作用于当前已有的 turns/toolCalls 账本）：

- 可探索 turn = `turns.available - WRAPUP_RESERVE_TURNS`；
- 启动作业（正常 Planner 或 Worker）前，不能动这个保留 turn；
- 正常 Planner 的预检条件改为：
  - 可探索 turn 至少 2（一轮 Planner + 至少一轮 Worker）；
  - `toolCalls.available >= 1`；
- 一轮 Planner 最多新增的 Intent 数：

```text
maxNewIntents = max(0, min(4, 可探索 turns 扣除本轮 Planner 后的数量, toolCalls.available))
```

- 如果存在 ready Intent，但可探索 turn 已经不够启动一个 Worker，则不再领取正常 Worker，而是进入 wrap-up；
- 如果没有任何历史（没有 Intent，也没有 Fact），且可探索 turn 不足，则和现在一样直接暂停，不把最后一个 turn 花在没有内容的总结上；
- wrap-up Planner 最多运行一次，消耗保留的 1 个 turn。

预算账本仍在 SQLite；本阶段用简单固定保留，不做 ARTEX 式自适应估算。

### 3.2 进入 wrap-up 的触发条件

满足以下任一条件，且存在至少一个历史 Intent 或 Fact，且还有至少 1 个可用 turn：

1. `toolCalls.available == 0`；
2. 可探索 turn 已经不足以启动下一轮正常 Planner（`< 2`）；
3. 可探索 turn 已经不足以启动下一个正常 Worker（`< 1`）；
4. 当前 Worker 的 `http_probe` 返回 `budget_exhausted`。

触发时：

- 在 `task_runtime` 记录 `wrapup_phase = 'wrapup_pending'` 和 `wrapup_reason`；
- 写 Activity `wrapup.started`；
- 不再进入新的正常探索循环。

若 `turns.available == 0` 或没有任何保留 turn 可用，则不能运行 wrap-up Planner，直接写入
`wrapup_phase = 'stop_without_wrapup'` 并暂停，说明原因。

### 3.3 Worker 内收尾（保留当前上下文）

这是避免“本轮产出丢失”的关键。预算耗尽不能马上 abort：当前 Pi 会话里的观察只有在同一会话里
才能写回。

新的 `http_probe` 触发 `budget_exhausted` 时：

1. Engine 设置 `workerWrapUp = true`，**不立即 abort** Pi 运行；
2. 向模型返回明确的 wrap-up 结果：

```text
Tool budget is exhausted. Do not call http_probe again.
Write any observations you already made with record_fact using existing evidenceRefs,
then finish. Do not claim anything you did not observe.
```

3. 之后的工具调用只允许 `record_fact`；
4. 任何 `http_probe`（或未来的外部能力）调用都直接在 Engine Handler 返回
   “wrap-up 模式不允许新探测”的错误，不再调用 ToolGateway；
5. `record_fact` 不消耗 `toolCalls`，但继续执行现有的 Evidence、source、confidence 校验；
6. wrap-up 模式需有上限：例如最多接受 8 次 `record_fact`、最多 60 秒收尾时间；超过后
   中止 Pi 会话。上限写入常量并测试，避免模型写事实写到无限循环；
7. Worker 运行结束后，如果 `workerWrapUp == true`：
   - Intent 标记为 `exhausted`，不标为 `done`；
   - 已成功写入的 Facts/Evidence 保留；
   - 进入 Planner wrap-up，而不是继续 claim 下一个 Intent。

如果 Worker 在预算未耗尽的情况下正常完成，仍按原逻辑标记 `done`，但也会检查是否已经
进入“只剩保留预算”的状态；若是，下一轮不开始正常 Planner，而是走 wrap-up Planner。

### 3.4 Planner wrap-up

进入 wrap-up 后，用保留的 1 个 turn 运行一个受限 Planner 会话：

- 角色仍是 `planner`，但 system prompt 明确为 wrap-up：
  - 不探测、不调用 `http_probe`；
  - 不再新增正常探索 Intent；
  - 只整理已经持久化的 Facts、Intent 状态和未完成方向；
- 只提供一个内部工具 `screw_record_checkpoint`；
- snapshot 包含：
  - Task 标题、描述、Goals；
  - 本轮 wrap-up 原因和剩余预算；
  - 所有 Intent 的摘要与状态（重点未完成/ready/exhausted）；
  - 最近的完整 Facts（summary、detail、source、confidence、evidenceRefs）；
  - 之前最近的 checkpoint（如果有）。

`screw_record_checkpoint` 的输入和校验：

```ts
interface TaskCheckpointInput {
  summary: string;          // 1..2000 字符
  nextSteps?: string[];     // 最多 8 条，每条 1..500 字符
  openQuestions?: string[]; // 最多 8 条，每条 1..500 字符
}
```

Host 校验后写入 `task_checkpoints`，并写 Activity `wrapup.checkpoint-recorded`。

如果模型没有调用工具、调用失败或返回不合法：

- Host 生成一个确定性 fallback checkpoint，至少包含：
  - 已有 Facts 的摘要列表；
  - 仍为 ready 的 Intent 摘要；
  - `wrapup_reason`；
- 标记 `origin: 'host_fallback'`，不要伪装成模型总结。

wrap-up Planner 完成后：

- `task_runtime.wrapup_phase = 'wrapup_done'`；
- Task 通过 `transitionTask(..., 'pause', 'engine')` 进入 `paused`；
- 写 `wrapup.finished` Activity；
- `runTask` 返回 `{ status: 'paused', reason: 'wrapup-complete', steps }`。

### 3.5 预算追加与继续同一 Task

新增 CLI 与服务 API：

```bash
screwllum budget top-up <task-id> \
  --turns 4 --tool-calls 6 [--tokens 50000] [--wall-clock-ms 300000] [--json]
```

语义：

- 只增加指定维度的 `limit`，保留原有 `used` 和 `reserved`；
- 只允许在 Task 为 `paused` 时操作（避免和正在运行的 turn 竞争）；
- 只支持正整数的增量；
- 写 Activity `budget.topped-up`，记录 before/after limit 和操作员；
- Task 级追加不修改 Engagement 的默认 budget，不影响未来新 Task；
- 追加成功后，把 `task_runtime.wrapup_phase` 重置为 `exploring`、清除 wrapup reason；
- 操作员随后显式执行 `screwllum task resume <task-id>` 和 `screwllum task run <task-id>`；
- 如果没有追加预算就再次 `task run`，Engine 看到 `wrapup_done` 会直接返回/暂停，
  不调用任何模型，避免重复收尾消耗。

下一轮 Planner snapshot 增加最近 checkpoint：

```json
{
  "lastCheckpoint": {
    "summary": "...",
    "nextSteps": ["..."],
    "openQuestions": ["..."],
    "createdAt": "..."
  }
}
```

这样下一轮由旧 Facts + checkpoint 接着规划，不需要重新创建 Engagement。

## 4. 状态与数据模型

### 4.1 数据库迁移 v5

```sql
ALTER TABLE task_runtime ADD COLUMN wrapup_phase TEXT NOT NULL DEFAULT 'exploring';
ALTER TABLE task_runtime ADD COLUMN wrapup_reason TEXT;
ALTER TABLE task_runtime ADD COLUMN wrapup_started_at TEXT;
ALTER TABLE task_runtime ADD COLUMN wrapup_completed_at TEXT;

CREATE TABLE task_checkpoints (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  summary TEXT NOT NULL,
  details_json TEXT NOT NULL,
  origin TEXT NOT NULL,            -- 'planner' | 'host_fallback'
  created_at TEXT NOT NULL
);

CREATE INDEX idx_task_checkpoints_task_created
  ON task_checkpoints(task_id, created_at);
```

`task_runtime.wrapup_phase` 取值：

```text
exploring
wrapup_pending
wrapup_done
stop_without_wrapup
```

Task 的现有状态机不新增状态；`active/paused/closing/...` 继续由现有 `Task` 状态机管理。

### 4.2 领域对象

在 `packages/core` 增加：

```ts
interface TaskCheckpoint {
  id: string;
  taskId: string;
  summary: string;
  nextSteps: string[];
  openQuestions: string[];
  origin: 'planner' | 'host_fallback';
  createdAt: string;
}
```

### 4.3 服务与文件

| 位置 | 改动 |
|---|---|
| `packages/core/src/domain.ts` / `runtime.ts` | checkpoint 类型；wrap-up 常量；必要时新增结果 reason 类型 |
| `packages/host/src/store.ts` | migration v5、checkpoint 表 |
| `packages/host/src/repositories.ts` | `CheckpointRepository`；`TaskRuntimeRepository` 的 wrap-up 读写/重置方法 |
| `packages/host/src/budget.ts` | `topUp(scope, amounts)`；只增不改 used/reserved；Activity |
| `packages/host/src/engagement.ts` | 记录/读取 checkpoint；`TaskDetails` 增加最近 checkpoint |
| `packages/host/src/engine.ts` | 预算保留、wrap-up 触发、Worker in-run wrap-up、wrap-up Planner、下一轮 snapshot |
| `apps/cli/src/commands.ts` | `budget top-up`；`task show` 展示 wrap-up 原因和 checkpoint |
| `packages/testkit` | 如需，给 FakePi 增加可从工具结果动态取值的 argument 占位/回调，以测试 wrap-up 的 evidenceRefs |

## 5. 实施顺序（每个工作包可独立提交）

### WP-0：冻结语义与测试清单（已完成于本计划）

- 确定保留 1 个 turn；
- 确定“先 in-run 收尾，再 Planner wrap-up，最后 pause + top-up”；
- 确定不自动 resume、不自动 top-up、不新增外部动作。

### WP-1：数据和预算基础

- migration v5；
- `TaskCheckpoint` 类型与 repository；
- `TaskRuntimeRepository` 的 wrap-up 状态；
- `BudgetService.topUp` 与 CLI `budget top-up`；
- 测试：top-up 只允许 paused Task、used/reserved 不变、重置 wrap-up 状态。

### WP-2：Worker in-run wrap-up

- 把当前“预算耗尽立即 abort”改为进入 Worker wrap-up 模式；
- 禁止新的外部工具调用，允许带有效 Evidence 的 `record_fact`；
- wrap-up 次数/时间上限；
- Intent 最终标记为 `exhausted`；
- 更新 P0 回归测试。

### WP-3：Planner wrap-up 与 checkpoint

- 预留 turn 的预算扣减；
- wrap-up Planner session、system prompt、`screw_record_checkpoint`；
- checkpoint 持久化、fallback；
- Task pause reason `wrapup-complete`；
- 下一轮 Planner snapshot 读取 `lastCheckpoint`。

### WP-4：CLI/可观测性/文档

- `task show` 展示 wrap-up 原因、checkpoint 与 open next steps；
- `budget top-up` 帮助文本；
- README、design.md 与 Activity 事件说明；
- 不新增 daemon 或自动恢复。

### WP-5：验收与回归

- 把这次 CTF 的成功路径保留为回归场景；
- 确认预算耗尽时不会丢未写回事实，也不会无限收尾；
- 确认 top-up 后能从 checkpoint 继续，且不重跑已完成的 Intent。

## 6. 验收测试

### 6.1 必测场景

1. **toolCalls 耗尽后仍能写 Fact**
   - 预算 `toolCalls=1`，Worker 先成功探测一次，第二次 `http_probe` 返回 `budget_exhausted`；
   - Worker 收到 wrap-up 提示后，用第一次返回的 `evidenceId` 调用 `record_fact`；
   - 断言：Fact 数量为 1，evidenceRefs 正确；Intent 为 `exhausted`；没有第二次外部执行。

2. **wrap-up 模式禁止新的探测**
   - 进入 wrap-up 后再调用 `http_probe`；
   - 断言：不产生新的 Evidence、不调用 executor、不消耗 `toolCalls`。

3. **保留 turn 只用于 Planner wrap-up**
   - 构造剩余 turns 只够保留量的场景；
   - 断言：不再启动正常 Planner/Worker；wrap-up Planner 正好运行一次并消耗保留 turn。

4. **wrap-up checkpoint**
   - 模拟带 Facts 的 wrap-up Planner 返回 `screw_record_checkpoint`；
   - 断言：`task_checkpoints` 有记录，Task 暂停，`runTask` reason 为 `wrapup-complete`。
   - 模拟模型不返回 checkpoint：断言生成 `host_fallback` checkpoint。

5. **重复 task run 不重复收尾**
   - 在 `wrapup_done` 且未 top-up 时再次 `task run`；
   - 断言：不调用 Pi、不产生新的 turn 消耗。

6. **top-up 后同 Task 继续**
   - 给 paused Task 增加 turns/toolCalls，`resume` 后 `task run`；
   - 断言：下一轮 Planner snapshot 包含 `lastCheckpoint`；沿用旧 Facts；已 done/exhausted 的 Intent 不重跑；新探测正常受预算限制。

7. **现有 P0 回归**
   - 预算不足时不造无 Evidence 的 observation；
   - `inference` 必须是 inferred；
   - Planner 不超过剩余预算地产生 Intent；
   - 不能使用 `operator_input` 绕过 Worker Fact 规则。

### 6.2 现有测试改动的预期

- 现有“http_probe budget exhaustion aborts Worker ... no Fact”测试改为断言：
  - Worker 可以在 wrap-up 模式写入带 evidence 的 Fact；
  - 最终 Intent 仍为 `exhausted`；
  - 不产生进一步的 http_probe。
- “turns cannot cover plan plus one Worker”保留为无历史任务时的 preflight 行为；
- 现有测试必须全部继续通过，并新增 wrap-up 相关测试（实施时 35 个测试全部通过）。

## 7. 默认决定与待确认项

本计划建议直接采用以下默认值：

- wrap-up reserve = 1 个 turn，只给 Planner wrap-up；Worker 在其已获得的 run 内收尾；
- 不自动追加预算、不自动 resume；
- 预算只做 task-level top-up，不改变 Engagement 默认值；
- checkpoint 是新持久化对象，不塞进 Fact 里；
- token / wallClock 精确扣减另开工作包，但未来触发时沿用同一 wrap-up phase。

需要产品确认但不阻塞 WP-1 的点：

1. `budget top-up` 是否允许给 token/wallClock 也补额度（当前计划：接口保留四个单位，但仅 turns/toolCalls 立即生效）；
2. checkpoint 是否需要在 TUI 中独立显示为“本轮总结”（当前计划：先 CLI `task show` 展示）。

## 8. 完成定义

当且仅当以下条件都成立，本工作包完成：

- 一次 toolCalls 耗尽的 Worker 仍能写回至少一个 Evidence 支持的 Fact；
- 超出探索预算后不再有新的 http_probe；
- 若能保留 budget，wrap-up Planner 运行一次并保存 checkpoint；
- Task 以 `wrapup-complete` 暂停，重复运行不再消耗模型调用；
- 操作员 top-up + resume 后，同一 Task 的下一轮能读到 checkpoint 与旧 Facts 并继续；
- 新增与既有测试全部通过，文档更新。
