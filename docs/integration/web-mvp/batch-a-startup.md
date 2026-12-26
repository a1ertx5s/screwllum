# Batch A 前端联调：启动基线 + 读取接口

**批次：** M1 / Batch A
**契约：** Web API `0.3.0-mvp.1`（冻结文件：[openapi.yaml](../../plans/frontend/api/openapi.yaml)）
**后端实现：** 本文件同提交，提交信息为 `feat(web): implement M1 Web API foundation and batch A`
**本批要点：** 这是一个只读批次。全新数据库里五个接口全部可用，但不包含会话创建、任务创建、对话发送或审批决策接口。

---

## 1. 本批覆盖的接口与事件

| 编号 | 接口 | 本批实现 |
|---|---|---|
| DSH-01 | `GET /api/dashboard` | 空库和已有工作区聚合、`X-Event-Cursor` 快照游标 |
| SET-01 | `GET /api/settings` | 只读设置快照：默认值、Pi 模型列表投影、不返回密钥 |
| NTF-01 | `GET /api/notifications` | 只读待审批通知投影、筛选与分页 |
| SES-01 | `GET /api/sessions` | Session 列表、搜索、状态/置顶筛选、游标分页 |
| SSE-01 | `GET /api/events` | 事件补发、Last-Event-ID 优先、心跳、`stream.reset` |

SSE 只用于增量提醒；节点历史、消息页等仍走普通 JSON 分页接口。本批没有任何写接口会产生新事件，因此对自己刚刚产生的事件进行 SSE 回放要到后续批次才能通过公共 API 触发；后端测试已用真实 SQLite 事件验证回放与去重。

本批**没有**实现：

```text
POST /api/sessions
POST /api/sessions/{id}/messages
POST /api/tasks
POST /api/engagements
POST /api/approvals/{id}/decision
所有 M2–M4 接口
```

`GET /api/dashboard` 的 `documents` 在本批固定为 0；`recentTasks` 只返回已绑定到 Session 的任务。`NTF-01` 目前只从待审批 Approval 投影，`unread=false` 返回空页；`unreadCount` 始终是全部待审批总数，不受当前筛选和分页影响。

---

## 2. 启动真实后端

环境要求：Node.js `>=22.19`，已在仓库根执行 `pnpm install`、`pnpm run build`。

```bash
cd /path/to/screwllum
pnpm run build

node apps/server/dist/src/index.js \
  --home /tmp/screwllum-web-batch-a \
  --port 3840
```

成功输出一行：

```text
Screwllum Web API listening on http://127.0.0.1:3840 (contract 0.3.0-mvp.1, loopback only)
```

要点：

- 默认绑定 `127.0.0.1`；MVP 无认证，**不支持**非 loopback host，也不允许把此服务直接暴露到公网。
- `--home` 是独立数据根目录，数据库为 `<home>/screwllum.db`，Pi 模型配置在 `<home>/pi/models.json`。建议始终用 `/tmp/...` 等隔离目录调试，不要拿日常 `~/.screwllum` 当测试库。
- 不指定 `--port` 时默认 `3840`；`--port 0` 可用于脚本临时选端口，实际 URL 以启动输出为准。
- 可选 `--model provider/model` 或环境变量 `SCREWLLUM_MODEL` 指定默认模型；`SCREWLLUM_HOME`、`SCREWLLUM_WEB_HOST`、`SCREWLLUM_WEB_PORT`、`SCREWLLUM_STATIC_DIR` 可替代对应参数。
- `Ctrl+C`（SIGINT）或 SIGTERM 会释放插件、HTTP 监听和后台定时器。进程停止不会删除测试数据目录。
- 本批可把 `screwllum-ui/dist` 作为静态目录由 `GET /` 提供（默认探测仓库内的 `screwllum-ui/dist`，也可 `--static-dir`）；这只是一个静态文件入口，不代表当前旧前端已经完成 MVP 真实模式适配。静态资源不拦截 `/api/*`。

### 安全提示

设置响应永不返回 `apiKey` 的值。只读 `credentialRef` 是类似 `pi:local-gateway` 的引用名。
不要在测试文档、截图或 issue 里贴真实的模型密钥。

---

## 3. 独立快速冒烟

以下命令不需要先手动启动后端：

```bash
pnpm run web:smoke:batch-a
```

它会：

