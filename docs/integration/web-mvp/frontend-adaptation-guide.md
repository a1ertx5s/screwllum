# Web MVP 前端适配交接文档（Batch C / D）

> 面向接手的前端同学。读完这一篇就能开工；逐接口字段/示例见各 Batch 文档与冻结 OpenAPI。

## 1. 一句话目标

后端已完成冻结契约 **`0.3.0-mvp.1` 的全部 30 个接口**（commit `c98befc`）。  
前端当前已在 live 模式接入 Batch A+B（16/30，见 `docs/plans/frontend/phase-6.md` 6.1/6.2）；  
**本次你的任务：把 Batch C（对话与 Turn）和 Batch D（任务执行、节点、审批）共 14 个接口接到 live 前端，并保留原 MSW 模拟模式可用。**

---

## 2. 基线与必读材料

| 材料 | 位置 |
|---|---|
| 冻结契约（唯一字段来源） | [openapi.yaml](../../plans/frontend/api/openapi.yaml) · `Web API 0.3.0-mvp.1` |
| 全部 30 接口行为 | [sessions.md](../../plans/frontend/api/sessions.md) · [tasks.md](../../plans/frontend/api/tasks.md) · [execution.md](../../plans/frontend/api/execution.md) · [authorizations.md](../../plans/frontend/api/authorizations.md) · [approvals.md](../../plans/frontend/api/approvals.md) |
| 通用约定 | [conventions.md](../../plans/frontend/api/conventions.md) |
| Batch C 调试文档 | [batch-c-chat.md](./batch-c-chat.md) |
| Batch D 调试文档 | [batch-d-execution-approval.md](./batch-d-execution-approval.md) |
| Batch A / B 调试文档（已完成） | [batch-a-startup.md](./batch-a-startup.md) · [batch-b-create.md](./batch-b-create.md) |
| 前端现有 live 进度 | [docs/plans/frontend/phase-6.md](../../plans/frontend/phase-6.md) |

**已实现的后端 commit 链：**

```text
c98befc  feat(web): implement M3/M4 turns, task driver, execution and approvals   ← 本次主基线
db0599e  feat(web): implement M2 Batch B creation flow
af92d98  feat(web): implement M1 Web API foundation and batch A
8e1c052  feat(web): scaffold MVP contract validation and test fixtures
```

后端 110 项测试全绿，30 个操作全部注册了路由。

---

## 3. 一键跑起来（先确认环境再改代码）

从仓库根目录：

```bash
pnpm install
pnpm run build
pnpm test                 # 110/110
pnpm run web:smoke:batch-a
pnpm run web:smoke:batch-b
pnpm run web:smoke:batch-cd     # 脚本化模型，无需 API key，覆盖 C/D 全流程
```

### 启动后端（真实 HTTP）

```bash
node apps/server/dist/src/index.js \
  --home "$(mktemp -d)" \
  --port 3840
```

- 默认绑定 `127.0.0.1`，无认证，**不能暴露公网**。
- `--home` 放独立测试数据目录，不要拿日常 `~/.screwllum` 调试。
- **要看到真实 `completed` 回复需配置模型**：`<home>/pi/models.json` + `--model provider/model`。没有配置时 Turn 会直接到 `failed`，这是预期不是 bug。
- 脚本化不联网路径：`pnpm run web:smoke:batch-cd` 会在同进程里起真实 WebApiPlugin + SQLite，只把 LLM 换成确定性脚本，适合先验证前后端协议。

### 启动前端 live

```bash
pnpm --dir screwllum-ui dev:live     # 默认 5174，/api 代理到 127.0.0.1:3840
# 或
VITE_MOCK=false pnpm --dir screwllum-ui dev
```

- `VITE_API_BASE` 只在本机需要自定义端口时设置，且**要带 `/api`**：`http://127.0.0.1:端口/api`。
- 生产构建同源托管：`pnpm --dir screwllum-ui build:live`，再让后端 `--static-dir screwllum-ui/dist` 即可。
- **默认 `pnpm dev` / `pnpm build` 仍必须走 MSW 模拟**，不要破坏 mock 全量体验。
- 相关环境变量读取在 [`src/api/client.ts`](../../../screwllum-ui/src/api/client.ts)、[`vite.config.ts`](../../../screwllum-ui/vite.config.ts)。

