# Web MVP 前端联调交付

本目录按批次保存前端联调文档。每批交付只在真实服务、全新数据目录上跑通冒烟后才记录样例输出。

## 批次

- [Batch A — 启动基线与工作区只读接口](./batch-a-startup.md)
- [Batch B — 会话、附件、授权与任务创建](./batch-b-create.md)
- [Batch C — 对话与 Turn](./batch-c-chat.md)
- [Batch D — 任务执行、节点与审批](./batch-d-execution-approval.md)
- [前端适配交接文档（Batch C/D）](./frontend-adaptation-guide.md) ← 交给前端同学的总入口
- [M5 · 5 个补齐 MUST 事件前端适配单](./frontend-must-events-adaptation.md) ← 新增 5 个事件的增量适配
- [M5 真实验收记录（进行中）](./m5-acceptance-record.md)
- [AI 对话 Markdown 排版（前端，f46ecb8）](../../plans/frontend/phase-6.md#chat-markdown)
- [Web MVP 2 · 结果闭环范围（草案）](../../plans/web-mvp2-results-scope.md)

## 交付约定

每份批次文档都附有：

- 后端实现提交与新的真实服务行为范围；
- 启动、停止和独立测试数据目录的方式；
- 本批接口的请求/响应样例、headers 与错误样例；
- 可直接执行的冒烟脚本；
- 前端联调步骤、验收清单和问题回报格式。

契约版本始终保持为 [0.3.0-mvp.1](../../plans/frontend/api/openapi.yaml)。如果联调需要修改字段、状态或语义，先更新契约并明确版本，再同步修改后端、前端和本文档，不静默改变行为。

## MUST 事件覆盖（2026-12-27 补齐）

22 个 MUST 事件现在都有实际发送点。本轮补齐的 5 个：

| 事件 | 触发 |
|---|---|
| `intent.updated` | Planner 创建 intent、Worker claim、finish、fail / orphan 恢复 |
| `fact.created` | Worker / Operator 成功 `record_fact` |
| `budget.updated` | task 预算 reserve / settle / release / top-up（`budget_version` 递增） |
| `activity.created` | 追加任务活动（`activity.created` 的 payload.eventId 与 SSE eventId 相同，便于去重） |
| `session.focus_changed` | `bindTask` 或显式切换 activeTask 时（session.version 同时递增） |

补的回归断言在 `packages/web-api/test/web-api-batch-cd.test.ts`，逐条通过冻结的 OpenAPI EventEnvelope schema 校验；前端逐事件适配项见 [frontend-must-events-adaptation.md](./frontend-must-events-adaptation.md)。

## 前端 Markdown 排版（2026-12-27）

前端已把会话 / 任务内 Pi 的 `assistant.message.text`、`assistant.delta.text` 以及只读节点的 `summary` 按 GFM Markdown 渲染并支持代码高亮、表格和复制。**后端无需改动**：这些字段一直是保留换行的原样字符串，契约仍是 `0.3.0-mvp.1`。细节与验收见 [phase-6 · 6.7](../../plans/frontend/phase-6.md#chat-markdown)。

## 通用冒烟命令

```bash
pnpm run build
pnpm run web:smoke:batch-a
pnpm run web:smoke:batch-b
pnpm run web:smoke:batch-cd   # 用脚本化模型替代真实 LLM，可在无密钥时跑完 C/D 流程
```

该命令会自己启动一个临时数据目录上的真实后端进程，不依赖当前 `~/.screwllum` 数据，也不会留下常驻进程。

## 问题回报模板

```text
批次 / 后端 commit：
契约版本：
用例编号：
操作步骤：
实际请求（method、路径、headers）：
实际响应（status、body、X-Request-Id、X-Event-Cursor、X-Synced-At）：
实际 SSE 帧 / eventId / cursor：
预期结果：
实际现象：
截图或录屏：
```

收到报告后先在全新数据目录复现，再补回归测试、修复并更新对应批次文档。
