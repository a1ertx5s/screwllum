# Batch D 前端联调：任务执行、节点执行记录与审批

**批次：** M4 / Batch D
**契约：** Web API `0.3.0-mvp.1`
**后端实现：** 同一提交 `feat(web): implement M3/M4 turns, task driver, execution and approvals`

本批让任务从 `draft` 变成真正由后端调度的后台执行，并提供执行拓扑、节点只读记录和人工审批。

---

## 1. 本批接口

| 编号 | 接口 |
|---|---|
| TSK-06 | `POST /api/tasks/{taskId}/start` |
| TSK-07 | `POST /api/tasks/{taskId}/pause` |
| TSK-08 | `POST /api/tasks/{taskId}/resume` |
| TSK-09 | `POST /api/tasks/{taskId}/end` |
| EXE-01 | `GET /api/tasks/{taskId}/execution` |
| EXE-02 | `GET /api/tasks/{taskId}/nodes/{nodeId}/events` |
| APR-01 | `GET /api/approvals` |
| APR-02 | `GET /api/approvals/{approvalId}` |
| APR-03 | `POST /api/approvals/{approvalId}/decision` |

新增 migration v13：`task_runs`、`task_nodes`、`task_node_records`；`approvals` 扩展 version/node/engagement/title/scope/preview/decision_source 字段。

---

## 2. 验证命令

```bash
pnpm run build
pnpm run web:smoke:batch-cd     # 脚本化模型，覆盖 C/D 全流程（无需 API key）
node --test packages/web-api/dist/test/web-api-batch-cd.test.js
```

真实模型执行：按 Batch A/C 方式用 `--model` 启动；模型配置在 `<home>/pi/models.json`。

---

## 3. 任务生命周期命令

### 3.1 版本与 If-Match

所有 TSK-06～09 和 APR-03 都要带：

```http
Idempotency-Key: unique-key
If-Match: "3"
```

- `If-Match` 是带双引号的十进制整数，等于你读取到的资源 `version`；
- 不匹配 → `412 VERSION_CONFLICT`，body 带 `currentVersion`（前端应重取详情、保留草稿后请用户确认）；
- 状态已变（例如对已完成任务 start）→ `409 STATE_CHANGED`；
- 缺 header / 非法格式 → 400 `BAD_REQUEST`；
- 同 key 同内容重放返回首次成功结果（**先于版本判断**）；同 key 不同内容 → 409 `IDEMPOTENCY_CONFLICT`。

### 3.2 开始 TSK-06

```bash
curl -i -X POST http://127.0.0.1:3840/api/tasks/<taskId>/start \
  -H 'Idempotency-Key: dbg-start-1' -H 'If-Match: "1"'
```

`200 Task`：`status: active`，`actions: ["pause","end"]`，`version: 2`。

只有 `draft` 可以 start。后端在唯一 TaskRun 中后台驱动（即使浏览器/SSE 断开也继续）。start 之后立刻返回，不等执行完成。

### 3.3 暂停 TSK-07

```bash
curl -i -X POST http://127.0.0.1:3840/api/tasks/<taskId>/pause \
  -H 'Idempotency-Key: dbg-pause-1' -H 'If-Match: "2"'
```

`200 Task`：`status: paused`，`actions: ["resume","end"]`。停止调度新工作，在途工作在安全边界收尾，保留节点/预算/对话；**暂停期间即使审批通过也不自动恢复**。恢复必须用户显式调用 resume。

### 3.4 继续 TSK-08

```bash
curl -i -X POST http://127.0.0.1:3840/api/tasks/<taskId>/resume \
  -H 'Idempotency-Key: dbg-resume-1' -H 'If-Match: "3"'
```

`200 Task`：`status: active`，`actions: ["pause","end"]`。从保留执行状态继续，避免重复调度。

### 3.5 提前结束 TSK-09

即使无 reason 也必须发送 `{}`：

```bash
curl -i -X POST http://127.0.0.1:3840/api/tasks/<taskId>/end \
  -H 'Idempotency-Key: dbg-end-1' -H 'If-Match: "3"' \
  -H 'Content-Type: application/json' -d '{"reason":"本次资料已整理完成"}'
```

`202 Task`：`status: closing`，`actions: []`。后端完成收尾后异步转 `cancelled`；用 `task.updated` SSE 或 `GET /api/tasks/{id}` 确认终态，同时 `endedAt`/`endReason` 填充。

`end` 可作用于 draft/active/paused（draft 直接 cancelled）；`closing`/终态再 end → 409 `STATE_CHANGED`。

### 3.6 actions 与 use it

`Task.actions` 是服务端给出的可执行操作：

- draft → `["start"]`
- active → `["pause","end"]`
- paused → `["resume","end"]`
- closing/terminal → `[]`

前端不要自行从状态推导按钮，一律以 `actions` 为准；每次响应后以新 version 更新。

---

## 4. 执行快照 EXE-01