---

## 4. 你现在的前端现状（先读这些文件）

前一位前端已经为 Batch A+B 做了 live 适配（约 16/30）：

| 文件 | 现状 / 你要做什么 |
|---|---|
| [`src/api/client.ts`](../../../screwllum-ui/src/api/client.ts) | `web` = 按 `mvp-schema.d.ts` 的 openapi-fetch 客户端；`mockMode` / `apiBase` / `unwrap` / `ApiError` / `mutationHeaders` / `versionHeaders`；**live 请求白名单 `routes` 目前只有 A+B 的 GET/POST** —— 必须补 C/D 的 14 条，否则 fetch 前会被 `当前 Web API 尚未开放此操作` 拦下 |
| [`src/api/events.ts`](../../../screwllum-ui/src/api/events.ts) | 全量 SSE 帧类型已监听；`consumers` 在 mock 模式下挂 `applyChatEvent`、`applyExecutionEvent`、`applyBusinessEvent`；**live 模式下当前只挂 `refreshLiveViews`（按事件 invalidation）**。你需要给 live 加 turn/execution/approval 的状态合并或相应 query invalidation，保留 `stream.reset`、`Last-Event-ID` 既有机制不动 |
| [`src/api/turnEvents.ts`](../../../screwllum-ui/src/api/turnEvents.ts) / [`executionEvents.ts`](../../../screwllum-ui/src/api/executionEvents.ts) | 目前是 mock store 的事件 reducer；不能直接把 live 数据喂给它们。live 可以另写轻量 store/reducer，或直接依赖服务端响应 + 重取 |
| [`src/pages/LiveSession.tsx`](../../../screwllum-ui/src/pages/LiveSession.tsx) | 现有 live 会话页：会话详情、任务列表、附件列表/上传/预览、新建任务入口。**没有消息输入框/消息流/停止重试** |
| [`src/pages/LiveTasks.tsx`](../../../screwllum-ui/src/pages/LiveTasks.tsx) | live 任务中心：列表/筛选/分页 + 详情摘要。**缺少任务操作按钮（start/pause/resume/end）、执行拓扑、节点记录、审批入口** |
| [`src/App.tsx`](../../../screwllum-ui/src/App.tsx) | live 模式路由/导航 gating。按现有 `!mockMode` 分支放行任务操作、消息与审批路由；未实现接口的入口仍应隐藏或显示禁用原因 |
| [`src/api/workspace.ts`](../../../screwllum-ui/src/api/workspace.ts) / [`creation.ts`](../../../screwllum-ui/src/api/creation.ts) | 现有 live query hooks / 选项 / 提交键 helpers，尽量复用风格 |
| `tests/batch-a.mjs` / `tests/batch-b.mjs` | 前一批真实浏览器联调脚本，接手后照这个结构写 `batch-c.mjs` / `batch-d.mjs` |

> 前端已有一套未提交/进行中的 Batch B 适配改动。请先 `git status` 确认当前工作区状态，不要覆盖已有工作。

---

## 5. 你要新增的 14 个接口（路由白名单 & 调用）

### 5.1 补 `src/api/client.ts` 的 `routes` 白名单

```ts
// GET 增加
'/sessions/{sessionId}/messages'
'/sessions/{sessionId}/turns/{turnId}'
'/tasks/{taskId}/execution'
'/tasks/{taskId}/nodes/{nodeId}/events'
'/approvals'
'/approvals/{approvalId}'

// POST 增加
'/sessions/{sessionId}/messages'
'/sessions/{sessionId}/turns/{turnId}/stop'
'/sessions/{sessionId}/turns/{turnId}/retry'
'/tasks/{taskId}/start'
'/tasks/{taskId}/pause'
'/tasks/{taskId}/resume'
'/tasks/{taskId}/end'
'/approvals/{approvalId}/decision'
```

`/api/events` 走 SSE，不进 fetch 白名单（已有）。

### 5.2 Batch C · 对话 / Turn

