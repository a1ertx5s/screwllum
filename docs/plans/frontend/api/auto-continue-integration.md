# 会话自动续跑 · 后端接口与前端适配

**版本 `0.10.0-auto-continue.1`，累计 95 个操作。** 契约见 [openapi.auto-continue.yaml](openapi.auto-continue.yaml)。

这是 `0.9.0-model-setup.1` 的增量：新增会话级自动续跑开关（`SES-14` / `SES-15`），后端在任务需要下一步时自动发起下一轮 Operator。它和现有的 `loopMode`、`maxLoopIterations` **相互独立**：Web 会话仍然使用 `loopMode=single`，但每次自动回合是独立的 single 回合，**没有自动轮数上限**。

## 1. 新接口

| 方法 | 路径 | 用途 | 成功响应 |
|---|---|---|---|
| `GET` | `/api/sessions/{sessionId}/auto-continue` | 读取当前会话的自动续跑开关 | `200 SessionAutoContinue` |
| `PUT` | `/api/sessions/{sessionId}/auto-continue` | 设置开关 | `200 SessionAutoContinue` |

路径参数 `sessionId` 为会话编号。接口**不需要** `If-Match` 或 `Idempotency-Key`，也没有查询参数。

### GET

```http
GET /api/sessions/session_123/auto-continue
```

```json
{ "sessionId": "session_123", "enabled": false }
```

新会话默认 `enabled=false`。开关保存在服务端，重连、刷新和重启后保持。

### PUT

```http
PUT /api/sessions/session_123/auto-continue
Content-Type: application/json

{ "enabled": true }
```

成功响应仍是当前状态：

```json
{ "sessionId": "session_123", "enabled": true }
```

- `enabled` 必须是布尔值；缺少字段、类型错误或多余字段返回 `422 VALIDATION_FAILED`。
- 相同值重复提交是 no-op，不会额外触发自动回合。
- 会话不存在返回 `404 NOT_FOUND`。
- 会话已归档时设置返回 `422 REFERENCE_INVALID`；读取仍返回当前值。
- 服务不可用返回 `503 UNAVAILABLE`。
- 开关值发生变化时，后端会把 `chat_sessions.version` 加一并发出普通的 **`session.updated`** 事件。注意：`Session` DTO 本身没有 `autoContinue` 字段（为了不修改已有 `Session` 的严格 schema），监听方收到事件后若需要展示开关状态，请重新调用本接口。
- 当前接口只提供 `enabled` 查询，不暴露内部待续跑/代际状态，也不返回自动轮数。

## 2. 自动续跑行为

会话有一个后端持久化的开关，默认关闭；开关是会话级的，不影响其他会话。

### 开启

- 开关打开本身是一次触发。如果该会话**没有**处于 `active` 或 `closing` 的任务，后端会立即排队一次自动回合；若此时有用户发起的回复还在进行，自动回合等该回复结束后再开始。
- 如果当前已有运行中的任务，开启后不会立刻插入 Operator；等任务被引擎暂停或进入终态后再自动开始。
- 开启期间，如果自动回合已经在进行，不会并发启动第二轮，也不会打断当前回复。

### 触发条件

自动续跑由**任务状态变化**驱动：

- 任务被引擎暂停：例如 `planner-no-new-intents`、预算/预算耗尽、运行异常等需要操作员查看的暂停；
- 任务进入 `completed`、`failed` 或 `cancelled`；
- 没有更早的自动回合正在运行，且没有任何关联任务仍处于 `active` 或 `closing`。

用户通过 `POST /api/tasks/{taskId}/pause` 或任务界面按钮**主动暂停**的任务不会触发自动续跑，因此“暂停任务”仍然是用户停止当前自动推进的安全方式。要停止整个会话的自动推进，请关闭会话开关。

### 没有轮数上限

- 自动续跑**不设最大轮数**，也不读取 `maxLoopIterations`；不要在前端显示或承诺“最多自动 N 轮”。
- 自动续跑不会在没有变化时反复请求模型：每次自动回合结束后，只有在这回合期间又发生了新的任务触发事件，才会继续安排下一轮；否则等待下一次任务状态变化或用户再次打开开关。
- 多个任务在自动回合进行中完成时，这些触发会合并为同一会话的一次待续跑，不会并发。
- 自动回合自己通过 Operator 工具启动/恢复的任务，后续进入暂停或终态时仍会正常触发下一轮。

### 关闭

- 关闭立即清除尚未触发的自动续跑，并且**中止当前正在执行的自动回合**；对应 turn 会以 `status=stopped`、`reason="自动续跑已关闭"` 结束。
- 关闭只影响自动发起的回合；用户自己发送的回合不会被中止。
- 关闭后已经运行的后台任务继续执行，只是不再自动唤醒 Operator。任务状态仍可在页面查看。
- 再次打开会重新建立一次触发；不会恢复之前已经中止的自动回合。

### 中断与重启

- 服务重启时，未完成的自动回合会按现有逻辑标成 `interrupted`；如果开关仍为开启且有待续跑状态，后端会在服务恢复后继续调度。前端不需要在重启后重新打开开关。
- 用户手动停止自动回合后，自动开关仍保持开启，但不会马上重启一轮；下一次任务触发或用户重新操作才会继续。

