# Batch B 前端联调：会话、附件、授权与任务创建

**批次：** M2 / Batch B
**契约：** Web API `0.3.0-mvp.1`（冻结文件：[openapi.yaml](../../plans/frontend/api/openapi.yaml)）
**后端实现：** 本文件同提交，提交信息为 `feat(web): implement M2 Batch B creation flow`

本批把空工作区变成可以创建真实任务的工作区。所有序列都可以用真实 HTTP 请求复现；不需要本地路径、不需要手写 SQLite。

---

## 1. 本批覆盖

| 编号 | 接口 |
|---|---|
| SES-02 | `POST /api/sessions` |
| SES-03 | `GET /api/sessions/{sessionId}` |
| SES-10 | `GET /api/sessions/{sessionId}/attachments` |
| SES-11 | `POST /api/sessions/{sessionId}/attachments` |
| SES-12 | `GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview` |
| ENG-02 | `POST /api/engagements` |
| TSK-01 | `GET /api/tasks` |
| TSK-02 | `GET /api/tasks/create-options` |
| TSK-03 | `POST /api/tasks` |
| TSK-04 | `GET /api/task-requests/{clientRequestId}` |
| TSK-05 | `GET /api/tasks/{taskId}` |

新增 migration v11：engagements 业务字段、tasks 创建快照/请求字段、`artifact_tasks` 多对多、`task_creation_requests`、chat_messages 消息标识列。旧的 CLI / 附件 / 任务行为保持兼容。

**不包含：** 发送消息、任务 start/pause/resume/end、执行节点与审批决策。新任务创建后是 `draft`，`actions: ["start"]`；前端应显示“开始”但不能在本批真正启动任务（启动属于 M4）。

---

## 2. 启动与快速验证

与 Batch A 相同，使用隔离的临时 home：

```bash
pnpm run build
node apps/server/dist/src/index.js --home /tmp/screwllum-web-batch-b --port 3840
```

如果想验证模型/参数只读投影，在启动前把测试用 `models.json` 放在 `<home>/pi/models.json`，并加：

```bash
--model local-gateway/auto/deepseek-v4.1-flash
```

没有 `models.json` 时 `create-options.models` 为空，默认 `models` 是 `unconfigured`，仍可创建草稿；真实 Pi 执行需要配置模型。

本批独立冒烟（自启临时服务器，写入 `models.json` 样例，不读取真实密钥）：

```bash
pnpm run web:smoke:batch-b
```

期望摘要：

```text
PASS target http://127.0.0.1:<port>
PASS SES-02 create + idempotent replay
PASS ENG-02 create engagement
PASS SES-11 upload, SES-10 list, SES-12 preview
PASS TSK-02 options, TSK-03 create, TSK-01 list, TSK-05 detail, TSK-04 request, SES-03 detail
BATCH B SMOKE PASS
```

对已启动的服务：

```bash
node scripts/web-smoke/batch-b.mjs --base-url http://127.0.0.1:3840
```

脚本使用带时间戳的幂等键和 clientRequestId，可在同一个服务上重复运行。

---

## 3. 推荐联调顺序

按下面顺序实测，能覆盖所有本批接口和关键约束：

```text
1. POST /api/sessions                     创建空会话，记住 sessionId
2. POST /api/engagements                  登记授权，记住 engagementId/version
3. POST /api/sessions/{id}/attachments   上传一个文本文件，记住 attachmentId
4. GET  .../attachments/{id}/preview      确认 ready 与文本
5. GET  /api/tasks/create-options          记住 defaultsVersion
6. POST /api/tasks                         用 sessionId/attachmentId/version 创建任务
7. GET  /api/tasks/{taskId}                核对 TaskDetail
8. GET  /api/task-requests/{clientRequestId} 核对创建请求快照
9. GET  /api/tasks?status=all              核对列表、计数、筛选
10. GET /api/sessions/{sessionId}           核对 tasks、activeTaskId、attachmentCount
```

### 3.1 创建空会话

```bash
curl -i -X POST http://127.0.0.1:3840/api/sessions \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: debug-session-1' \
  -d '{}'
```

成功 `201` 的 body 是 `Session`：

```json
{
  "sessionId": "session_fce0fae9220646ba",
  "title": "新会话",
  "state": "open",
  "pinned": false,
  "activeTaskId": null,
  "taskIds": [],
  "lastActivityAt": "2026-12-26T16:19:33.454Z",
  "version": 1,
  "approvalMode": "human",
  "loopMode": "single",
  "maxLoopIterations": 8,
  "budgetEnvelope": {
    "maxTotalTurns": 45,
    "maxTotalToolCalls": 240,
    "maxTopups": 2
  }
}
```