| 编号 | 方法与路径 | 行为要点 |
|---|---|---|
| SES-05 | `GET /sessions/{sessionId}/messages` | query: `scope`(默认 `all` / `session` / `task`)、`limit`(1-100，默认20)、`cursor`；**`scope=task` 必须带 `taskId`，其他 scope 禁传**；先取最近一页，页内按 `sequence` 升序；`nextCursor` 向前翻旧页 |
| SES-06 | `POST /sessions/{sessionId}/messages` | `Idempotency-Key` 必填；body `{taskId: string\|null, text, attachmentIds?, replyTo?, citations?:[]}`；成功 **202** 返回 Turn(queued) |
| SES-07 | `GET /sessions/{sessionId}/turns/{turnId}` | 轮询 & 恢复：`status/attempt/version/retryable/reason` |
| SES-08 | `POST /sessions/{sessionId}/turns/{turnId}/stop` | `Idempotency-Key`；200 Turn；只停当前 Web Turn，不影响后台任务；返回实际终态 |
| SES-09 | `POST /sessions/{sessionId}/turns/{turnId}/retry` | `Idempotency-Key`；**202** 新 Turn（新 turnId，`attempt+1`，同 `userMessageId`，新 `assistantMessageId`）；completed 的 turn 不可重试（409 `STATE_CHANGED`） |

**`taskId` 必须显式传**：`null` 表示整个会话；字符串必须是同会话任务。**不要根据 `activeTaskId` 猜消息目标**。`activeTaskId` 只是 Pi 关注对象，与浏览位置/消息收件目标分离。

### 5.3 Batch D · 任务执行 / 节点 / 审批

| 编号 | 方法与路径 | 行为要点 |
|---|---|---|
| TSK-06 | `POST /tasks/{taskId}/start` | 需 `Idempotency-Key` + `If-Match: "<task.version>"`；200 `Task` active、`actions:["pause","end"]` |
| TSK-07 | `POST /tasks/{taskId}/pause` | 同上；200 paused |
| TSK-08 | `POST /tasks/{taskId}/resume` | 同上；200 active |
| TSK-09 | `POST /tasks/{taskId}/end` | 同上，body 即使空也发 `{}`（可带 `reason`）；**202** 返回 closing，随后异步 cancelled |
| EXE-01 | `GET /tasks/{taskId}/execution` | 拓扑 `nodes/edges` + `budget` + 计数 + version 的一体快照 |
| EXE-02 | `GET /tasks/{taskId}/nodes/{nodeId}/events` | query `round? / query? / limit / cursor`；`items/total/nextCursor`，**sequence 升序** |
| APR-01 | `GET /approvals` | 过滤：`query/taskId/sessionId/nodeId/engagementId/status/from/to/limit/cursor` |
| APR-02 | `GET /approvals/{approvalId}` | 详情含 `version/serverTime/expiresAt/result` |
| APR-03 | `POST /approvals/{approvalId}/decision` | `Idempotency-Key` + `If-Match: "<approval.version>"`；body `{decision:'approved'\|'denied', note?}`；200 `Approval` |

请求/响应字段的完整枚举以 OpenAPI 为准，不要手写旧全量类型；`pnpm api:check` 必须继续通过。

---

## 6. 必须实现的前端行为（最容易踩坑的部分）

### 6.1 Turn 状态机 & 消息

```text
POST messages → 202 Turn{status:'queued'}
       ↓ 服务端后台执行（无需前端轮询触发！）
  streaming → completed | stopped | interrupted | failed
```

