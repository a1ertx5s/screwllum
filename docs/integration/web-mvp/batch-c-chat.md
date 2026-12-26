# Batch C 前端联调：会话消息与持久化 Turn

**批次：** M3 / Batch C
**契约：** Web API `0.3.0-mvp.1`
**后端实现：** 提交 `feat(web): implement M3/M4 turns, task driver, execution and approvals`

本批让 Web 会话真正可以发消息。一个 Web Turn 对应一次用户发送，单次 `OperatorService.send()`（Web 默认 `loopMode=single`），不调用 `runObjective()`，也不改 activeTaskId 或浏览状态。

---

## 1. 本批接口

| 编号 | 接口 |
|---|---|
| SES-05 | `GET /api/sessions/{sessionId}/messages` |
| SES-06 | `POST /api/sessions/{sessionId}/messages` |
| SES-07 | `GET /api/sessions/{sessionId}/turns/{turnId}` |
| SES-08 | `POST /api/sessions/{sessionId}/turns/{turnId}/stop` |
| SES-09 | `POST /api/sessions/{sessionId}/turns/{turnId}/retry` |

新增 migration v12：`chat_turns` 表。`chat_messages` 已在 v11 中有 `message_uid/session_sequence/task_id/state/last_index/reply_to/citations_json/attachments_json/links_json/version`。

**前提：** 要得到真实的 `completed` 回复，需要在服务的 `<home>/pi/models.json` 配置可用模型并以 `--model provider/model` 启动。没有配置模型时 Turn 会到 `failed` 终态，错误原因来自 Pi runtime。

---

## 2. 验证命令

真实服务启动方式同 Batch A：

```bash
pnpm run build
node apps/server/dist/src/index.js --home /tmp/screwllum-web-batch-c --port 3840 \
  --model local-gateway/auto/deepseek-v4.1-flash
```

无 API key 时，可用脚本化模型走完整 HTTP 流程：

```bash
pnpm run web:smoke:batch-cd
```

该脚本启动真实 `WebApiPlugin + SQLite + M3/M4 服务`，仅把 LLM 调用替换成确定性脚本运行时（不触网）；覆盖发送 202、delta 流事件、消息分页、stop、retry、任务 start/pause/end、节点与审批。

自动化契约测试（13 个子用例，含 SSE 事件逐条 schema 校验）：

```bash
node --test packages/web-api/dist/test/web-api-batch-cd.test.js
```

---

## 3. 发送消息 SES-06

```http
POST /api/sessions/{sessionId}/messages
Idempotency-Key: debug-msg-1
Content-Type: application/json

{
  "taskId": null,
  "text": "你好，请回复",
  "attachmentIds": []
}
```

`taskId` 必须显式给出：`null` 表示整个会话；字符串必须是同会话任务。**不要根据 activeTaskId 猜目标**。

成功 `202` 返回 `Turn`：

```json
{
  "turnId": "turn_ab12...",
  "sessionId": "session_...",
  "taskId": null,
  "userMessageId": "msg_...",
  "assistantMessageId": "msg_...",
  "attempt": 1,
  "status": "queued",
  "reason": null,
  "retryable": false,
  "version": 1
}
```

- 202 只是受理；应通过 `GET /api/sessions/{id}/turns/{turnId}` 或 SSE 跟踪。
- 同 `Idempotency-Key` 同内容重放首次 `Turn`（202，不新建 Turn）；同 key 不同内容 → `409 IDEMPOTENCY_CONFLICT`。
- 同会话已有 queued/streaming Turn → `409 TURN_BUSY`，body 带 `activeTurnId`。前端依据它恢复当前活动回复，不丢待发文字。
- 归档会话 → 422 `REFERENCE_INVALID`；`taskId` 不属会话 / `replyTo` 不同目标 / `attachmentIds` 跨会话 → 422 `REFERENCE_INVALID`。
- `text` trim 后为空或超过 1800 字符 → 422 `VALIDATION_FAILED`；未知 JSON 字段 → 422 `VALIDATION_FAILED`。
- `citations` 首版只允许省略或 `[]`（OpenAPI `maxItems: 0`），传非空数组 → 422 `VALIDATION_FAILED`。
- `attachmentIds` 去重、必须是当前会话附件；`replyTo` 必须是同会话同目标的消息编号。

---

## 4. 查看 Turn SES-07

```bash
curl -i http://127.0.0.1:3840/api/sessions/<sessionId>/turns/<turnId>
```

`Turn.status`：`queued → streaming → completed | stopped | interrupted | failed`。

- `attempt` 从 1 开始；重试产生**新的 turnId**，attempt+1，`userMessageId` 沿用原问题编号，`assistantMessageId` 换新。
- `version` 每次有效变化递增。
- `retryable` 仅在 stopped/interrupted/failed 后为 true（`completed` 为 false）。
- `GET /api/sessions/{sessionId}` 的 `activeTurn`：存在 queued/streaming 时返回当前 Turn，否则 null。

---

## 5. 历史消息 SES-05

```bash
curl -i 'http://127.0.0.1:3840/api/sessions/<sessionId>/messages?scope=all&limit=20'
curl -i 'http://127.0.0.1:3840/api/sessions/<sessionId>/messages?scope=session&limit=100'
curl -i 'http://127.0.0.1:3840/api/sessions/<sessionId>/messages?scope=task&taskId=<taskId>'
```

`scope` 默认 `all`；`scope=task` **必须**带 `taskId`；`scope=all|session` **禁止**传 `taskId`（否则 400 `BAD_REQUEST`）。