默认值：`human` + `single` + 8 + `45/240/2`。省略 `budgetEnvelope` 子字段也逐项取默认。

必须验证：

- 同一个 `Idempotency-Key` + 相同内容重发，返回同一个 `sessionId`（201，不创建第二个）；
- 相同 key、不同内容 → `409 IDEMPOTENCY_CONFLICT`；
- 缺 `Idempotency-Key` → 400 `BAD_REQUEST`；
- `{"loopMode":"autonomous"}` 或 `{"approvalMode":"self-approve"}` → **422 `POLICY_UNSUPPORTED`**，绝不静默改成 single/human；
- 未知 JSON 字段、非法数值 → 422 `VALIDATION_FAILED`。

### 3.2 登记业务授权

```bash
curl -i -X POST http://127.0.0.1:3840/api/engagements \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: debug-engagement-1' \
  -d '{
    "name":"内部资料复核",
    "owner":"文档组",
    "scope":"已归档文档集合",
    "exclusions":["未发布资料"],
    "validFrom":"2026-12-17",
    "validTo":"2027-01-06",
    "policy":"confirm_write",
    "target":"https://docs.example.test:8443/archive"
  }'
```

`201` 返回 `Engagement`，关键字段：

```json
{
  "engagementId": "eng_56d6b769483e494e",
  "name": "内部资料复核",
  "owner": "文档组",
  "scope": "已归档文档集合",
  "exclusions": ["未发布资料"],
  "validFrom": "2026-12-17",
  "validTo": "2027-01-06",
  "policy": "confirm_write",
  "version": 1,
  "status": "active",
  "usable": true,
  "reason": null,
  "taskIds": [],
  "updatedAt": "2026-12-27T..."
}
```

规则：

- 日期是 `YYYY-MM-DD`，按 `Asia/Shanghai` 自然日含首尾；`validTo < validFrom` → 422 `VALIDATION_FAILED`。
- `status`：`scheduled` / `active` / `expiring`（剩余 ≤7 日）/ `expired` / `disabled`；只有 `usable=true` 可用于创建任务。
- `Idempotency-Key` 语义与会话相同。创建成功不会发送 `engagement.updated`（RESERVED，MVP 可例外不发）；重新读 `GET /api/tasks/create-options` 即可看到。
- 编译器把 `read_only` 映射为 passive、把 `confirm_write` 映射为 passive+active；两种策略下 passive 动作（如 `http_probe`、只读 builtin）默认自动放行，`confirm_write` 的 active 动作（`bash/write/edit`）仍逐次人工批准；自由文本 `scope/exclusions` 是业务展示，不会伪造成可执行 deny 规则。可解析的 `target`（URL/host/IP/CIDR）才进入技术 allow；不可解析的目标不会扩大权限（工具 capability 被标记为不可用）。

### 3.3 上传、列出与预览附件

上传只接受 multipart 的**一个 `file` 字段**，1 字节到 20 MiB，不接受 localPaths：

```bash
curl -i -X POST http://127.0.0.1:3840/api/sessions/<sessionId>/attachments \
  -H 'Idempotency-Key: debug-upload-1' \
  -F 'file=@./review.md;type=text/markdown'
```

成功 `201`：

```json
{
  "attachmentId": "file_589fc4e462184671",
  "sessionId": "session_fce0fae9220646ba",
  "file": {
    "name": "review.md",
    "mediaType": "text/markdown",
    "bytes": 13,
    "sha256": "09864de796d5d21ec60233e50414a4ca50fbb9bc50f555a885456c4b353d58ae"
  },
  "taskIds": [],
  "createdAt": "2026-12-26T16:19:33.477Z",
  "version": 1
}
```

同一 idempotency key + 同文件名 + 同内容重发返回同一 attachment；不同内容 → 409 `IDEMPOTENCY_CONFLICT`。0 字节/缺文件 → 422 `VALIDATION_FAILED`；超过 20 MiB → 413 `FILE_TOO_LARGE`；非 multipart → 415 `UNSUPPORTED_MEDIA`。原文件名最多 255 字符。

列表：

```bash
curl -i 'http://127.0.0.1:3840/api/sessions/<sessionId>/attachments?limit=20'
curl -i 'http://127.0.0.1:3840/api/sessions/<sessionId>/attachments?taskId=<taskId>&query=review'
```

