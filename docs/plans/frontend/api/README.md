# Screwllum Web API 接口清单

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

首版交付 **30 个操作**，包括 28 个 JSON 操作、1 个单文件上传和 1 条 SSE 连接。3 个异步 202 操作已计入 JSON。22 种 MUST 事件和 8 种 RESERVED 事件分别列出，事件名不计作独立接口。

- 后端导入 [openapi.yaml](openapi.yaml)。按[开发指导](backend-guide.md)实现并依据[首版页面范围](coverage.md)验收。
- 按[请求参数全表](parameters.md)查嵌套字段、默认值和调用位置。点击下方编号查看完整 HTTP 请求与响应。
- 前端第五阶段的 [87 个接口](full/README.md)与[旧 OpenAPI](full/openapi.yaml)单独归档。额外的 57 个操作仅供完整模拟工程和后续设计使用。

## 本版关键约定

| 主题 | 首版决定 |
| --- | --- |
| 会话 | [SES-02](sessions.md#ses-02) 传 `{}` 默认 `human + single`，不支持的策略返回 `422 POLICY_UNSUPPORTED`。[任务详情](tasks.md#tsk-05) 必返 `sessionPolicy` |
| 预算 | [BudgetUsage](schemas.md#budgetusage) 分任务区分分配、已用、预留及追加次数。会话上限逐任务生效 |
| 模型 | **不开放模型或参数覆盖**。只读分配和参数，创建只接受 `overrides.budget`。`actions` 不包含 `configure` |
| 附件 | [SES-11](sessions.md#ses-11) 上传后以 `attachmentIds` 在同会话多任务复用。Web 禁止 `localPaths` |
| 调度 | 启动与继续由后端调度。停止回复、断开 SSE 和关闭浏览器均不取消后台任务 |
| 事件 | [SSE-01](events.md#event-list) 是唯一事件流，EXE-02 是 JSON 历史记录。外层 Web Turn 区别于内部循环 |
| 协议 | 单操作员 `operator`。时间戳 UTC。普通幂等和事件至少各保留 24 小时，创建请求记录至少保留 7 天 |

## 启动依赖

先读 DSH-01 获取 `X-Event-Cursor`，再建立 SSE-01。SET-01、NTF-01 和 SES-01 提供首屏只读设置、通知和会话。详情窗口沿用同一连接。

## 工作台概览 · 1

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [DSH-01](dashboard.md#dsh-01) | 工作台概览 | `GET /api/dashboard` | REST | `200` [`Dashboard`](schemas.md#dashboard) |

## 会话、消息与附件 · 11

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [SES-01](sessions.md#ses-01) | 检索会话 | `GET /api/sessions` | REST | `200` [`SessionPage`](schemas.md#sessionpage) |
| [SES-02](sessions.md#ses-02) | 创建空会话 | `POST /api/sessions` | REST | `201` [`Session`](schemas.md#session) |
| [SES-03](sessions.md#ses-03) | 打开会话 | `GET /api/sessions/{sessionId}` | REST | `200` [`SessionDetail`](schemas.md#sessiondetail) |
| [SES-05](sessions.md#ses-05) | 回看历史消息 | `GET /api/sessions/{sessionId}/messages` | REST | `200` [`MessagePage`](schemas.md#messagepage) |
| [SES-06](sessions.md#ses-06) | 向 Pi 发送消息 | `POST /api/sessions/{sessionId}/messages` | REST · 异步受理 | `202` [`Turn`](schemas.md#turn) |
| [SES-07](sessions.md#ses-07) | 核对回复 | `GET /api/sessions/{sessionId}/turns/{turnId}` | REST | `200` [`Turn`](schemas.md#turn) |
| [SES-08](sessions.md#ses-08) | 停止本次回复 | `POST /api/sessions/{sessionId}/turns/{turnId}/stop` | REST | `200` [`Turn`](schemas.md#turn) |
| [SES-09](sessions.md#ses-09) | 重试或重新生成 | `POST /api/sessions/{sessionId}/turns/{turnId}/retry` | REST · 异步受理 | `202` [`Turn`](schemas.md#turn) |
| [SES-10](sessions.md#ses-10) | 列出会话附件 | `GET /api/sessions/{sessionId}/attachments` | REST | `200` [`AttachmentPage`](schemas.md#attachmentpage) |
| [SES-11](sessions.md#ses-11) | 上传会话附件 | `POST /api/sessions/{sessionId}/attachments` | 上传 · 单文件 | `201` [`Attachment`](schemas.md#attachment) |
| [SES-12](sessions.md#ses-12) | 预览会话附件 | `GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview` | REST | `200` [`Preview`](schemas.md#preview) |

## 任务与创建 · 9

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [TSK-01](tasks.md#tsk-01) | 任务分页与概览 | `GET /api/tasks` | REST | `200` [`TaskPage`](schemas.md#taskpage) |
| [TSK-02](tasks.md#tsk-02) | 读取创建选项 | `GET /api/tasks/create-options` | REST | `200` [`CreateOptions`](schemas.md#createoptions) |
| [TSK-03](tasks.md#tsk-03) | 确认创建任务 | `POST /api/tasks` | REST | `201` [`TaskDetail`](schemas.md#taskdetail) |
| [TSK-04](tasks.md#tsk-04) | 核对创建请求 | `GET /api/task-requests/{clientRequestId}` | REST | `200` [`CreationStatus`](schemas.md#creationstatus) |
| [TSK-05](tasks.md#tsk-05) | 打开任务 | `GET /api/tasks/{taskId}` | REST | `200` [`TaskDetail`](schemas.md#taskdetail) |
| [TSK-06](tasks.md#tsk-06) | 开始任务 | `POST /api/tasks/{taskId}/start` | REST | `200` [`Task`](schemas.md#task) |
| [TSK-07](tasks.md#tsk-07) | 暂停任务 | `POST /api/tasks/{taskId}/pause` | REST | `200` [`Task`](schemas.md#task) |
| [TSK-08](tasks.md#tsk-08) | 继续任务 | `POST /api/tasks/{taskId}/resume` | REST | `200` [`Task`](schemas.md#task) |
| [TSK-09](tasks.md#tsk-09) | 提前结束 | `POST /api/tasks/{taskId}/end` | REST · 异步受理 | `202` [`Task`](schemas.md#task) |

## 执行过程与任务数据 · 2

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [EXE-01](execution.md#exe-01) | 读取运行快照 | `GET /api/tasks/{taskId}/execution` | REST | `200` [`Execution`](schemas.md#execution) |
| [EXE-02](execution.md#exe-02) | 回看节点执行过程 | `GET /api/tasks/{taskId}/nodes/{nodeId}/events` | REST | `200` [`NodeRecordPage`](schemas.md#noderecordpage) |

## 业务授权登记 · 1

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [ENG-02](authorizations.md#eng-02) | 登记业务授权 | `POST /api/engagements` | REST | `201` [`Engagement`](schemas.md#engagement) |

## 审批与待办 · 3

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [APR-01](approvals.md#apr-01) | 查询待办与处理历史 | `GET /api/approvals` | REST | `200` [`ApprovalPage`](schemas.md#approvalpage) |
| [APR-02](approvals.md#apr-02) | 核对审批详情 | `GET /api/approvals/{approvalId}` | REST | `200` [`Approval`](schemas.md#approval) |
| [APR-03](approvals.md#apr-03) | 提交决定 | `POST /api/approvals/{approvalId}/decision` | REST | `200` [`Approval`](schemas.md#approval) |

## 设置与模型快照 · 1

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [SET-01](settings.md#set-01) | 载入系统设置 | `GET /api/settings` | REST | `200` [`Settings`](schemas.md#settings) |

## 只读通知 · 1

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [NTF-01](notifications.md#ntf-01) | 读取通知 | `GET /api/notifications` | REST | `200` [`NotificationPage`](schemas.md#notificationpage) |

## 实时事件与断线恢复 · 1

| 编号 | 用途 | 方法与路径 | 类型 | 成功响应 |
| --- | --- | --- | --- | --- |
| [SSE-01](events.md#sse-01) | 订阅工作空间变更 | `GET /api/events` | SSE · 22 MUST + 8 RESERVED | `200` [`EventEnvelope`](schemas.md#eventenvelope) |
