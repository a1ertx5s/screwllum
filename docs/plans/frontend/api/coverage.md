# MVP 页面与接口范围

[30 个接口](README.md) · [后端开发指导](backend-guide.md) · [请求参数](parameters.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [事件分级](events.md) · [OpenAPI](openapi.yaml)

**Web API v0.3.0-mvp.1 · 首版冻结 · 真实服务待联调**

共 30 个 HTTP 操作。按功能范围区分首版和暂缓，以下分组不代表页面数量。

| 功能 | 首版入口 | 暂缓 |
| --- | --- | --- |
| 工作台 | 初始概览和游标 | 趋势、待办列表、全局搜索 |
| AI 会话 | 创建、读取、多任务绑定、历史、发送、停止与重试 | 置顶、归档、改名、策略编辑、自主循环与自动审批入口 |
| 会话附件 | 上传、列表、预览、建任务复用已有附件 | 创建后的批量引用编辑、本地路径入参 |
| 任务中心 | 列表、创建及结果核对、详情、开始、暂停、恢复、提前结束 | 创建时模型和参数覆盖、运行中改配置及手动追加预算 |
| 执行过程 | 运行快照和只读节点历史，必要的数据及摘要随快照返回 | 独立意图、事实、活动检索与备注 |
| 业务授权 | 新建任务中的登记与选项 | 完整授权管理、历史和编辑 |
| 审批中心 | 列表、详情、决定 | 导出 |
| 通知和设置 | 初始只读快照 | 标记已读、设置写入和配置预检 |
| 证据、发现、知识、报告 | 保留已有快照内摘要和历史引用 | 独立页面与读写接口 |
| AI 绘画 | 无 | 全部 |

## 接口编号对照

[全量历史契约](full/README.md)保留原编号和模拟实现说明。下表中 57 个暂缓操作不在首版 OpenAPI 中。切换真实服务前，前端需要隐藏写入口并停用对应请求。

| 模块 | 首版 | 暂缓 |
| --- | --- | --- |
| 工作台与全局检索 | [DSH-01](parameters.md#dsh-01) | [DSH-02](full/parameters.md#dsh-02)、[DSH-03](full/parameters.md#dsh-03)、[DSH-04](full/parameters.md#dsh-04) |
| 会话、消息与附件 | [SES-01](parameters.md#ses-01)、[SES-02](parameters.md#ses-02)、[SES-03](parameters.md#ses-03)、[SES-05](parameters.md#ses-05)、[SES-06](parameters.md#ses-06)、[SES-07](parameters.md#ses-07)、[SES-08](parameters.md#ses-08)、[SES-09](parameters.md#ses-09)、[SES-10](parameters.md#ses-10)、[SES-11](parameters.md#ses-11)、[SES-12](parameters.md#ses-12) | [SES-04](full/parameters.md#ses-04)、[SES-13](full/parameters.md#ses-13) |
| 任务与创建 | [TSK-01](parameters.md#tsk-01)、[TSK-02](parameters.md#tsk-02)、[TSK-03](parameters.md#tsk-03)、[TSK-04](parameters.md#tsk-04)、[TSK-05](parameters.md#tsk-05)、[TSK-06](parameters.md#tsk-06)、[TSK-07](parameters.md#tsk-07)、[TSK-08](parameters.md#tsk-08)、[TSK-09](parameters.md#tsk-09) | [TSK-10](full/parameters.md#tsk-10) |
| 执行过程与任务数据 | [EXE-01](parameters.md#exe-01)、[EXE-02](parameters.md#exe-02) | [EXE-03](full/parameters.md#exe-03)、[EXE-04](full/parameters.md#exe-04)、[EXE-05](full/parameters.md#exe-05)、[EXE-06](full/parameters.md#exe-06)、[EXE-07](full/parameters.md#exe-07)、[EXE-08](full/parameters.md#exe-08) |
| 业务授权 | [ENG-02](parameters.md#eng-02) | [ENG-01](full/parameters.md#eng-01)、[ENG-03](full/parameters.md#eng-03)、[ENG-04](full/parameters.md#eng-04)、[ENG-05](full/parameters.md#eng-05)、[ENG-06](full/parameters.md#eng-06) |
| 审批与待办 | [APR-01](parameters.md#apr-01)、[APR-02](parameters.md#apr-02)、[APR-03](parameters.md#apr-03) | [APR-04](full/parameters.md#apr-04) |
| 证据库 | — | [EVD-01](full/parameters.md#evd-01)、[EVD-02](full/parameters.md#evd-02)、[EVD-03](full/parameters.md#evd-03)、[EVD-04](full/parameters.md#evd-04)、[EVD-05](full/parameters.md#evd-05)、[EVD-06](full/parameters.md#evd-06) |
| 安全发现与复核 | — | [FND-01](full/parameters.md#fnd-01)、[FND-02](full/parameters.md#fnd-02)、[FND-03](full/parameters.md#fnd-03)、[FND-04](full/parameters.md#fnd-04) |
| 知识库 | — | [KB-01](full/parameters.md#kb-01)、[KB-02](full/parameters.md#kb-02)、[KB-03](full/parameters.md#kb-03)、[KB-04](full/parameters.md#kb-04)、[KB-05](full/parameters.md#kb-05)、[KB-06](full/parameters.md#kb-06)、[KB-07](full/parameters.md#kb-07)、[KB-08](full/parameters.md#kb-08)、[KB-09](full/parameters.md#kb-09)、[KB-10](full/parameters.md#kb-10)、[KB-11](full/parameters.md#kb-11)、[KB-12](full/parameters.md#kb-12)、[KB-13](full/parameters.md#kb-13) |
| 报告中心 | — | [RPT-01](full/parameters.md#rpt-01)、[RPT-02](full/parameters.md#rpt-02)、[RPT-03](full/parameters.md#rpt-03)、[RPT-04](full/parameters.md#rpt-04)、[RPT-05](full/parameters.md#rpt-05) |
| 系统设置与模型 | [SET-01](parameters.md#set-01) | [SET-02](full/parameters.md#set-02)、[SET-03](full/parameters.md#set-03)、[SET-04](full/parameters.md#set-04)、[SET-05](full/parameters.md#set-05)、[SET-06](full/parameters.md#set-06)、[SET-07](full/parameters.md#set-07)、[SET-08](full/parameters.md#set-08)、[SET-09](full/parameters.md#set-09)、[SET-10](full/parameters.md#set-10)、[SET-11](full/parameters.md#set-11) |
| 通知 | [NTF-01](parameters.md#ntf-01) | [NTF-02](full/parameters.md#ntf-02) |
| 实时事件与断线恢复 | [SSE-01](parameters.md#sse-01) | — |