1. **202 立即返回，不要用 202 等待最终回复**。用 `GET turn` 轮询或继续消费 SSE。
2. `GET /sessions/{id}` 的 `activeTurn`：有 queued/streaming Turn 时返回该 Turn，否则 null。刷新页面先读它，可恢复“正在回复”气泡。
3. 同会话**同时只允许一个**活动 Web Turn。再发消息收到 `409 TURN_BUSY` 且 body 有 `activeTurnId` —— 前端应恢复该 Turn 的展示，保留输入框文字。
4. `turn.started` 可能先发一条 `queued` 快照，再发一条 `streaming` 快照（同一个 turnId，两次 version）；按 turnId 幂等合并，不要创建两条气泡。
5. `assistant.delta` 的 `index` 必须**从 1 连续递增**；不是所有模型/运行时都会产生 delta（例如测试的脚本化 runtime 可能只给 `assistant.message`）。不要假设一定有 delta；收到完整 `assistant.message` 时用 `payload.text` 覆盖临时正文。
6. `lastIndex` 是消息已保存的增量序号（尚无增量=0）；`Message.state`：streaming/complete/stopped/interrupted/failed。
7. 消息分页：初次拿最近一页（按 `sequence` 升序），向上滚动用 `nextCursor` 取更早页（接口会返回更早的页，页内仍升序）。变更 `scope/taskId/limit` 后必须清空 cursor 从第一页重查。
8. `replyTo` 必须同会话、同目标（同一 taskId 或都是 null）；`attachmentIds` 必须是当前会话附件；`citations` 首版只允许省略或 `[]`。
9. 重试复用原 `userMessageId`（新 turnId），前端不要重复插入一条用户消息；把 attempt 以旁注展示即可。保留上次尝试的气泡（原 assistant 消息是 stopped/failed 状态）。
10. 停止后（`stopped`、`interrupted`、`failed`）`retryable=true`；`completed` 时 `retryable=false`，此时调 retry 会 `409 STATE_CHANGED` —— 按钮应按 `retryable` 显示。
11. 服务重启时仍 streaming 的 Turn 会变 `interrupted`，`retryable=true`；重新读 turn 即可恢复，无需前端自动重发。

### 6.2 任务操作

1. **操作按钮以 `task.actions` 为唯一来源**：draft→`["start"]`；active→`["pause","end"]`；paused→`["resume","end"]`；closing/终态→`[]`。不要自己从 status 推导。
2. 每个命令带 `If-Match: "\"<task.version>\""`。版本来自最近一次 Task/TaskDetail/事件响应；**每次成功响应里的 version 都会变**，要更新。
3. 版本冲突：
   - `412 VERSION_CONFLICT`，body 有 `currentVersion`：重新 GET task，更新按钮和版本，提示用户重试。
   - `409 STATE_CHANGED`：状态已变，重取详情。
   - `409 STALE_OPTIONS`（start 时授权过期/版本变化等）：提示重读/重新确认授权。
4. `end` 返回 **202 closing**，task 还没终态；要等 `task.updated` 或轮询 `GET /tasks/{id}` 直到 `cancelled`，再显示结束状态。`endedAt`/`endReason` 这时才有值。
5. `pause` 后不会自动恢复；**审批通过也不会让暂停任务恢复**，必须用户显式 resume。
6. 幂等：命令失败/超时先看是否成功（GET task === 目标状态），重试使用同一个 `Idempotency-Key`。同 key 同内容会返回第一次成功结果（即便当前 state 已变），可安全重放；“一个新的用户操作”才换新 key。

### 6.3 执行拓扑 / 节点记录

1. `GET /tasks/{id}/execution` 返回 `nodes/edges/budget/intents/facts/evidence/findings/activity/version`。初始拓扑由后端在 start/读取时创建：`node-pi`、`node-planner`、`node-worker-1..N`（N 来自任务配置 workers）。
2. Node 状态：`idle/queued/running/waiting/paused/completed/failed/cancelled`。带 `approvalId` 表示该节点当前在等这个审批。
3. 实时事件：
   - `execution.node_updated`：payload 为 Node，**按 node.version 合并**；遇到未知 nodeId 要重取 `GET execution`。
   - `execution.message`：payload 为 `NodeRecord`（有 `eventId/taskId/nodeId/round/sequence/occurredAt/sender/receiver/kind/summary/links`），**SSE eventId === payload.eventId**。
   - `task.updated`：payload 为 Task（状态/进度/actions）。
   - 还有 `budget.updated`、`intent.updated`、`fact.created`、`activity.created`、`approval.requested`、`approval.decided`。
4. 历史页：`GET .../nodes/{nodeId}/events` 是 JSON 分页（不依赖 SSE 游标）；页内 sequence 升序。和实时 `execution.message` **按 eventId 去重**。
5. 节点窗口只展示公开执行摘要，不展示 Worker 原始 prompt/私有推理。
6. 本版 `round` 恒为 1（预留多轮）；`round=2` 返回空页是预期的。

