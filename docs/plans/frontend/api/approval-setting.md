# 全局自动审批设置接口（0.7.0-approval.1）

一个设置资源，两个 HTTP 方法：

| 方法 | 路径 | 用途 | 成功 |
|---|---|---|---|
| `GET` | `/api/settings/approval-mode` | 读取“关闭审批”开关当前状态 | 200 `ApprovalSetting` |
| `PUT` | `/api/settings/approval-mode` | 打开/关闭全局自动审批 | 200 `ApprovalSetting` |

`ApprovalSetting`：

```json
{ "autoApprove": true }
```

- `autoApprove=true`：全局自动通过所有已允许但等待人工确认的审批；后续 Web 与 CLI 会话的新审批请求也自动通过。已存在的待审批请求会立即被批准。决策记录为 `decidedBy=settings-auto-approve`。
- `autoApprove=false`：关闭全局自动审批，后续请求恢复按每个会话自己的 `approvalMode` 处理。Web 会话是 `human`，会再次等待人工确认；CLI 的 `self-approve` 会话继续由会话策略自动批准。
- 它只替代“人工点确认”，**不绕过**授权范围、`allowedRisks`、能力/预算/审批 TTL 等策略检查；被策略拒绝的工具仍会被拒绝。
- `PUT` 不需要 `If-Match` 或 `Idempotency-Key`；重复写同一个布尔值是 no-op，以最后一次写入为准。
- 请求体只接受 `autoApprove` 布尔字段；多了或类型不对返回 422 `VALIDATION_FAILED`，query 只允许空。
- 设置持久化在 `workspace_meta`，重启服务后保持。`GET /api/settings` 的旧字段不变。

## 前端按钮

设置页进入时调用 `GET` 初始化按钮；点击后调用 `PUT` 并采用响应体里的 `autoApprove` 作为按钮状态。

```bash
curl -s http://127.0.0.1:3840/api/settings/approval-mode
curl -s -X PUT http://127.0.0.1:3840/api/settings/approval-mode \
  -H 'Content-Type: application/json' --data '{"autoApprove":true}'
```

契约见 [openapi.approval.yaml](openapi.approval.yaml)。