1. 编译产物存在时，以 `--home <临时目录> --port 0` 启动真实 `apps/server/dist/src/index.js` 子进程；
2. 验证版本和 5 个接口的 schema、headers、默认值；
3. 验证一个非法查询参数的 `Problem`；
4. 建立一次 SSE 握手；
5. 用未知 cursor 得到 `stream.reset` 并确认流关闭；
6. 退出时停止子进程并清理临时目录。

期望结尾输出：

```text
PASS contract 0.3.0-mvp.1 loaded
PASS DSH-01 GET /api/dashboard
PASS SET-01 GET /api/settings
PASS NTF-01 GET /api/notifications
PASS SES-01 GET /api/sessions
PASS Problem validation (bad limit -> 400)
PASS SSE-01 handshake
PASS SSE-01 unknown cursor -> stream.reset and close
BATCH A SMOKE PASS (http://127.0.0.1:<临时端口>)
```

对已经手动启动的服务：

```bash
node scripts/web-smoke/batch-a.mjs --base-url http://127.0.0.1:3840
```

`--keep` 可保留临时 home；`--home DIR` 可显式指定目录。脚本不会调用任何写接口；如果指向一个已有数据的服务，它只做 schema、headers 和错误路径检查，不假设列表为空。

---

## 4. 前端如何接入

当前仓库里的 `screwllum-ui` 仍是**旧全量类型 + 默认 MSW mock** 的基线（见 [screwllum-ui/README.md](../../../screwllum-ui/README.md)）。它尚未完成 MVP 真实模式 gating，因此本批的前端联调推荐先用下面任一方式验证，而不要把整个旧 UI 直接指向 M1：

1. **先用 smoke / curl 验证接口**（本文第 5 节）。这能确认后端契约，不依赖前端改造。
2. 如果前端已有独立探针页或已按本批范围做了 gating，可设置：

```bash
VITE_MOCK=false
VITE_API_BASE=http://127.0.0.1:3840/api
pnpm dev
```

`VITE_API_BASE` 及 `VITE_MOCK` 的读取位置见 [`src/api/client.ts`](../../../screwllum-ui/src/api/client.ts) 与 [`src/api/events.ts`](../../../screwllum-ui/src/api/events.ts)。

**不要**把当前完整旧 UI 切到真实模式后，把它发出的未实现接口 404 当作 Batch A 失败。前端真实模式必须先隐藏/关闭未冻结入口：Dashboard 的趋势/待办/搜索、Session PATCH、任务配置、通知已读、Evidence/Finding/Report/Knowledge 独立接口、设置写入、审批导出等。当前批次只有表中 5 个接口可用。

若前端先做只读验证页，建议只做：

```text
Dashboard 快照（任务计数、证据数、待审批数、最近任务/会话）
Settings 的只读展示（默认值只读、模型配置只读）
Notifications 的只读列表
Sessions 的只读列表 + 搜索/状态筛选
一个 SSE EventSource / fetch 探针
```

---

## 5. 逐接口调试用例

以下使用 `curl`。所有时间均为服务端 UTC RFC3339 `Z`；工作空间日历时区是 `Asia/Shanghai`，本批前端不要把 `asOf` 当成本地时间。

### 5.1 DSH-01：`GET /api/dashboard`

```bash
curl -i http://127.0.0.1:3840/api/dashboard
```

空库实际响应（示例）：

```http
HTTP/1.1 200 OK
content-type: application/json; charset=utf-8
x-request-id: req_a6cb53bf47734623
x-event-cursor: evt-f9751e2d1cce-0
x-synced-at: 2026-12-26T15:39:15.895Z

{"tasks":{"all":0,"draft":0,"active":0,"paused":0,"closing":0,"completed":0,"failed":0,"cancelled":0,"pendingApproval":0},"evidence":0,"findings":{"info":0,"low":0,"medium":0,"high":0,"critical":0},"documents":0,"pendingApprovals":0,"todos":0,"recentTasks":[],"recentSessions":[],"asOf":"2026-12-26T15:39:15.895Z"}
```

检查点：

- `x-request-id` 形如 `req_` + 16 位十六进制；
- `x-event-cursor` 是快照游标（空库中可能为 `evt-<epoch>-0`）；
- `x-synced-at` 等于 `asOf`；
- 三个数字型计数和各分组计数对齐；空库时均为 0，recent 数组为空；
- `recentTasks` 的每项符合 `Task`，`recentSessions` 每项符合 `Session`；
- 不认识的查询参数 `GET /api/dashboard?x=1` 返回 400 `BAD_REQUEST`。