### 6.4 审批

1. 列表默认 `status` 不过滤（返回全部状态）；常用 `status=pending` 取待审。`from`/`to` 是 `YYYY-MM-DD`，按 Asia/Shanghai 自然日；`from>to` → 400。
2. `Approval` 字段：`approvalId/sessionId/taskId/nodeId/engagementId/version/engagementVersion/title/initiator/scope/preview/status/createdAt/expiresAt/serverTime/result`。
3. 倒计时用 **`expiresAt - serverTime`**（`serverTime` 是服务端基准，别用本机时钟）。到期后 status=`expired`，`result.source='timeout'`、`result.actor=null`。
4. 待审时 `result=null`；终态 result=`{source:'operator'|'timeout'|'withdrawn', actor, decidedAt, note, effect}`。
5. 提交决定必须带 `If-Match: "\"<approval.version>\""` + `Idempotency-Key`。返回 200 Approval(status approved/denied, version+1, result 已填)。
6. 冲突：**已终态优先**返回 `409 APPROVAL_CLOSED` + body.`currentApproval`（必须替换本地旧记录并关闭确认框）；仍 pending 但版本旧 → `412 VERSION_CONFLICT` + `currentVersion`。
7. 审批通过只解除等待中的工具边界；**不会**自动 resume 被暂停的任务。
8. 通知（NTF-01）当前只从待审批投影，审批处理后待办数会变化；审批决定后刷新 approvals / notifications / dashboard 的相关 query。
9. 本版不会出现 `withdrawn`（取消审批是任务 `end` 时顺带把 pending → cancelled，result.source='withdrawn'，actor 可为 'operator'）；前端仍按 schema 显示。

---

## 7. 请求头 / 错误 / 响应头

### Headers

```text
Idempotency-Key: <1..128 chars>   所有 POST 写操作（TSK-03 用 body.clientRequestId 例外，已有）
If-Match: "3"                      TSK-06..09、APR-03，必须是带引号的十进制整数
```

- 现有 `mutationHeaders()`、`versionHeaders(version)` 可直接用；别忘了每个用户动作生成新 key，重试才复用同一个。
- 每个 JSON 成功响应都有 `X-Request-Id` / `X-Event-Cursor` / `X-Synced-At`。**SSE 的 consumed cursor 继续用现有 EventCursor 逻辑**；不要用写响应的 cursor 跳过尚未消费的事件（沿用 Batch A/B 的做法）。

### 错误码（Problem）

| HTTP | code | 含义 / 前端处理 |
|---|---|---|
| 400 | `BAD_REQUEST` | query/header 格式错、cursor 错、非法 scope 组合 |
| 404 | `NOT_FOUND` | 资源不存在或父子不匹配 |
| 409 | `TURN_BUSY` | 有活动回复；用 `activeTurnId` 恢复 |
| 409 | `IDEMPOTENCY_CONFLICT` | key 复用但内容不同；核对首次结果，新提交换 key |
| 409 | `STATE_CHANGED` | 状态已变，重取详情 / actions |
| 409 | `STALE_OPTIONS` | 授权/默认配置过期，重读选项再确认 |
| 409 | `APPROVAL_CLOSED` | 审批已结束，用 `currentApproval` 替换 |
| 412 | `VERSION_CONFLICT` | 版本旧；用 `currentVersion` 更新后用户确认再操作 |
| 413 | `FILE_TOO_LARGE` | 上传超 20 MiB（已有） |
| 415 | `UNSUPPORTED_MEDIA` | 非 multipart（已有） |
| 422 | `POLICY_UNSUPPORTED` | Web 仅 human + single；不要静默改 |
| 422 | `REFERENCE_INVALID` | 跨会话/跨任务引用、replyTo/目标不匹配、来源消息无效 |
| 422 | `VALIDATION_FAILED` | 字段约束失败；`fields[]` 映射到表单 |
| 503 | `UNAVAILABLE` | 服务暂不可用；`retryable` |