```bash
curl -i http://127.0.0.1:3840/api/tasks/<taskId>/execution
```

`200 Execution`：

```json
{
  "task": { "...Task..." : true },
  "nodes": [
    {"taskId":"task_...","nodeId":"node-pi","round":1,"role":"pi","label":"Pi 调度","modelId":"auto/deepseek-v4.1-flash","assignment":"会话目标与调度","status":"idle","waitReason":null,"approvalId":null,"version":1,"updatedAt":"..."},
    {"nodeId":"node-planner","role":"planner","label":"Planner","status":"completed"},
    {"nodeId":"node-worker-1","role":"worker","label":"Worker 01","status":"running"}
  ],
  "edges": [
    {"from":"node-pi","to":"node-planner","label":"目标与反馈"},
    {"from":"node-planner","to":"node-worker-1","label":"分配意图"},
    {"from":"node-worker-1","to":"node-planner","label":"返回结果"},
    {"from":"node-planner","to":"node-pi","label":"进度与结论"}
  ],
  "budget": {
    "limits":{"workers":3,"turns":15,"calls":70},
    "activeWorkers":1,"usedTurns":1,"usedCalls":0,"version":2,
    "allocatedTurns":15,"allocatedToolCalls":70,
    "reservedTurns":0,"reservedCalls":0,"topups":0
  },
  "intents": 1, "facts": 1, "evidence": 0, "findings": 0, "activity": 8,
  "version": 3
}
```

`nodes` 按任务创建时的 worker 预算生成 `node-pi`、`node-planner`、`node-worker-1..N`（默认 3 个）。节点状态枚举：`idle/queued/running/waiting/paused/completed/failed/cancelled`。`approvalId` 指向当前待审请求（无则 null）。

`budget` 是每任务独立预算：`limits.turns == allocatedTurns`、`limits.calls == allocatedToolCalls` 必须一致；`used/reserved/topups` 来自任务预算账本。`budget.version` 与 `Execution.version` 用于判断是否重取。

任务暂停/结束时，`Execution.task` 以同样的 Task 摘要结构给出最新状态。

---

## 5. 节点执行记录 EXE-02

```bash
curl -i 'http://127.0.0.1:3840/api/tasks/<taskId>/nodes/node-planner/events?limit=20'
curl -i 'http://127.0.0.1:3840/api/tasks/<taskId>/nodes/node-planner/events?round=1&query=规划'
```

`NodeRecordPage` 含 `items/total/nextCursor`，按 `sequence` 升序；`cursor` 绑定 `round/query/limit`。

每条 `NodeRecord` 字段：

```text
eventId, taskId, nodeId, round, sequence, occurredAt,
sender, receiver, kind, summary, links
```

`kind`：`assignment/progress/feedback/approval/result/error`。

同一条记录也通过 SSE `execution.message` 发出，`payload` 即 `NodeRecord`，其 `eventId` 与 SSE `eventId` 相同。前端把历史页与实时 `execution.message` 按 eventId 去重：页面首次加载 EXE-02 取历史，之后用 SSE 合并增量。

其它实时事件：

- `execution.node_updated`：payload 为 Node（含 nodeId/version/status）。按 node 的 `version` 更新；未知节点 (不在拓扑里) 则重取 `GET execution`。
- `task.updated`：payload 为 Task。
- `budget.updated`：按预算使用情况。
- `intent.updated` / `fact.created` / `activity.created` / `approval.requested` / `approval.decided`。

`round` 目前由执行轮次固定为 1（本版 Engine 的 round 计数预留）；筛选 `round=2` 返回空页即可。未知 task/node → 404 `NOT_FOUND`。

---

## 6. 审批 APR-01 / APR-02 / APR-03

### 6.1 列表

```bash
curl -i 'http://127.0.0.1:3840/api/approvals?status=pending&taskId=<taskId>&limit=20'
```

过滤：`query`、`taskId`、`sessionId`、`nodeId`、`engagementId`、`status`（pending/approved/denied/expired/cancelled）、`from`、`to`（YYYY-MM-DD，按 Asia/Shanghai 自然日）、`limit`、`cursor`。`from > to` 或非法日期 → 400。响应 `ApprovalPage`。

### 6.2 详情

```bash
curl -i http://127.0.0.1:3840/api/approvals/<approvalId>
```

`200 Approval`（示例）：

```json
{
  "approvalId": "apr_...",
  "sessionId": "session_...",
  "taskId": "task_...",
  "nodeId": "node-worker-1",
  "engagementId": "eng_...",
  "version": 1,
  "engagementVersion": 1,
  "title": "发起入口检查",
  "initiator": "Worker 01",
  "scope": "https://docs.example.test/archive",
  "preview": "GET /archive，仅被动检查。",
  "status": "pending",
  "createdAt": "2026-12-27T...Z",
  "expiresAt": "2026-12-27T...Z",
  "serverTime": "2026-12-27T...Z",
  "result": null
}
```