分页约定：先取最近一页，`items` 页内按 `sequence` 升序；`nextCursor` 向前继续。`total` 为同条件总条数。cursor 绑定 `scope/taskId/limit`，条件变化请从首页重查。

`Message` 字段：`messageId/sessionId/turnId/taskId/sequence/role/text/state/lastIndex/replyTo/citations/attachmentIds/links/createdAt/version`。

`state`：`streaming | complete | stopped | interrupted | failed`。用户消息是 `complete`；助手消息流式期间为 `streaming`，结束后对应终态。`lastIndex` 为已保存的 assistant.delta 序号（尚无增量为 0）。

---

## 6. 停止与重试 SES-08 / SES-09

停止：

```bash
curl -i -X POST http://127.0.0.1:3840/api/sessions/<sessionId>/turns/<turnId>/stop \
  -H 'Idempotency-Key: debug-stop-1'
```

返回 `200 Turn`，通常是：

```json
{"status":"stopped","reason":"已手动停止","retryable":true,"version":4}
```

- 只终止匹配 session+turn 的 Web Turn；后台 Task 继续运行。
- 已完成/失败/中断时返回实际终态（`200`）；已经 stopped 时重复 stop 返回原状态。
- 保留已生成文本，助手消息 `state=stopped`。
- stop 需要 `Idempotency-Key`；同 key 同内容重放首次响应。

重试：

```bash
curl -i -X POST http://127.0.0.1:3840/api/sessions/<sessionId>/turns/<turnId>/retry \
  -H 'Idempotency-Key: debug-retry-1'
```

返回 `202 Turn`（新 turnId，attempt+1，同一 userMessageId，新的 assistantMessageId，status=queued）。原 Turn/原尝试完整保留，原助手消息状态不变。

- 完成状态下 retry → `409 STATE_CHANGED`。
- 当前已有活动 Turn → `409 TURN_BUSY`（带 activeTurnId）。
- 未知 turn → 404。

---

## 7. SSE 事件（本批 MUST）

在 SSE-01 同一流上，按 `turnId` 归并：

```text
turn.started      payload = Turn（先有 queued 受理快照，再有 streaming 更新）
user.message      payload = Message（用户消息完整对象）
assistant.delta   payload = {messageId, index, text}；index 从 1 连续递增
assistant.message payload = Message（完整最终文本，可替换已累计的临时正文）
tool.started      payload = {stepId, label, summary}
tool.finished     payload = {stepId, label, summary, success}
turn.finished     payload = Turn（终态，含 reason/retryable）
```

本批不发送 `loop.finished`（Web single 模式正常以 `turn.finished` 结束）。

前端处理建议：

1. 收到 `turn.started` 按 `payload.turnId` 建/更新气泡；`status` 以服务和版本为准。
2. `assistant.delta` 的 **index 必须从 1 连续**；乱序/缺失 index 表示需要回 `GET messages` 校准。
3. `assistant.message` 用完整消息替换临时正文，并保留 `lastIndex`。
4. `turn.finished` 后再允许输入；若 `retryable=true` 显示“重试”。
5. `stream.reset` 或断线用 `Last-Event-ID` 接续；不把心跳（注释行）当事件。
6. 所有事件 `eventId` 与 SSE `id` 行一致，`type` 与 `event` 行一致。

---

## 8. 恢复语义

- 服务重启后，仍处于 queued/streaming 的 Turn 会被标记为 `interrupted`（reason 说明服务重启），`retryable=true`，助手消息 `state=interrupted`，并补发 `turn.finished`；前端可调用 SES-09 重试。
- 进行中的 Web Turn 不影响后台 TaskRun（Task 由 M4 的 supervisor 负责恢复/继续）。
- 断线/刷新不会取消 Turn；SSE 只是事件投影。

---

## 9. 验收清单

```text
[ ] 无 model 时发送消息 → Turn 到 failed；有可用模型时到 completed
[ ] POST messages 返回 202 queued；同 key 同内容重放同 turnId；不同内容 409
[ ] 同会话并发发送 → 409 TURN_BUSY 且带 activeTurnId
[ ] GET turn 能轮询 status/attempt/version/retryable 变化
[ ] GET messages scope=all/session/task 语义正确，顺序/分页/总数正确
[ ] SSE 收到 turn.started、user.message、assistant.delta(index 连续)、assistant.message、turn.finished
[ ] stop → 200 stopped retryable=true；retry → 202 新 turnId attempt=2
[ ] completed 后再 retry → 409 STATE_CHANGED
[ ] 任务消息 taskId 显式传入；不传 taskId 不得发到 activeTask
[ ] 重启后 streaming Turn 变 interrupted，可 retry
```

---

## 10. 本次验证

```text
pnpm run build             通过
pnpm test                  110 / 110 通过
pnpm run web:smoke:batch-cd   PASS（脚本化模型）
```

相关文件：

```text
packages/host/src/web-m3.ts            Turn 持久化、执行循环、消息与事件
packages/host/src/operator.ts          send() 接受外部 turnId / persistMessages=false
packages/host/src/web-approval-view.ts 审批 Web 视图
packages/web-api/src/server.ts         Batch C 路由
packages/web-api/test/web-api-batch-cd.test.ts 自动化测试
packages/web-api/test/scripted-harness.ts       脚本化 smoke 运行器
scripts/web-smoke/batch-cd.mjs         smoke 入口
```