## 3. 自动消息在前端的长相

每次自动回合由后端创建一轮正常的 Web Turn：

- 触发消息是一条 **`role: "system"`** 的消息，`taskId` 为 `null`，文本以固定前缀 **`[自动续跑]`** 开头，后面是后端给 Operator 的继续执行指令。
- 对应的 `turn.userMessageId` 指向这条 `system` 消息；`assistantMessageId` 和助手回复保持原有的流式/完成协议。
- 辅助消息通过现有的 SSE `user.message` 事件发出（payload 是常规 `Message`，只是 `role` 为 `system`）；随后照常出现 `turn.started`、`assistant.delta`、`assistant.message`、`tool.*`、`turn.finished`。**没有新增 SSE 事件类型。**
- 助手文本、工具调用和 `activeTurn` 的变化都继续走现有事件和轮询逻辑，不需要新的轮播或额外订阅。

现有前端把非 `user` 角色渲染成“Pi Engine”样式；自动续跑开启后，这条系统触发消息会先出现。请按产品选择：

1. 推荐：将 `role === "system"` 且文本以 `[自动续跑]` 开头的消息渲染成紧凑的系统提示，或直接从消息列表隐藏；
2. 无论如何，不要把自动触发消息当成用户手写的消息，也不要允许对它做“引用/编辑”等用户消息操作；
3. 自动生成的助手消息仍按普通助手消息显示，建议保留任务链接、工具步骤和停止按钮。

触发器文本前缀和后端常量保持一致：`AUTO_CONTINUE_PREFIX = "[自动续跑]"`（见 [web-m3.ts](../../../../packages/host/src/web-m3.ts)）。不要仅依赖完整提示文本做判断，完整文本可能随模型提示词调整。

## 4. 前端需要开发的内容

1. **会话开关控件**：在会话头部或会话级操作区加“自动续跑”开关。会话打开/切换时调用 `GET`，把 `enabled` 渲染为开关状态；切换时 `PUT { enabled }`。
2. **乐观状态与错误回滚**：请求失败（网络、404、422、503）保留原状态并提示；不要只改本地状态而不重新查询。相同值不重复发送。
3. **状态同步**：收到 `session.updated` 后，在刷新会话详情的同时重新 `GET /auto-continue`，让其他标签页/窗口看到开关变化。不要把 `Session` 响应当作开关来源。
4. **运行指示**：可利用现有 `session.activeTurn` 展示“自动续跑中/回复中”；后端没有单独的自动运行标志。开关开不等于每一刻都有活动回合。
5. **系统触发消息**：处理 `role === "system"` 的自动触发消息（隐藏或样式化），并确保 `turn.userMessageId` 指向系统消息时，重试/分组/消息跳转不假定它一定是用户角色。
6. **关闭行为**：关闭后若收到 `turn.finished`（`status=stopped`、`reason="自动续跑已关闭"`），应结束运行指示并展示已停止状态；不要自动重试这个回合。
7. **不展示不存在的上限**：UI 和文案不要写“最多自动 N 轮”。旧的 `loopMode` / `maxLoopIterations` 字段仍存在，但不属于这个开关的配置项。
8. **接口版本升级**：前端生成真实接口类型时把输入契约从 `openapi.model-setup.yaml` 切到 `openapi.auto-continue.yaml`；这会让真实模式类型包含 `getAutoContinue` / `setAutoContinue`，原有接口和 schema 不变。

## 5. 请求/响应示例

读取：

```bash
curl -s http://127.0.0.1:3840/api/sessions/session_123/auto-continue
```

开启：

```bash
curl -s -X PUT http://127.0.0.1:3840/api/sessions/session_123/auto-continue \
  -H 'Content-Type: application/json' \
  -d '{"enabled":true}'
```

关闭：

```bash
curl -s -X PUT http://127.0.0.1:3840/api/sessions/session_123/auto-continue \
  -H 'Content-Type: application/json' \
  -d '{"enabled":false}'
```

两者成功都返回：

```json
{ "sessionId": "session_123", "enabled": true }
```

## 6. 验收清单

- 会话加载时能读到默认 `false`；开启后刷新页面、重连 SSE、重启服务仍为 `true`。
- 开启开关且存在暂停任务/无活动任务时，后端自动创建一轮系统触发消息并完成助手回复。
- 自动回合进行中，前端显示活动回复；轮次结束/新的任务暂停时能自动出现下一轮，**没有前端或后端的轮数上限**。
- 手动暂停任务不触发自动续跑；关闭开关不会被正在运行的后台任务自动重新打开。
- 活动自动回合存在时关闭开关，收到停止事件，界面不再显示运行中。
- `session.updated` 到达后开关状态在其他标签页同步；不依赖 `Session` DTO 中不存在的字段。
- 无需 `If-Match` / `Idempotency-Key` 即可切换；重复提交同值不会触发新回合。
- 归档会话调用 `PUT` 返回 `422 REFERENCE_INVALID`。