`Problem` 统一是 `{code,message,requestId,retryable,fields?,currentVersion?,currentApproval?,activeTurnId?}`；`requestId` 与响应头 `X-Request-Id` 相同。现有 `unwrap/ApiError` 已能展示 message/fields/requestId，扩展冲突字段即可。

---

## 8. SSE live 接入（现有连接，不要新开）

`src/api/events.ts` 已监听全部 30 种命名事件（含 22 MUST）。**不要新建第二个 EventSource**，继续用现有每页一条工作空间流。

> 2026-12-27 更新：原先缺失的 5 个 MUST 事件已补齐并开始实际发送，逐事件的前端增量适配见 [frontend-must-events-adaptation.md](./frontend-must-events-adaptation.md)。

live 模式目前只有 `refreshLiveViews` 的 query invalidation。你要加的内容（二选一即可）：

- 简单方式：对 C/D 相关事件 `cache.invalidateQueries` 对应 live query；
- 体验好：为当前 turn / 当前任务 execution 建一个小 zustand store，按 event 的 payload 做合并，让 delta 流式更新、节点状态实时变化。

事件归并建议：

```text
turn.started / turn.finished        → payload Turn，按 turnId 合并，用 version 取最新
user.message / assistant.message    → payload Message
assistant.delta                     → {messageId,index,text}；严格 index 连续性；乱序/缺口 → 重新 GET messages
tool.started / tool.finished        → {stepId,label,summary,success}
execution.node_updated              → payload Node，按 node.version
execution.message                   → payload NodeRecord（eventId 与 SSE id 相同）
task.updated / budget.updated       → payload Task / BudgetUsage
approval.requested / approval.decided → payload Approval（含 serverTime）
stream.reset                        → 现有逻辑：重取快照并在游标处重建
```

- 心跳是注释行 `: keepalive`，不是事件，也不要当错误。
- `Last-Event-ID` 优先 `after`；`stream.reset` 后要用新的快照 cursor 重新连接。
- 断线/刷新不会停止正在运行的任务或 Turn；重新读详情/快照即可。

---

## 9. 建议的实现顺序

1. **路由白名单 + TypeScript 类型**：扩展 `routes`，跑 `pnpm --dir screwllum-ui api:check` 与 `pnpm --dir screwllum-ui typecheck`。确认 `web.GET/POST` 能请求 C/D 路径。
2. **SES-05/07 + 消息列表**：先在 live 会话页展示已有消息（虽然现在新建会话为空）；确认 `MessagePage`、`Turn` 类型可用。建议用空 DB 加一个手动创建的 turn 数据或通过 API 发一条消息验证。
3. **SES-06 发送 + 刷 Turn**：textarea 发送 → 202 → 轮询 `GET turn`（先不做 SSE 增量也能验证）→ 完成后刷新 `messages`。处理 `TURN_BUSY`、`activeTurn`、幂等键。
4. **SES-08/09 stop / retry**：按 `retryable/status` 显示按钮；retry 后换 turnId 继续跟踪；保留旧 attempt 展示。
5. **live SSE 合并**：接 `turn.*` / `assistant.delta` 增量与事件去重；切会话不要串数据。
6. **TSK-06～09 操作**：任务详情/列表的按钮以 `actions` 为准，带版本 `If-Match` 与幂等键；处理 412/409/202-closing 等待终态。
7. **EXE-01 + EXE-02**：拓扑图/节点选择窗口 + 历史记录分页；`execution.message` SSE 合并去重；node version 合并。
8. **APR-01..03**：审批列表 → 详情 → 批准/拒绝；`serverTime` 倒计时；`APPROVAL_CLOSED.currentApproval` 与 `VERSION_CONFLICT`。
9. **live 浏览器测试**：照 `tests/batch-a.mjs` / `batch-b.mjs` 写 `batch-c.mjs` / `batch-d.mjs`；`pnpm --dir screwllum-ui test:live` 必须全部通过；顺便回归 `pnpm test` / `pnpm typecheck` / 原 mock e2e。

---

## 10. 验收清单（交给前端对照）