返回 `AttachmentPage`。`taskIds` 是完整复用列表；同一附件可以关联同会话的多个任务，首版没有修改引用集的独立接口。列表游标绑定 `taskId/query/limit`，更换条件时从首页重查。

预览：

```bash
curl -i 'http://127.0.0.1:3840/api/sessions/<sessionId>/attachments/<attachmentId>/preview'
```

`Preview.state`：

| state | 前端显示 |
|---|---|
| `ready` | 显示 `text`；`truncated=true` 时截断提示（最多 65536 字符） |
| `unsupported` | 显示 `reason`，`text=null`（本批支持 UTF-8 文本/代码类） |
| `missing` | 原文件缺失，显示原因 |
| `expired` | 预留状态，本批不会产生 |

未知 session/attachment、或 attachment 不属于该 session → 404 `NOT_FOUND`。

### 3.4 读取创建选项

```bash
curl -i http://127.0.0.1:3840/api/tasks/create-options
```

返回 `CreateOptions`：

- `engagements`：每个授权的 `snapshot`、`usable`、`reason`（不可用也返回，不要隐藏原因）；
- `models`：只读 `providerId/modelId/label/available/reason`；模型授权由服务端默认值决定，本批不提供模型写入；
- `defaults`：`defaultsVersion`、解析后的角色模型、参数、初始预算 `{workers:3,turns:15,calls:70}` 和 `unavailableModelIds`；
- `bounds`：`min {1,3,1}` / `max {8,1000,10000}`；实际创建时还会校验所选会话的每任务上限（默认 45 turns / 240 calls）；
- `kinds`：8 种任务类型。

创建 TSK-03 时必须回传当前读到的 `engagementVersion` 和 `defaultsVersion`。选项变化后重读，不用旧快照盲重试。模型/参数在创建时冻结进任务配置快照；之后服务商变化不影响历史任务显示。设置响应绝不包含模型密钥。

### 3.5 创建任务

```bash
curl -i -X POST http://127.0.0.1:3840/api/tasks \
  -H 'Content-Type: application/json' \
  -d '{
    "clientRequestId":"debug-task-1",
    "sessionId":"<sessionId>",
    "attachmentIds":["<attachmentId>"],
    "name":"文档站基线复核",
    "objective":"核对文档清单，整理已归档记录的差异。",
    "kind":"general",
    "engagementId":"<engagementId>",
    "engagementVersion":1,
    "defaultsVersion":1,
    "overrides":{"budget":{"workers":2,"turns":20,"calls":80}}
  }'
```

201 返回 `TaskDetail`（示例节选）：

```json
{
  "clientRequestId": "debug-task-1",
  "task": {
    "taskId": "task_78d81ff86e8849cc",
    "sessionId": "session_fce0fae9220646ba",
    "engagementId": "eng_56d6b769483e494e",
    "engagementName": "内部资料复核",
    "pendingApprovalIds": [],
    "name": "文档站基线复核",
    "kind": "general",
    "status": "draft",
    "progress": 0,
    "phase": "待开始",
    "waitReason": null,
    "pendingApprovals": 0,
    "actions": ["start"],
    "version": 1
  },
  "objective": "核对文档清单，整理已归档记录的差异。",
  "config": {
    "source": "custom",
    "budget": {"workers":2,"turns":20,"calls":80},
    "models": {"pi":"auto/deepseek-v4.1-flash","planner":"auto/deepseek-v4.1-flash","worker":"auto/deepseek-v4.1-flash"},
    "unavailableModelIds": []
  },
  "attachmentIds": ["file_589fc4e462184671"],
  "sourceMessageId": null,
  "sessionPolicy": {
    "approvalMode":"human","loopMode":"single","maxLoopIterations":8,
    "budgetEnvelope":{"maxTotalTurns":45,"maxTotalToolCalls":240,"maxTopups":2}
  }
}
```

关键规则：