### 5.2 SET-01：`GET /api/settings`

```bash
curl -i http://127.0.0.1:3840/api/settings
```

空 home（没有 `pi/models.json`）实际响应：

```json
{
  "version": 1,
  "defaultsVersion": 1,
  "providers": [],
  "allocation": {
    "mode": "shared",
    "assignment": {"shared":"unconfigured","pi":"unconfigured","planner":"unconfigured","worker":"unconfigured"},
    "options": {
      "shared":{"temperature":0.3,"maxTokens":4096},
      "pi":{"temperature":0.3,"maxTokens":4096},
      "planner":{"temperature":0.3,"maxTokens":4096},
      "worker":{"temperature":0.3,"maxTokens":4096}
    }
  },
  "defaults": {"workers":3,"turns":15,"calls":70},
  "preferences": {
    "start":"dash","motion":true,"chatOpen":true,"recents":true,
    "shortcut":"enter","notifyReview":true,"notifyIssue":true,"notifyExpiry":true,"badge":true
  },
  "updatedAt": "2026-12-26T15:39:15.909Z"
}
```

这是结构完整的合法 Settings，不是 404/降级 mock。`providers: []` 时 assignment 用 `"unconfigured"` 占位，前端应按“尚未配置模型”展示，不能把它当成真实可用模型。

如果 `<home>/pi/models.json` 存在，`providers` 会从 Pi 的模型配置投影：显示 `providerId`、protocol、endpoint、models 和只读 `credentialRef`，但永不输出 `apiKey`。首次配置或模型快照变化会递增 `version`/`defaultsVersion`；在同一配置下重复请求，版本保持不变。本批不提供写入设置的接口。

常见错误：

- `GET /api/settings?x=1` → 400 `BAD_REQUEST`；
- 不要期待 503 才代表失败：不得以降级/猜测的预算默认值代替 `3/15/70`。

### 5.3 NTF-01：`GET /api/notifications`

```bash
curl -i 'http://127.0.0.1:3840/api/notifications'
```

空库响应：

```json
{"items":[],"total":0,"nextCursor":null,"unreadCount":0}
```

支持的 query：

| 参数 | 说明 |
|---|---|
| `unread=true|false` | 布尔；当前投影全部未读，`false` 返回空页 |
| `kind=approval|finding|expiry` | 本批只有 `approval` 有数据；其他枚举返回空页不报错 |
| `limit` | 1..100，默认 20 |
| `cursor` | 上一页 `nextCursor`，必须带相同筛选和 limit 使用 |

现有待审批记录会映射为 `kind=approval`、`read=false`、`target.type=approval` 的通知（`notificationId` 由 Approval id 派生）。`unreadCount` 是全部未读总数，与当前筛选/分页无关。

错误示例：`/api/notifications?limit=0` 的实际 400：

```json
{"code":"BAD_REQUEST","message":"limit must be an integer between 1 and 100","requestId":"req_35c9b1a5ceca4222","retryable":false,"fields":[{"field":"limit","reason":"limit must be an integer between 1 and 100"}]}
```

响应头 `x-request-id` 必须与 body 的 `requestId` 相同。未知参数、重复参数、非布尔值、越界 limit、未知 kind 都是 400；错配筛选条件的 cursor 也是 400（不要拿 A 筛选的 cursor 请求 B）。

### 5.4 SES-01：`GET /api/sessions`

```bash
curl -i 'http://127.0.0.1:3840/api/sessions?state=all'
```

空库：

```json
{"items":[],"total":0,"nextCursor":null}
```

query 参数：

| 参数 | 说明 |
|---|---|
| `query` | 1..120 字符，按 id、标题模糊匹配（忽略大小写）；空字符串 400 |
| `state` | `open`（默认）/`archived`/`all` |
| `pinned` | `true` / `false` |
| `limit` | 1..100，默认 20 |
| `cursor` | 上一页 `nextCursor` |

排序为：置顶优先、最近活动倒序、稳定次序。每项 Session 至少包含：

```text
sessionId, title, state, pinned, activeTaskId, taskIds,
lastActivityAt, version, approvalMode, loopMode,
maxLoopIterations, budgetEnvelope
```

