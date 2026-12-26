# Web API 通用约定

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

## 传输与身份

| 项目 | 冻结规则 |
| --- | --- |
| 基址 | 同源 `/api`，路径变量按单一路径段编码。单操作员由后端标记为 `operator`，请求无需提供身份。业务授权描述项目范围与期限 |
| 标识 | 沿用主程序资源 ID，HTTP 统一按非空字符串传输，保留大小写。事件或分页游标均不透明。`requestId`、`clientRequestId`、`approvalId`、`turnId` 各有独立用途 |
| 时间 | 全部时间戳使用 UTC RFC 3339，必须以 `Z` 结尾，例如 `2026-12-26T06:35:00Z`。自然日 `YYYY-MM-DD` 按工作空间时区计算，默认 `Asia/Shanghai`，日期区间含首尾 |
| JSON | UTF-8，`application/json`。拒绝未定义键。必填可空字段必须传键。无正文的操作不发送空 JSON。SES-02 和 TSK-09 即使没有可选值仍发送 `{}` |
| 上传 | SES-11 单个 `file` 原始字节，1 字节至 20 MiB。`multipart/form-data` 边界由客户端生成。所有 Web 输入禁止 `localPaths`，只能用同会话 `attachmentIds` |
| 分页 | 默认 `limit=20`，范围 1–100。`items`、`total`、`nextCursor` 必返。末页游标为空值，变更筛选、排序或页大小后从首页重查。列表默认最近优先，同时间以 ID 稳定排序。消息和节点记录向前取历史，页内按 `sequence` 升序 |
| 状态 | 200 为同步结果或最新状态快照，201 为新建，202 仅为受理。消息与重试按 `turnId` 追踪，提前结束按 `taskId` 追踪。SSE 建连成功使用 200 |

## 快照与恢复

- 所有响应有 `X-Request-Id`，失败时与 [Problem](schemas.md#problem) 的 `requestId` 一致。JSON 成功响应还包含 `X-Event-Cursor` 和 `X-Synced-At`。跨域部署应允许页面读到这些头。
- `X-Event-Cursor` 必须与当前已提交快照一致，`X-Synced-At` 使用 UTC。先取 DSH-01，再按快照游标订阅 [SSE-01](events.md#sse-01)。新窗口的读取不能推进整条流。
- 事件至少保留 24 小时，15 秒空闲心跳。断线从上次已消费游标接续。游标失效用 `stream.reset` 重建快照，写请求不自动重放。

## 幂等、并发与提交

1. TSK-03 使用正文 `clientRequestId`，其他有副作用的请求按表提交 `Idempotency-Key`。普通记录至少保留 **24 小时**，创建请求记录至少保留 **7 天**，成功结果与任务长期关联。超出保留期的查询缺失不证明创建失败。
2. 同方法、资源路径、键和内容返回首次已确定结果，先于版本判断。相同键不同内容返回 `409 IDEMPOTENCY_CONFLICT`。上传按文件名和实际内容核对，忽略表单边界。资源变更、请求结果和待发事件一致提交，回滚不得发布成功事件。
3. 资源版本从整数 1 递增。TSK-06～09、APR-03 按对应资源版本提交 `If-Match`，十进制整数加双引号，例如 `"3"`。不匹配返回 `412 VERSION_CONFLICT` 和 `currentVersion`。已结束审批优先返回 `409 APPROVAL_CLOSED` 和 `currentApproval`。
4. TSK-04 的 `processing` 按 `retryAfterMs` 稍后核对，`created` 读取 `result.task.taskId`，`not_created` 才可原内容原键重试。网络错误和 404 均不得自动重建。
5. 统一使用 `422 POLICY_UNSUPPORTED` 处理创建会话时的 `self-approve` 或 `autonomous`。先识别这两种历史策略，再将其他模式拼写错误、越界数值和未知 JSON 键映射到 `422 VALIDATION_FAILED`。无效关联返回 `422 REFERENCE_INVALID`。

## 错误码

以[每个操作](parameters.md)列出的 HTTP 状态与 code 组合为准。SSE 建连前可返回 HTTP 错误，建连后走事件或连接恢复。

| HTTP | code | 语义 | 客户端处理 |
| --- | --- | --- | --- |
| 400 | `BAD_REQUEST` | 参数格式、筛选组合或游标错误 | 修正参数或清空分页游标后重新加载 |
| 404 | `NOT_FOUND` | 记录不存在或父子编号不匹配 | 保留当前页面入口，返回列表并刷新 |
| 409 | `APPROVAL_CLOSED` | 审批已处理、已过期或已撤回 | 用 currentApproval 替换旧记录并刷新待办，停止确认 |
| 409 | `IDEMPOTENCY_CONFLICT` | 同一个幂等键提交了不同内容 | 核对首次提交结果，修改内容后使用新键 |
| 409 | `STALE_OPTIONS` | 授权、模型、默认配置版本或有效性变化 | 重读创建选项与任务详情，展示差异并重新确认 |
| 409 | `STATE_CHANGED` | 对象状态已改变，所选动作不再适用 | 重查详情和可用操作，保留未提交内容 |
| 409 | `TURN_BUSY` | 同会话已有活动回复 | 按 activeTurnId 恢复对话，保留待发文字 |
| 412 | `VERSION_CONFLICT` | 已读取的版本落后 | 按 currentVersion 重取详情，保留草稿，重新确认修改 |
| 413 | `FILE_TOO_LARGE` | 单文件超出上传限制 | 显示文件上限并保留其他表单内容 |
| 415 | `UNSUPPORTED_MEDIA` | 媒体类型或编码不支持 | 提示重新选择文件或转换为 UTF-8 |
| 422 | `POLICY_UNSUPPORTED` | 新会话请求了尚未开放的模式 | 指明对应字段，保留其他输入，不自动切换策略 |
| 422 | `REFERENCE_INVALID` | 跨会话或跨任务引用、引用已归档或目标不一致 | 重取可选项，清除失效选择后重新确认 |
| 422 | `VALIDATION_FAILED` | 字段或业务约束不满足 | 将 fields 逐项映射至表单，保持输入内容 |
| 503 | `UNAVAILABLE` | 服务暂时不可用或超时 | 展示最后同步时间，读请求退避重试，写请求先核对结果 |

本版不包含独立账号、角色或权限管理。临期、过期、停用等状态只描述业务授权。