- `clientRequestId` 是 TSK-03 唯一的幂等键（没有 `Idempotency-Key` header）。同 id + 同内容重发返回第一次的 201 `TaskDetail`；同 id 不同内容 → 409 `IDEMPOTENCY_CONFLICT`；
- `sessionId: null` 表示同时创建一个 Web 默认策略的空会话，此时 `attachmentIds` 必须为 `[]` 且不能有 `sourceMessageId`；
- `overrides` 省略或只包含非空 `budget`。`overrides.models`、`overrides.parameters`、`localPaths`、空 `{}` → 422 `VALIDATION_FAILED`；
- `sourceMessageId` 必须属于该会话的用户消息；普通创建省略即可（发消息属于 M3，本批没有可用来源消息）；
- 无效授权/会话/附件/来源消息 → 422 `REFERENCE_INVALID`；
- `engagementVersion`/`defaultsVersion` 过期或授权不可用 → 409 `STALE_OPTIONS`；需要重读 TSK-02；
- 预算必须落在 `bounds` 且不超过会话 `budgetEnvelope`；超了 → 422 `VALIDATION_FAILED`；
- 创建任务、绑定会话、绑定附件、预算账户、事件、`task_creation_requests` 都在一个 SQLite 事务里；响应中 `X-Event-Cursor` 是该事务提交后的 head。

创建后 Session 的 `taskIds` 增加、`activeTaskId` 指向新任务、`version` 递增；附件 `taskIds` 增加。SSE 会看到 `session.updated`、`attachment.updated`（如绑定附件）和 `session.task_bound`，payload 分别是完整 Session、Attachment、Task。

### 3.6 核对创建请求与打开任务

```bash
curl -i http://127.0.0.1:3840/api/task-requests/debug-task-1
curl -i http://127.0.0.1:3840/api/tasks/<taskId>
```

`TSK-04` 返回 `CreationStatus`：

```json
{"clientRequestId":"debug-task-1","status":"created","result":{ "...首次 TaskDetail..." },"retryAfterMs":null}
```

未知 clientRequestId → 404 `NOT_FOUND`。`created` 的 `result` 是**首次成功快照**；即使任务后来改动，核对请求仍返回首次快照（后续的当前状态从 TSK-05 读）。`processing` 只在未来的异步路径出现，重试前按 `retryAfterMs`；`not_created` 才可原内容原键重试。网络超时后先查 TSK-04，不要直接重建。

TSK-05 返回当前 `TaskDetail`（含当前 `sessionPolicy`、授权创建时快照、配置、`attachmentIds`、创建/结束时间）。`endedAt`/`endReason` 本批为 null。

### 3.7 任务列表

```bash
curl -i 'http://127.0.0.1:3840/api/tasks?status=all&sort=updated_desc&limit=20'
curl -i 'http://127.0.0.1:3840/api/tasks?status=draft&query=复核&engagementId=<id>&sessionId=<id>&pendingApproval=false&sort=name_asc'
```

`TaskPage` 含 `items/total/nextCursor/counts`。`total` 是当前筛选命中数；`counts` 是整个工作空间固定八种状态 + `pendingApproval`（含待审的任务数），不随筛选、排序、分页变化。`pendingApproval=true/false` 过滤有待审/无待审任务；本批不产生审批，所以均为 0。

`sort`：`updated_desc`（默认）、`created_desc`、`name_asc`。`cursor` 绑定全部筛选、排序和 `limit`；换条件需从首页重查。排序为最近优先，同时间以 id 稳定排序。

### 3.8 打开会话

```bash
curl -i http://127.0.0.1:3840/api/sessions/<sessionId>
```

返回 `SessionDetail`：`session`（含当前 `taskIds`、`activeTaskId`、version）、`tasks`（完整 Task 摘要列表）、`activeTurn`（本批恒为 null）、`attachmentCount`。未知 session → 404。

---

## 4. 幂等与 headers 速查

```text
POST /api/sessions                        header Idempotency-Key 必填
POST /api/engagements                     header Idempotency-Key 必填
POST /api/sessions/{id}/attachments        header Idempotency-Key 必填；按文件名 + 字节摘要核对
POST /api/tasks                            body clientRequestId 必用；无 Idempotency-Key
GET  /api/task-requests/{clientRequestId}  只在 created 时带 result
```

同 key 同内容返回首次已确定结果；同 key 不同内容 → 409 `IDEMPOTENCY_CONFLICT`。幂等记录至少保留 24 小时，创建请求记录至少 7 天。所有 JSON 成功响应都有 `X-Request-Id`、`X-Event-Cursor`、`X-Synced-At`；错误是 `Problem`，`requestId` 等于 `X-Request-Id`。

常见错误：

