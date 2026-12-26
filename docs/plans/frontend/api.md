# Screwllum 前端接口需求

**Web API v0.3.0-mvp.1 已冻结**。后端使用 [OpenAPI 3.1](api/openapi.yaml)，共 30 个操作，含 1 个上传、1 个 SSE 和 3 个异步受理的 JSON 操作。真实服务待联调。

| 查阅目的 | 文档 |
| --- | --- |
| 确认首版清单及暂缓范围 | [接口索引](api/README.md) · [页面对照](api/coverage.md) |
| 按方法、路径、字段、示例实施 | [参数表](api/parameters.md) · [字段字典](api/schemas.md) · [错误与公共协议](api/conventions.md) |
| 模块顺序与验收 | [后端开发指导](api/backend-guide.md) |
| 确认事件等级与帧格式 | [22 MUST 和 8 RESERVED](api/events.md#event-list) |
| 追溯全量模拟设计 | [0.2.0-draft.2 的 87 个操作](api/full/README.md) · [第二阶段记录](phase-2.md) |

首版使用 `human + single` 新建会话。任务独立计量，允许建任务时指定预算。模型选择与生成参数仅从服务端读取。浏览器使用附件编号，不提供本地路径。任务生命周期由后端调度。单操作员，不增加权限接口。