`version` 从 1 开始，本批只读不递增。`taskIds` 是同一 Session 的任务数组。
下一页请求必须保持相同 `query/state/pinned/limit`，只替换 `cursor`；条件变化时请从第一页重新开始，混用旧 cursor 会得到 400。

本批没有 `POST /api/sessions`；空库的 Session 页只能为空。不要用完整旧 UI 的“新建会话”按钮验收 Batch A，它属于 Batch B。已有数据库可能返回历史 Session，历史 `loopMode=autonomous` 只读可见，不表示它可以在 Web 上自动运行。

### 5.5 SSE-01：`GET /api/events`

最简连接（当前 cursor 起点）：

```bash
curl -N -H 'Accept: text/event-stream' \
  'http://127.0.0.1:3840/api/events'
```

从 Dashboard/其他响应的游标继续：

```bash
curl -N -H 'Accept: text/event-stream' \
  'http://127.0.0.1:3840/api/events?after=evt-f9751e2d1cce-0'
```

浏览器重连时带 `Last-Event-ID`，它**优先于** query 的 `after`：

```bash
curl -N -H 'Accept: text/event-stream' \
  -H 'Last-Event-ID: evt-f9751e2d1cce-0' \
  'http://127.0.0.1:3840/api/events?after=evt-f9751e2d1cce-0'
```

帧格式：

```text
id: evt-f9751e2d1cce-1
event: session.updated
data: {"eventId":"evt-f9751e2d1cce-1","type":"session.updated","occurredAt":"...Z","sessionId":"...","taskId":null,"turnId":null,"nodeId":null,"payload":{...}}

```

- `id` 必须与 data 里的 `eventId` 相同；`event` 必须与 data 的 `type` 相同；
- 每帧 data 是合法 `EventEnvelope`；SSE data 可以有多行，但我们的输出是单行 JSON；
- 15 秒没有事件会收到注释帧 `: keepalive`（不是业务事件，不要放进事件列表或游标）；
- 省略 cursor 时从连接建立时的当前 head 之后开始，不重放历史帧；`after` / `Last-Event-ID` 才会从该游标之后补发；
- 游标过期（超过保留窗口）、未知或缺失时：HTTP 仍是 200 SSE，发送一帧 `event: stream.reset` 后**关闭连接**。客户端应重新获取快照再建立连接；
- `after` 为空/超过 128 字符，或 `Last-Event-ID` 过长：在切换为 SSE 之前返回 400 JSON Problem；
- 收到连接后不要自动把 `Last-Event-ID` 与 `after` 同时变化后重试旧值；重连以当前 eventId 为准。

未知游标实际响应（fresh DB 中使用 `?after=unknown-cursor`）：

```text
HTTP/1.1 200 OK
content-type: text/event-stream; charset=utf-8

id: reset_12368ec6a1e54c00
event: stream.reset
data: {"eventId":"reset_12368ec6a1e54c00","type":"stream.reset","occurredAt":"2026-12-26T15:39:15.916Z","sessionId":null,"taskId":null,"turnId":null,"nodeId":null,"payload":{"reason":"unknown"}}

```

过期游标的 `payload.reason` 为 `expired`；保留记录缺失/跳号为 `gap`。`stream.reset` 本身是控制帧，不要当成可无限重试的 cursor；它之后应重新读快照。

心跳验收可执行（会等待约 16 秒）：

```bash
curl -N --max-time 17 -H 'Accept: text/event-stream' \
  'http://127.0.0.1:3840/api/events'
```

预期在约 15 秒时看到一行 `: keepalive`。

---

## 6. 公共响应约定

### 成功 JSON 响应的 headers

```text
X-Request-Id: req_<16 hex>
X-Event-Cursor: evt-<epoch>-<seq>
X-Synced-At: <UTC RFC3339 Z>
Content-Type: application/json; charset=utf-8
```

- `X-Request-Id`：每次请求生成，服务端日志排查用；
- `X-Event-Cursor`：生成此 JSON 时的快照事件 head，不是说本次请求一定产生了事件。把 Dashboard 的 cursor 保存后可作为 SSE 的起点；
- `X-Synced-At`：这个快照的服务端生成时间；
- 时间是 UTC；不要用浏览器本地时间解析为无时区 Date 再回传。

### Problem

任何 4xx/404/503 错误都是 JSON `Problem`，不会返回 Fastify 默认文本：