```text
[ ] pnpm run build && pnpm test（110）通过；api:check / typecheck 通过
[ ] routes 白名单补齐 C/D 14 条；未实现的其他旧入口仍被隐藏
[ ] live 会话页可发送消息：202 → turn 状态更新 → 完整 assistant 文本出现
[ ] assistant.delta 按 index 从 1 连续；乱序/缺失可重取 message 校准
[ ] stop：200 stopped retryable=true；retry：202 新 turnId attempt=2 同 userMessageId
[ ] TURN_BUSY 后输入文字保留，activeTurnId 可恢复当前回复
[ ] 消息 scope=all/session/task 过滤正确，taskId 显式传，不按 activeTaskId 猜
[ ] 消息分页：先最近一页、页内 sequence 升序，nextCursor 向前取旧页
[ ] 刷新/切页后 activeTurn 恢复；重启后 interrupted 可 retry
[ ] 任务按钮完全以 actions 为准；start/pause/resume/end 带版本 If-Match + 幂等键
[ ] 412 VERSION_CONFLICT 更新 currentVersion；409 STATE_CHANGED 重取
[ ] end 202 closing → 等 task.updated/轮询到 cancelled；endedAt/endReason 展示
[ ] 暂停中审批通过不会自动恢复任务
[ ] 拓扑图/节点状态正确；execution.node_updated 按 node.version；未知节点重取 execution
[ ] 节点记录分页按 sequence 升序，与 execution.message 按 eventId 去重
[ ] 审批列表过滤/分页；详情显示 serverTime/expiresAt/result
[ ] 审批 decision 用 If-Match + Idempotency-Key；APPROVAL_CLOSED 用 currentApproval 替换旧卡片
[ ] 审批过期投影 expired + timeout，倒计时用 expiresAt-serverTime
[ ] 仅一条 SSE 连接；turn/execution 事件正确合并，stream.reset / 断线重连正常
[ ] mock 模式原全量体验不回归（pnpm test / 原 Playwright 用例）
[ ] 新增 batch-c.mjs / batch-d.mjs 真实浏览器 live 验证
```

---

## 11. 已知后端限制 / 不要当作前端 bug

1. **没有模型 = 不会 completed**：没有配置 `pi/models.json` + `--model` 时，Turn 会 `failed`。先配置模型再做 real 回复验证；无 key 时用 `web:smoke:batch-cd`（脚本化 runtime）。
2. 脚本化 smoke 不是完整浏览器联调：它只验证协议/状态，不验证前端渲染。
3. 本版 TaskDriver 用 Engine 的 planner/worker 流程直接驱动，不是 headless Operator 自主循环；任务常会因 “无新意图/预算不足” 进入 `paused`，这是正常等待操作员，不是失败。
4. 本版没有自动 top-up 接口；`budget.topups` 只读，`budget.updated` 可能只在预算变化时出现。不要造 top-up UI 的假接口。
5. `round` 当前恒为 1；`EXE-02?round=2` 返回空页正常。
6. `NTF-01` 通知目前只来自待审批；审批状态变化后刷新通知/待办即可。
7. SSE `loop.finished` 在 Web single 正常流程不会发送；只有 `turn.finished`。
8. `citations` 首版只支持省略或 `[]`（知识/报告/证据/发现等后续能力未开放，相关入口隐藏）。
9. 旧全量 mock 的 57 个暂缓接口（证据/发现/报告/知识/设置写入等）在 live 模式仍不可用；不要把它们接到 live。

---

## 12. 遇到问题怎么回传

```text
批次（C 或 D）/ 前端 commit：
后端 commit：c98befc / 契约 0.3.0-mvp.1
用例编号 / 页面：
操作步骤：
实际请求：METHOD 路径 + headers（Idempotency-Key、If-Match）
实际响应：status + body + X-Request-Id + X-Event-Cursor
实际 SSE 帧：event / eventId / data（截断即可）
预期结果 / 实际现象：
截图或录屏：
```

后端复现优先给 `X-Request-Id` 与 `eventId`；修复会补回归测试并更新对应 Batch 文档。

---

## 13. 交付评审清单（PR 里请写）

```text
改了什么文件、哪些接口
新增的 live 测试命令与结果
pnpm typecheck / pnpm test / api:check 结果
pnpm --dir screwllum-ui test:live 结果
mock 模式是否保持
遗留限制 / 未覆盖项
```
