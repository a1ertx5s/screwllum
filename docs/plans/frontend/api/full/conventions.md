# Web API 通用约定

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

以下是前端建议的联调基线。路径前缀、枚举、默认值和限制均可在后端确认后修订。所有示例使用虚构资料。示例之间相互独立，单个接口的请求和成功响应可以配对阅读。

## 地址、传输与时间

| 项目 | 约定 |
| --- | --- |
| 基址 | 同源 `/api`。OpenAPI 将前缀放在 servers 中，客户端拼接一次。路径中的变量须按单个路径段编码。 |
| JSON | 普通请求和响应使用 `application/json` 与 UTF-8。无请求体的操作不发送空 JSON。200 表示已完成，201 表示新建资源，202 需按编号继续查询或等待事件。 |
| 文件上传 | 使用 `multipart/form-data` 与单个 `file` 部件。浏览器负责生成 boundary。以接口注明的字节数和文本长度分别校验。 |
| 文件下载 | 按对应 MIME 读取响应体。成功时按 Content-Disposition 提供的文件名保存。错误使用 JSON，不能保存为文件。导出不受分页游标限制，省略筛选时导出全部。 |
| 实时变化 | 使用 `GET /api/events` 与 `text/event-stream`。一条连接覆盖工作空间，断线规则见[事件清单](events.md)。 |
| 时间 | 时间戳为包含时区偏移的 RFC 3339。自然日格式为 YYYY-MM-DD，按工作空间时区计算，示例用 UTC+08:00。日期范围两端均包含，仅传一端表示另一端不限。起始日不能晚于截止日。 |
| 值与编号 | 编号统一按非空字符串传输，保留大小写。版本、执行轮次、分页大小是整数。布尔查询参数传 true 或 false。文本长度按 Unicode 码点计，标题、名称和说明去除首尾空白，Markdown 保留换行。 |
| 可选与空值 | 必填但可空时必须带键。选填字段无值可省略，默认值在各接口表中列明。无默认值的可选筛选字段省略时不限制结果。数组空集为 []。未声明的 JSON 字段不应提交。 |

## 快照、顺序与分页

| 响应头 | 适用范围 | 用途 |
| --- | --- | --- |
| `X-Request-Id` | 所有成功及错误响应 | 一次 HTTP 请求的跟踪号。错误时等于正文 requestId。 |
| `X-Event-Cursor` | 业务 JSON 成功响应 | 生成快照时包含的最后一个工作空间事件。初次接续从此位置之后开始。 |
| `X-Synced-At` | 业务 JSON 成功响应 | 该数据最后一次成功同步的服务端时间。离线时保留原值。 |
| `Content-Disposition` | 文件下载成功响应 | 提供建议文件名，含非 ASCII 字符时使用 filename*。 |

分页返回 items、total 和 nextCursor。第一页省略 cursor，下一页原样传回 nextCursor，null 表示已到末页。客户端保存已访问页的游标以便返回。筛选、排序或 limit 改变后从第一页重查。列表默认按最新活动时间倒序，时间相同按稳定编号升序。消息和节点记录向前取历史，页内按 sequence 升序。任务统计与发现等级统计的口径见各自的 counts 字段。

## 一段会话与多个任务

例如在同一会话里，Pi 仍关注 048，操作员已打开 049。任务内发送只填 049，切回会话并选择“整个会话”后传 null。查看、收件、调度三种状态独立。下方两份请求体展示不同的发送目标。

```json
{
  "sessionId": "ses-01",
  "title": "文档复核",
  "state": "open",
  "pinned": true,
  "activeTaskId": "TSK-2026-048",
  "taskIds": [
    "TSK-2026-048",
    "TSK-2026-049"
  ],
  "lastActivityAt": "2026-12-26T14:35:00+08:00",
  "version": 3
}
```

```json
{
  "taskId": "TSK-2026-049",
  "text": "请总结这一项的记录。"
}
```

```json
{
  "taskId": null,
  "text": "请汇总本会话里两个任务的进度。"
}
```

| 字段或数据 | 约定 |
| --- | --- |
| `sessionId` / `taskIds` | 会话可为空，每个任务恰好属于一个会话。附件属于会话，可引用到该会话内多个任务。 |
| `activeTaskId` | Pi 当前关注的任务，可为空。由会话快照和事件提供，必须属于 taskIds。 |
| `taskId` | 在消息中是必填可空的收件目标。回复时与 replyTo 的目标相同。历史查询的 scope=task 必须同时指定任务，scope=session 与 all 省略 taskId。 |
| 浏览与草稿 | 浏览由路由决定，草稿以 sessionId 和收件目标共同标识。选中知识引用时保留 documentId 与 revision，发送时校验可用性。 |
| 回复、节点与事件 | turnId 是一轮 Pi 回复，round 是执行轮次。nodeId 在所属任务内使用。用户消息与 AI 节点只读记录分别读取，不可互相写入。 |
| 审批编号 | 业务审批使用 approvalId，HTTP 跟踪使用 requestId，创建幂等使用 clientRequestId。运行时采用不同命名时在服务边界转换。 |

## 幂等、并发与失败恢复