```text
400 BAD_REQUEST          body 不是 JSON 对象/缺必需 header/query 不合法
404 NOT_FOUND            session/attachment/task/creation 不存在或不属于父级
409 IDEMPOTENCY_CONFLICT key 相同内容不同
409 STALE_OPTIONS        engagementVersion/defaultsVersion 过期或授权不可用
409 STATE_CHANGED        创建请求仍处理中等状态冲突
413 FILE_TOO_LARGE       >20 MiB
415 UNSUPPORTED_MEDIA    上传不是 multipart/form-data
422 POLICY_UNSUPPORTED  新会话请求 self-approve/autonomous
422 REFERENCE_INVALID    无效关联（跨会话附件、无效来源消息等）
422 VALIDATION_FAILED    字段/业务约束不满足（含模型覆盖、localPaths）
```

---

## 5. 前端验收清单

```text
[ ] pnpm run build && pnpm run web:smoke:batch-b 全程 PASS
[ ] 空 home 启动服务，POST /api/sessions {} -> 201 Session；
    默认 human/single/8/45/240/2；同 key 重发同 ID；不同内容 409
[ ] POST /api/sessions loopMode=autonomous -> 422 POLICY_UNSUPPORTED（不是静默降级）
[ ] POST /api/engagements 合法 -> 201 Engagement usable=true；
    validTo 早于 validFrom -> 422
[ ] multipart 单文件上传 -> 201 Attachment；同 key 同内容重发同 ID；
    0 字节 -> 422；>20MiB -> 413；列表/预览 ready 正常
[ ] GET /api/tasks/create-options 合法；记住 defaultsVersion 和 engagementVersion
[ ] POST /api/tasks 创建 draft 任务 -> 201 TaskDetail；
    task.actions=["start"]，status=draft，config.source=custom（传了 budget）
[ ] POST /api/tasks 同 clientRequestId + 同内容重发同 taskId；改内容 409
[ ] 传 overrides.models 或 localPaths -> 422 VALIDATION_FAILED
[ ] 传过期 engagementVersion -> 409 STALE_OPTIONS
[ ] 传不属于该会话的 attachmentId -> 422 REFERENCE_INVALID
[ ] sessionId=null 且 attachmentIds=[] 创建成功，自动生成新会话
[ ] 同一附件绑定第二个任务成功；SES-10 taskIds 同时包含两个 taskId
[ ] GET /api/tasks 过滤/排序/分页/计数正确；GET /api/tasks/{id} 是当前 TaskDetail
[ ] GET /api/task-requests/{id} 返回 created + 首次快照；不存在 404
[ ] GET /api/sessions/{id} 返回 tasks、activeTaskId、attachmentCount
[ ] 用任务创建响应的 X-Event-Cursor 开 SSE 后能收到 session.task_bound，
    attachment.updated 的 payload 含完整 taskIds 且 taskId 字段为 null
```

**当前前端提示：** `screwllum-ui` 仍在旧全量 mock 基线。本批可先按本 SQL/curl 流程做 API 联调；前端真实页面需要先在 gating 层只启用本批 11 个接口，隐藏未实现的消息发送、任务操作按钮、设置编辑、旧独立 evidence/findings/report/knowledge 等入口。任务创建结果的 `actions:["start"]` 是真实状态，但 M2 没有 `/start` 路由；按钮可以先显示为禁用/提示“下一批开放”，不要点击后伪装成功。

---

## 6. 本次验证

```text
pnpm run build              通过
pnpm test                   97 / 97 通过
pnpm run web:smoke:batch-a  PASS（保持）
pnpm run web:smoke:batch-b  PASS
```

新增测试覆盖：

- 授权编译保守映射与上海自然日边界；
- Session 创建/策略拒绝/幂等重放与冲突；
- Engagement 创建/版本/日期与授权快照；
- 多文件/空文件/幂等上传、列表、预览、多任务复用；
- TSK-02 选项投影、TSK-03 创建/预算覆盖/无效引用/过期版本/隐式会话、TSK-01/04/05；
- SessionDetail、事件 payload 契约校验；
- migration v11 与旧 78 项测试兼容。

相关性文件：

```text
packages/host/src/web-batch-b.ts       命令、读模型与事务
packages/host/src/web-authorization.ts 业务授权 -> 技术授权编译
packages/host/src/web-errors.ts        transport-neutral 错误
packages/host/src/artifacts.ts         upload 与 artifact_tasks 多对多
packages/host/src/settings.ts          ResolvedConfig 解析
packages/host/src/store.ts             migration v11
packages/web-api/src/server.ts         Batch B 路由与 multipart
packages/web-api/src/http.ts           Problem extras
scripts/web-smoke/batch-b.mjs          本批真实进程冒烟
```