- `serverTime` 用于前端计算剩余时间（不信任客户端时钟）；剩余 = `expiresAt - serverTime`。
- 终态（approved/denied/expired/cancelled）时 `result` 非空：`{source:'operator'|'timeout'|'withdrawn', actor, decidedAt, note, effect}`。
- `nodeId` 指向审批所属拓扑节点；`engagementVersion` 是发起时业务授权版本。
- 过期由服务定时清扫；到期后 status=expired、result.source=timeout、actor=null。

### 6.3 提交决定

```bash
curl -i -X POST http://127.0.0.1:3840/api/approvals/<approvalId>/decision \
  -H 'Idempotency-Key: dbg-decide-1' -H 'If-Match: "1"' \
  -H 'Content-Type: application/json' \
  -d '{"decision":"approved","note":"核对完成"}'
```

`200 Approval`：`status approved`、`version 2`、`result.source=operator`、`result.actor=operator`、`result.note`。

冲突语义（前端必须处理）：

- 无 If-Match / 格式错误 → 400；
- 版本不符（且仍 pending）→ `412 VERSION_CONFLICT` + `currentVersion`；
- **已终态（approved/denied/expired/cancelled）** → `409 APPROVAL_CLOSED` + `currentApproval`（用新记录替换旧卡片，停止确认）；
- 非法 decision 或 note 超长 → 422 `VALIDATION_FAILED`；
- 同 Idempotency-Key 同内容重放返回首次成功响应。

审批通过只让等待中的工具边界看见决定；**暂停中的任务不会被审批自动恢复**，必须用户 resume。

---

## 7. 本版执行驱动说明（供排查）

当前实现中，`WebM4Service` 是进程内 Task 驱动：

- `start` 在事务中切换状态并写 `task_runs`，提交后调度 `EngineService.runTask`（使用任务配置中的 workers 上限）；
- 引擎运行时的 Planner/Worker 开始、结束等关键点通过可选 hook 写入 `task_nodes`、追加 `task_node_records`、发送 `execution.node_updated` / `execution.message`；
- 引擎因无新意图/预算不足而暂停任务时，task 进入 `paused` 且 `waitReason` 给出原因；不会伪装成 completed；
- `pause` 通过 abort signal 让执行在安全边界停止；`resume` 重新调度；`end` 先进入 `closing`，再异步 `cancelled`；
- 服务重启会重新扫描 `active` 任务并恢复调度（`closing` 则继续转 cancelled）；
- Web profile 的 Operator 已禁用 `localPaths`、`engagement_create` 与同步 `task_run` 工具（会话创建和任务控制走 REST）。

本版未实现：自动 top-up API（契约没有该接口；budget.topups 只读）、headless Operator 自主控制循环（任务驱动直接使用 Engine planner/worker 流程）、多轮 round 拓扑重排（round 暂为 1）。这些不影响 M3/M4 的冻结接口结构。

---

## 8. 验收清单

```text
[ ] GET execution 返回完整拓扑（node-pi/node-planner/node-worker-1..N）和 budget
[ ] start 无 If-Match → 400；不对版本 → 412 + currentVersion；正确 → 200 active
[ ] 同 start 幂等键重放返回首次 200 结果
[ ] 引擎运行后 task 变 paused（无新意图原因）；actions 含 resume/end
[ ] 停用中 state 不再执行；resume 后重新调度；end 202 closing → cancelled，endedAt 非空
[ ] GET node-planner/events 分页、sequence 升序、round/query 筛选，cursor 绑定条件
[ ] SSE execution.message payload.eventId === SSE eventId；execution.node_updated 带 nodeId
[ ] GET approvals 过滤/分页正常；详情字段齐全，serverTime 是 UTC Z
[ ] decision 正确 If-Match → 200 approved；旧 If-Match → 412 currentVersion
[ ] 已终态 decision → 409 APPROVAL_CLOSED + currentApproval
[ ] 过期审批在列表/详情投影为 expired + result.source=timeout
[ ] 暂停中审批通过后任务仍 paused，不会自动 resume
```

---

## 9. 本次验证

```text
pnpm run build                通过
pnpm test                     110 / 110 通过
pnpm run web:smoke:batch-cd   PASS
```

相关文件：

```text
packages/host/src/web-m4.ts               任务命令、TaskDriver、EXE 投影、审批服务
packages/host/src/web-approval-view.ts     Approval DTO 投影
packages/host/src/approvals.ts             请求/决定事件、过期清扫
packages/host/src/engine.ts                可选执行 hook 调用
packages/host/src/engagement.ts            transitionTask 发 task.updated
packages/host/src/store.ts                 migration v12/v13
packages/web-api/src/server.ts             Batch D 路由
packages/web-api/test/web-api-batch-cd.test.ts 自动化测试
scripts/web-smoke/batch-cd.mjs             脚本化 smoke
```
