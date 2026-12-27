# Web MVP M5：5 个补齐 MUST 事件 · 前端适配单

> 面向已接入 live SSE 的前端同学。
> 后端提交：`dfd47f1 feat(web): emit remaining five MUST events`。
> 前端落地：`e63d31b feat(ui): adapt live mode to five MUST events`（2026-12-27，已实现本单）。
> 契约仍是 **`0.3.0-mvp.1`**：没有新增路由、字段或 SSE 协议。

## 1. 结论先行

此前只在 OpenAPI 的 MUST 清单里、运行时从未发出的 5 个事件，现在都有真实发送点：

```text
session.focus_changed
intent.updated
fact.created
budget.updated
activity.created
```

至此 22 个 MUST 事件全部有实际发送点。`screwllum-ui/src/api/events.ts` 已经监听了这 5 个 type，不需要新建 EventSource。

`e63d31b` 的 live 消费端（`src/api/liveEvents.ts` + `src/api/liveExecution.ts`）：

| 事件 | 现在 live 处理 | 状态 |
|---|---|---|
| `intent.updated` / `fact.created` / `budget.updated` | 按版本把记录/预算合入 execution 缓存，100 ms 合并刷新 | 已实现；见 4.4 |
| `activity.created` | 按 `eventId` 写本地有界 activity 列表，不额外 GET | 已实现 |
| `session.focus_changed` | 显式 case；只合 `activeTaskId` / `version`，同版本忽略 | 已实现 |

回归测试：`screwllum-ui/tests/live-execution.test.ts`（单测）与 `screwllum-ui/tests/batch-m5.mjs`（live 联调）。

所有事件均为既有 `EventEnvelope`：`eventId / type / occurredAt / sessionId / taskId / turnId / nodeId / payload`。5 个事件的 `turnId` 都是 `null`；不要拿 turn 过滤。

## 2. 事件总览

| type | taskId | nodeId | payload schema | 什么时候来 |
|---|---|---|---|---|
| `session.focus_changed` | `null` | `null` | `SessionFocusChangedEventData` | 新任务绑定（`bindTask`）或显式切换 activeTask 且确实改变时 |
| `intent.updated` | string | string | `Intent` | intent 创建、被 Worker claim、finish、fail / orphan 恢复、手动 transition |
| `fact.created` | string | string | `Fact` | `recordFact` 成功时（Worker 或 Operator） |
| `budget.updated` | string | `null` | `BudgetUsage` | task 预算 reserve / settle / release / top-up 后 |
| `activity.created` | string | `null` | `Activity` | 追加一条属于 task 且已绑定会话的 activity 时 |

完整字段以冻结契约和 [events.md](../../plans/frontend/api/events.md) 的 MUST 章节为准。下面只写使用时的坑和本实现实际填的值。

## 3. 逐个事件

### 3.1 `session.focus_changed`

```json
{ "activeTaskId": "task_...", "version": 3 }
```

- 语义只有“Pi 当前关注的任务”。**不要**改当前浏览的任务、路由或消息的 `taskId`。
- 触发点：
  - `POST /api/tasks` 成功绑定任务（`bindTask`，activeTaskId 变为新任务），此时会先来 `session.focus_changed`，随后同一版本的 `session.updated` 也会来；
  - `setActiveTask` 显式切换 focus 时。activeTaskId 相同则 no-op，不 bump version、也不发事件。
- `version` 是 **session 资源版本**，不是 Task 版本。为此 `bindTask` / `setActiveTask` 现在会 `session.version + 1`；原来 `web-batch-b` 中 task 创建后的额外 `version = version + 1` 已移入 `bindTask`，净增次数不变（创建任务仍是 +1）。
- payload 只有这两个字段。不要用整个 payload 替换 `SessionDetail.session`；只合入 `activeTaskId` 和 `version`。若本地 `detail.session.version >= payload.version`，直接忽略。

`e63d31b` 已在 `applyLiveEvent` 的 `default` 前补：

```ts
case 'session.focus_changed':
  cache.setQueryData<S['SessionDetail']>(['session', event.sessionId], (detail) => {
    if (!detail || detail.session.version >= event.payload.version) return detail
    return {
      ...detail,
      session: {
        ...detail.session,
        activeTaskId: event.payload.activeTaskId,
        version: event.payload.version,
      },
    }
  })
  await cache.invalidateQueries({ queryKey: ['rooms'] })
  return
```

如果不补，会落进现有 `default` 的全量 invalidate（功能上也能刷新出来，只是刷新范围过大）。

### 3.2 `intent.updated`

```json
{
  "intentId": "intent_...",
  "taskId": "task_...",
  "nodeId": "node-worker-1",
  "round": 1,
  "title": "任务名",
  "summary": "意图摘要",
  "links": [],
  "version": 2,
  "updatedAt": "2026-12-27T03:00:00.000Z",
  "status": "running",
  "reason": null,
  "dependsOn": []
}
```