```json
{
  "code": "BAD_REQUEST",
  "message": "说明",
  "requestId": "req_...",
  "retryable": false,
  "fields": [{"field": "limit", "reason": "..."}]
}
```

`fields` 可选。body 的 `requestId` 必须与错误响应头 `X-Request-Id` 相同。

本批常见映射：

```text
400 BAD_REQUEST 查询参数格式/枚举/上限/游标不匹配
404 NOT_FOUND   未知路由
503 UNAVAILABLE 服务端未预期错误（内部排查；不要当业务校验）
```

不要重试 `retryable=false` 的错误并改参数之外的隐式状态；用户输入错误应直接提示字段。

---

## 7. 验收清单

把以下步骤交给前端 / QA，逐项打勾：

```text
[ ] pnpm run build 成功
[ ] pnpm run web:smoke:batch-a 全程 PASS
[ ] 全新 --home 启动服务，看到 contract 0.3.0-mvp.1 的 listening 行
[ ] GET /api/dashboard 返回 200，Dashboard schema 合法，
    X-Request-Id / X-Event-Cursor / X-Synced-At 齐全
[ ] GET /api/settings 返回 200，defaults 为 3/15/70，
    响应中没有任何 apiKey 明文
[ ] GET /api/notifications 空页结构为
    {items:[],total:0,nextCursor:null,unreadCount:0}
[ ] GET /api/sessions 空页结构为 {items:[],total:0,nextCursor:null}
[ ] 用 /api/sessions?limit=1 取 cursor，再用相同条件请求下一页；
    改 state/query/pinned 后复用旧 cursor 得 400 BAD_REQUEST
[ ] 用 /api/notifications?limit=0 得 400 Problem，
    response header X-Request-Id === body.requestId
[ ] GET /api/events?after=bad-cursor 收到 stream.reset（unknown）后连接关闭
[ ] GET /api/events 建立连接，等待约 15s 看到 : keepalive
[ ] 带 Last-Event-ID 的连接优先使用该 header，而不是 query 的 after
[ ] GET /api/does-not-exist 得 404 Problem，不带 Fastify 默认文本
[ ] 已启动服务只绑定 127.0.0.1；未把模型密钥写进报告/截图
```

若以上某个步骤不通过，按 [README 的问题模板](./README.md#问题回报模板) 回传：至少附请求与响应的 headers、`requestId`、cursor、实际 SSE 帧，以及服务端启动的 commit。

---

## 8. 内部验证与实现说明（供排查）

本批的实现/测试由以下文件承载：

```text
packages/host/src/events.ts            durable event log + cursor + wait/prune
packages/host/src/idempotency.ts       M1 契约要求的幂等存储基础
packages/host/src/settings.ts          read-only Settings snapshot
packages/host/src/workspace.ts         Dashboard / Session read models
packages/host/src/notifications.ts     Approval -> notification projection
packages/host/src/web-presenters.ts    Session / Task frozen DTO mapping
packages/host/src/store.ts             migration v10 + after-commit wakeups
packages/composition/src/index.ts      shared CLI/Web Cordis assembly
packages/web-api/src/server.ts         WebApiPlugin + routes + SSE + static
packages/web-api/src/http.ts           Problem + query/cursor helpers
apps/server/src/index.ts               process entrypoint + graceful shutdown
scripts/web-smoke/batch-a.mjs          this batch's real-process smoke
```

本地验证结果：

```text
pnpm run build   通过
pnpm test        94 / 94 通过
pnpm run web:smoke:batch-a  PASS
```

已有与新增测试：

- 全量 78 项原有测试保持通过，新增事件/幂等/read model 3 项，以及 Web API 6 个子用例；总计 94 项；
- 契约校验仍覆盖 30 个冻结操作和 22 MUST + 8 RESERVED 事件；
- migration v10 追加 `workspace_meta`、`events`、`idempotency_records`，以及 `chat_sessions.version/pinned`；旧 migration 未改。

调试时注意：SQLite 的 `events` 不是 return code 的替身；事件写入和业务写入在同一 SQLite 事务，只有提交后才唤醒 SSE 等待者。失败请求不得产生伪事件。SSE 读取的是持久事件表，不是内存队列；因此重启/断线后仍可从合法 cursor 继续。

本批的 SSE 是真实的 HTTP 增量流；`EXE-02` 的节点历史分页不属于本批，也没有 `/api/execution-events` 这样的旧全量接口。