1. 创建任务以 clientRequestId 去重。其他有副作用的操作按表传 Idempotency-Key，建议为每次用户确认生成新的随机编号。校验草稿与预览影响无需幂等键。相同方法、资源路径、幂等键和内容重试时返回首次已确定的结果。幂等命中先于版本判断，复用键却改变内容返回 409。

2. 需要并发检查的写操作提交 If-Match，取已读 version 并加双引号，例如 `If-Match: "3"`。设置用 Settings.version，审批用 Approval.version，恢复知识历史用当前 Document.version，任务操作用 Task.version。过期版本返回 412 和 currentVersion。审批已终结时优先返回 409 和 currentApproval。

3. 任务创建超时后用 TSK-04 查询。processing 时等待 retryAfterMs，created 时读取 result.task.taskId，not_created 时允许同内容同键重试。记录缺失或网络故障不能证明首次请求未成功。新会话创建时 sessionId 为 null，attachmentIds 为空数组，并省略 sourceMessageId。已有会话必须处于 open 状态。

4. 授权在有效期内且未停用时可用，剩余 7 日内标记 expiring。授权或配置变化时重新取得选项和差异。任务创建锁定业务授权快照、模型显示信息与预算。自定义字段按模块和预算项逐项覆盖其余默认值。恢复继承时重新采用指定 defaultsVersion 的快照，已有消耗保留。

5. 写请求结果未知时先查询对应会话、任务、审批、报告作业或设置现状。保留草稿，避免后台重放。报告生成失败保留 previousVersion。消息中断保留已有内容，按 SES-09 创建新尝试。下载失败时保留当前预览。服务恢复后先更新快照再恢复提交。

## 状态与终点

| 对象 | 状态与操作语义 |
| --- | --- |
| 任务 | draft → active ⇄ paused。正常完成经 closing 到 completed。提前结束经 closing 到 cancelled。异常结束为 failed。终态仍可查记录。待审批是独立计数，按钮以 actions 为准。 |
| 会话与回复 | open ⇄ archived。queued → streaming → completed / stopped / interrupted / failed。同一会话同时最多一轮进行中，停止这轮不改变任务状态。 |
| 审批 | pending → approved / denied / expired / cancelled。以服务端时间和终态为准。审批通过后仍暂停的任务需另行继续。 |
| 发现与报告 | candidate → verified / rejected。报告作业 queued → running → succeeded / failed。旧报告中的输入与复核结论保持冻结。 |
| 知识 | revision 对应正文，version 对应资源整体。恢复旧版本生成新修订。归档保留历史引用。 |
| 通知 | 未读变已读只影响角标，审批和发现按业务状态计入待办。 |

## 错误结构与处理

失败响应为 [`Problem`](schemas.md#problem)。同一 HTTP 状态下按 code 选择处理方式。连接建立前 SSE 也可返回错误状态，浏览器无法读取错误体时通过快照请求确认服务状态。

| HTTP | code | 含义 | 前端行为 |
| --- | --- | --- | --- |
| 400 | `BAD_REQUEST` | 参数格式、筛选组合或游标错误 | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 记录不存在或父子编号不匹配 | 保留当前页面入口，返回列表并刷新 |
| 409 | `STATE_CHANGED` | 对象状态已改变，所选动作不再适用 | 重查详情和可用操作，保留未提交内容 |
| 409 | `IDEMPOTENCY_CONFLICT` | 同一个幂等键提交了不同内容 | 核对首次提交结果，修改内容后使用新键 |
| 409 | `APPROVAL_CLOSED` | 审批已处理、已过期或已撤回 | 用 currentApproval 替换旧记录并刷新待办，停止确认 |
| 409 | `TURN_BUSY` | 同会话已有活动回复 | 按 activeTurnId 恢复对话，保留待发文字 |
| 409 | `STALE_OPTIONS` | 授权、模型、默认配置版本或有效性变化 | 重读创建选项与任务详情，展示差异并重新确认 |
| 409 | `MODEL_IN_USE` | 变更会使模型分配失效 | 重新预览影响并选择可用替代模型 |
| 410 | `SOURCE_GONE` | 原文件或固定修订已失效 | 保留可用元数据和引用标题，停止重复取正文 |
| 412 | `VERSION_CONFLICT` | 已读取的版本落后 | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 413 | `FILE_TOO_LARGE` | 单文件超出上传限制 | 显示文件上限并保留其他表单内容 |
| 415 | `UNSUPPORTED_MEDIA` | 媒体类型或编码不支持 | 提示重新选择文件或转换为 UTF-8 |
| 422 | `VALIDATION_FAILED` | 字段或业务约束不满足 | 将 fields 逐项映射至表单，保持输入内容 |
| 422 | `REFERENCE_INVALID` | 跨会话或跨任务引用、引用已归档或目标不一致 | 重取可选项，清除失效选择后重新确认 |
| 503 | `UNAVAILABLE` | 服务暂时不可用或超时 | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

```json
{
  "code": "VALIDATION_FAILED",
  "message": "字段或业务约束不满足",
  "requestId": "req-7",
  "retryable": false,
  "fields": [
    {
      "field": "objective",
      "reason": "请填写任务目标"
    }
  ]
}
```

复核和审批都要保留用户未提交的意见。审批终态冲突的完整示例见 [APR-03](approvals.md#apr-03)。