- `status`：`pending | ready | running | done | blocked | exhausted | failed | cancelled`。
- `version` 为 `intent.revision + 1`。新建（ready）是 1，claim 后 2，finish/fail 后 3。按 `intentId + version` 做 upsert；出现跳号或旧版本，一律重取，不要凭空补状态。
- `event.nodeId === payload.nodeId` 才应用。创建时是 `node-planner`，claim / finish 时是 `node-worker-N`。
- 当前实现里 `reason` 恒为 `null`、`dependsOn` 恒为 `[]`、`links` 恒为 `[]`（MVP 内部模型没有这些字段）；`title` 取任务名，`round` 取 `task_runtime.planner_round`。不要用这些字段做依赖图。
- `e63d31b` 起 live UI 用事件 payload 在客户端维护意图记录（最多 100 条），并在 execution 里更新 `intents` 计数。**`useExecutionRecords` 的 HTTP 查询仍是 `enabled: mockMode`**（见 `src/pages/Resources.tsx`），而且冻结契约没有 `/tasks/{taskId}/intents` 列表接口；live 列表刷新后会丢失，只能等新事件重新累积，这是当前 MVP 边界。

### 3.3 `fact.created`

```json
{
  "factId": "fact_...",
  "taskId": "task_...",
  "nodeId": "node-worker-1",
  "round": 1,
  "title": "任务名",
  "summary": "事实摘要",
  "links": [],
  "version": 1,
  "updatedAt": "2026-12-27T03:00:00.000Z",
  "source": "inference",
  "confidence": "inferred",
  "evidenceIds": []
}
```

- `source`：`target_response | tool_output | third_party_intel | operator_input | inference`。
- `confidence`：`observed | inferred`。
- 只在 `recordFact` 成功时发一次，`version` 恒为 1；没有 `fact.updated`。按 `factId` 去重。
- `evidenceIds` 是事实引用到的 Evidence 编号，可直接用于跳转或展示。
- 应用前同样校验 `event.taskId / nodeId` 与 payload 相同。

### 3.4 `budget.updated`

payload 与 `Execution.budget` 完全同形（`BudgetUsage`）：

```json
{
  "limits": { "workers": 3, "turns": 15, "calls": 70 },
  "activeWorkers": 1,
  "usedTurns": 2,
  "usedCalls": 3,
  "version": 4,
  "allocatedTurns": 15,
  "allocatedToolCalls": 70,
  "reservedTurns": 1,
  "reservedCalls": 1,
  "topups": 0
}
```

- 每次 task 预算 reserve / settle / release / top-up 后都会发。**`version` 来自 `tasks.budget_version`**，每次预算变更 +1（之前是跟随 task.revision 的，现已改掉）；与 `Task.version` / `Execution.version` 无关。刚部署后旧缓存可能看到一次跳号，用 `invalidate execution` 重取即可。
- 应用规则：`next.version <= old.version` 丢弃；`next.version === old.version + 1` 可直接替换 `Execution.budget`；跳号或没有旧值就 invalidate `['execution', taskId]`。
- `limits.workers` 来自 task config；`allocatedTurns / allocatedToolCalls` 取账号限额与 chat task budget 的较大值；`topups` 来自 `chat_task_budgets`。
- `activeWorkers` 是发事件那一刻 `task_nodes` 里 running 的 worker 数。它**不会**因为单独的节点状态变化再发一次 `budget.updated`；如果你用它显示“当前并发”，在处理 `execution.node_updated` 时自行按 nodes 计数，或重取 execution。不要假设每个 node 变化都有一帧 budget。
- 这个事件在真实长跑里会比较密（每次工具预算 reserve/settle 都来），`e63d31b` 已与 `activity.created` 一起做刷新合并，见 4.4。

### 3.5 `activity.created`

```json
{
  "taskId": "task_...",
  "eventId": "evt-...",
  "kind": "node",
  "actor": "engine",
  "summary": "Worker worker-1 started intent intent_...",
  "occurredAt": "2026-12-27T03:00:00.000Z",
  "links": []
}
```

- 每次 `appendActivity` 且 `taskId` 有值、该 task 已绑定会话时发。没有绑定会话的 task、或 taskId 为 null 的全局 activity 不发（事件 schema 的 taskId 必填为 string）。
- **本实现里 `payload.eventId === frame.eventId`**。SSE 去重继续用 envelope 的 `EventCursor`；写入 activity 列表时按 payload.eventId 去重（现有 `liveEvents.ts` 已经这样做了）。
- `kind` 是契约的 8 个枚举；它和内部 activity kind 不是一一对应。后端映射规则：
  - `intent.*` → `intent`；`approval.*` → `approval`；`evidence.*` → `evidence`；`finding.*` → `finding`；`report.*` → `report`；
  - `task.*`、`goal.achieved` → `task`；
  - `worker.* / run.* / agent.* / tool.* / wrapup.* / engine.*` → `node`；
  - 其余（如 `budget.*`、`fact.recorded`）→ `note`。
- `summary` 来自活动 message，超过 500 字符会截断；`actor` 来自原活动；`links` 目前恒为 `[]`（无可用关联引用，不要做跳转）。
- `e63d31b` 的 `activity.created` 分支写入本地 `['activity', taskId]` 有界列表（按 `eventId` 去重），不额外 GET。`useExecutionRecords` 的 activity 查询在 live 同样是 disabled；刷新页面后从空开始是当前 MVP 现状。
- **量会很大。** 2026-12-27 对真实 CTF 任务 `task_711b216bdc404238` 的一次快照是 741 条 activity（160 `agent.activity`、106 `tool.requested`、106 `approval.requested`、92 `budget.reserved`、81 `budget.settled`、70 `tool.executed` …；之后该任务继续运行到 820 条）。现在这些都会变成 `activity.created` 帧。

## 4. live 消费规则（`e63d31b` 已按此实现）

### 4.1 `session.focus_changed` 显式 case（已实现）

见 3.1 的代码片段。`e63d31b` 已在 `applyLiveEvent` 增加显式 case；旧代码走 default 会大范围 invalidate。

### 4.2 版本只用于同一资源

- `Intent.version`、`BudgetUsage.version`、`Session.version` 各自独立，不能互相比较，也不能当 SSE 顺序号（顺序只用 `eventId` / `EventCursor`）。
- 缺号、乱序、旧版本不要直接写缓存；重取 `execution` / `session` / `task` 快照。
- 不要因为 `session.focus_changed` 和随后同版本的 `session.updated` 是两条帧就当成两个版本；同版本只处理一次。

### 4.3 不新建 EventSource

沿用 `src/api/events.ts` 的现有工作空间流与 `EventCursor` 去重。断线重连/`Last-Event-ID` 会把事件重放回来，`payload.eventId` / `intentId` / `factId` 要幂等。

### 4.4 合并刷新（已实现）

`dfd47f1` 时 `applyLiveEvent` 每条 `budget.updated / intent.updated / fact.created` 都 `await cache.invalidateQueries({ queryKey: ['execution', taskId] })`，一条长任务可能上百条，会发很多重复 GET。`e63d31b` 在 `liveExecution.ts` 中改为 100 ms 合并、只刷活跃 query、等正在进行的快照请求收尾后再核对。

实现后的实测（`batch-m5.mjs`）：

- 24 条 activity、12 帧 budget.updated（加 intent/fact）→ 任务启动到暂停共 **4 次** execution 读取；
- 随后追加 120 条 activity → execution **额外 0 次** GET，本地列表保留最新 100 条；
- 离线期间追加的一条 activity 在重连后只显示一次（`eventId` 去重）。

### 4.5 live 列表范围

冻结契约没有 `/tasks/{taskId}/intents`、`/tasks/{taskId}/facts`、`/tasks/{taskId}/activity` 列表接口（只能从事件 payload 得到这些记录）。`Resources.tsx` 里这三条查询只在 mockMode 开启。不要在 live 里调用 mock-only 路由。

## 5. 验收清单（live）

1. `POST /api/tasks` 建任务成功后：收到 `session.focus_changed`（`activeTaskId` = 新 taskId），随后收到同 `version` 的 `session.updated`；页面未主动跳转到该任务也正常。
2. 启动 task 后：能收到 `intent.updated`；同 intent 的 version 按 1 → 2 → 3 前进；`nodeId` 从 `node-planner` 到 worker 节点一致。
3. Worker 调用 `record_fact` 成功后：收到 1 条 `fact.created`，`factId` 与页面执行统计的 facts 计数变化对应。
4. 执行期间：`budget.updated.version` 递增；`Execution.budget` 刷新后与事件 payload 一致。
5. 有任务活动时：`activity.created` 到达且 `payload.eventId === frame.eventId`；重复重放不会出现两条。
6. 重连（带 `Last-Event-ID`）后重复帧不会重复加记录；刷新页面能按快照恢复。
7. `session.focus_changed` 已补显式 case，连续创建/切换任务时不会触发大范围 query 抖动。
8. 长任务期间对 `execution` 的重复 invalidate 已合并（浏览器 Network 不应出现每帧一个 `GET /execution`）。

后端对应的回归断言在 `packages/web-api/test/web-api-batch-cd.test.ts`，可直接对照 payload 形状。

## 6. 已知边界 / 不是前端 bug

- 这 5 个事件不会改变任何 HTTP 响应结构或字段；不用改 request/response 类型。
- live 的意图、事实、活动列表仍为空是当前 MVP 的列表接口缺口，不是事件没到。`execution` 的 intents / facts / activity 计数会更新。
- `Intent.reason/dependsOn/links`、`Fact.links`、`Activity.links` 当前是 `null`/`[]` 占位；`Intent.title`、`Fact.title` 当前是任务名。
- `budget.updated` 只覆盖 task 级预算账户的变化；engagement 级预算或仅有 `activeWorkers` 变化（没有预算操作）不发。
- `activity.created` 只有 task 已绑定会话后才会发；会话绑定之前的 activity 不会补发。
- 只新增事件，没有新增错误码、等待时长或审批语义。
