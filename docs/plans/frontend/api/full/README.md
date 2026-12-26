# Screwllum Web API 接口清单

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[逐项请求参数](parameters.md) · [后端开发指导](backend-guide.md) · [第二阶段验收](../../phase-2.md) · [按页面查接口](coverage.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [SSE 事件](events.md) · [OpenAPI 3.1](openapi.yaml)

**0.2.0-draft.2 · 前端提议 · 待后端确认 · 未联调**　依据[第五阶段前端模拟验收](../../phase-5.md)及独立前端调用核对。业务授权用于约定任务的工作范围、策略和期限。

覆盖 10 个一级页面，共 **87 个接口**。其中普通 REST 请求 77 个，上传 2 个，下载 7 个，SSE 订阅 1 个。订阅包含 **30 种命名事件**，事件不重复计入接口数。

**84 个操作有前端调用入口**，其中包括工作空间事件连接。3 个预留操作为 [EXE-04 意图详情](parameters.md#exe-04)、[EXE-06 事实详情](parameters.md#exe-06)、[EXE-08 任务备注](parameters.md#exe-08)。调用状态来自独立前端源码，不代表已连接主程序。

| 特殊处理 | 接口 | 交接要点 |
| --- | --- | --- |
| 启动和首屏 | DSH-01、SSE-01、SET-01、NTF-01、SES-01 | 先取工作台快照及游标，再连接事件流。工作台路由另需趋势和待办 |
| 唯一 SSE | [SSE-01](events.md#sse-01) | `GET /api/events`，按命名事件接收。EXE-02 的路径也含 events，返回普通 JSON 历史分页 |
| 异步 HTTP 202 | SES-06、SES-09、TSK-09、RPT-02 | 发送、重试、提前结束、生成报告。后续按轮次、任务或作业编号核对 |
| 单文件表单 | SES-11、KB-04 | `multipart/form-data` 的 `file` 部件，附件与知识导入的大小和格式限制不同 |
| 文件下载 | APR-04、EVD-04、EVD-06、FND-04、KB-13、RPT-05、SET-11 | 包括 JSON 附件、Markdown 和归档原副本 |

## 如何使用

1. 从[页面对照](coverage.md)定位业务动作，或在下方按路径、用途、编号检索。每个编号链接到请求参数、成功结构、处理规则和可展开的 HTTP 示例。

2. 按[字段字典](schemas.md)查嵌套对象。机器可读契约以 [openapi.yaml](openapi.yaml) 为准，路径相对于 `/api`。SSE 连接的响应为文本，扩展字段 `x-event-schema` 指向每帧 JSON 结构。

3. 先实现上表的启动依赖，再按 [后端开发指导](backend-guide.md) 分批接入。P0 为首批业务，P1 为后续模块，预留操作可后置。

| 模块 | 接口数 | 优先级 | 涉及界面 |
| --- | --- | --- | --- |
| [工作台与全局检索](dashboard.md) | 4 | P0 | 工作台、我的待办、全局搜索 |
| [会话、消息与附件](sessions.md) | 13 | P0 | AI 会话、任务对话、从消息创建任务、知识引用 |
| [任务与创建](tasks.md) | 10 | P0 | 任务中心、新建确认、任务详情、会话任务卡 |
| [执行过程与任务数据](execution.md) | 8 | P0 | 任务拓扑、居中数据窗口、只读节点对话 |
| [业务授权](authorizations.md) | 6 | P0 | 授权管理、新建任务、任务详情 |
| [审批与待办](approvals.md) | 4 | P0 | 审批中心、工作台、任务节点、Pi 对话、通知 |
| [证据库](evidence.md) | 6 | P1 | 证据库、任务证据窗口、发现详情 |
| [安全发现与复核](findings.md) | 4 | P1 | 安全发现、任务发现窗口、工作台、报告预览 |
| [知识库](knowledge.md) | 13 | P1 | 分类、知识编辑与阅读、任务引用、证据与发现详情 |
| [报告中心](reports.md) | 5 | P1 | 报告中心与任务报告入口 |
| [系统设置与模型](settings.md) | 11 | SET-01 为 P0，其余 P1 | 模型配置、任务默认值、通知偏好、界面与对话、本地数据 |
| [通知](notifications.md) | 2 | NTF-01 为 P0，其余 P1 | 顶部铃铛、未读角标、待办跳转 |
| [实时事件与断线恢复](events.md) | 1 | P0 | 全部一级页面、通知、任务对话与只读执行窗口 |

## 工作台与全局检索

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [DSH-01](dashboard.md#dsh-01) | 工作台概览 | `GET /api/dashboard` | REST · JSON | 返回统计卡、最近任务与会话、发现分布及待办数量。 |
| [DSH-02](dashboard.md#dsh-02) | 切换采集趋势 | `GET /api/dashboard/trend` | REST · JSON | 读取含今天在内的近 7 天或 14 天证据和事实序列。 |
| [DSH-03](dashboard.md#dsh-03) | 查看我的待办 | `GET /api/dashboard/todos` | REST · JSON | 汇总审批、候选发现和即将到期的业务授权。 |
| [DSH-04](dashboard.md#dsh-04) | 全局检索 | `GET /api/search` | REST · JSON | 聚合匹配记录，按相关性返回可直接定位的结果。 |


## 会话、消息与附件

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [SES-01](sessions.md#ses-01) | 检索会话 | `GET /api/sessions` | REST · JSON | 返回置顶优先、其余按最近活动倒序的会话。 |
| [SES-02](sessions.md#ses-02) | 创建空会话 | `POST /api/sessions` | REST · JSON | 取得稳定编号，初始无任务、无关注对象。 |
| [SES-03](sessions.md#ses-03) | 打开会话 | `GET /api/sessions/{sessionId}` | REST · JSON | 恢复会话上下文、任务选择器、附件数量和未完回复。 |
| [SES-04](sessions.md#ses-04) | 修改会话 | `PATCH /api/sessions/{sessionId}` | REST · JSON | 重命名、置顶、取消置顶、归档或恢复。至少传一项，其他字段保持不变。 |
| [SES-05](sessions.md#ses-05) | 回看历史消息 | `GET /api/sessions/{sessionId}/messages` | REST · JSON | 先取最近一页，向前翻页。页内按 sequence 升序。任务对话只取指定任务。 |
| [SES-06](sessions.md#ses-06) | 向 Pi 发送消息 | `POST /api/sessions/{sessionId}/messages` | REST · JSON | 保存用户问题并排队生成回复。回复原消息时目标必须一致。用 turnId 订阅匹配的增量。 |
| [SES-07](sessions.md#ses-07) | 核对回复 | `GET /api/sessions/{sessionId}/turns/{turnId}` | REST · JSON | 刷新或中断时读取权威轮次和消息编号，再用消息历史补全正文。 |
| [SES-08](sessions.md#ses-08) | 停止本次回复 | `POST /api/sessions/{sessionId}/turns/{turnId}/stop` | REST · JSON | 保留已生成文字，仅终止这一轮。若已完成则返回实际终态。 |
| [SES-09](sessions.md#ses-09) | 重试或重新生成 | `POST /api/sessions/{sessionId}/turns/{turnId}/retry` | REST · JSON | 复用原问题、目标和引用，另建回复编号，保留上次尝试。 |
| [SES-10](sessions.md#ses-10) | 列出会话附件 | `GET /api/sessions/{sessionId}/attachments` | REST · JSON | 为上下文、创建确认页和引用管理提供文件与已绑定任务。 |
| [SES-11](sessions.md#ses-11) | 上传会话附件 | `POST /api/sessions/{sessionId}/attachments` | 上传 · multipart/form-data | 上传成功先归入会话，随后可在创建任务或管理引用时绑定。 |
| [SES-12](sessions.md#ses-12) | 预览会话附件 | `GET /api/sessions/{sessionId}/attachments/{attachmentId}/preview` | REST · JSON | 读取脱敏文本和可用状态。不可预览时展示原因。 |
| [SES-13](sessions.md#ses-13) | 保存附件引用 | `PUT /api/sessions/{sessionId}/attachments/{attachmentId}/tasks` | REST · JSON | 整体替换引用任务。清空引用时保留文件。 |


## 任务与创建

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [TSK-01](tasks.md#tsk-01) | 任务分页与概览 | `GET /api/tasks` | REST · JSON | 筛选、排序任务并取得工作空间总数，供列表与状态卡使用。 |
| [TSK-02](tasks.md#tsk-02) | 读取创建选项 | `GET /api/tasks/create-options` | REST · JSON | 呈现业务授权的范围和有效期、允许的任务类型、模型与预算。提交时带回读取的两个版本。 |
| [TSK-03](tasks.md#tsk-03) | 确认创建任务 | `POST /api/tasks` | REST · JSON | 原子写入草稿与引用，返回实际所属会话、授权、配置与附件。clientRequestId 是本操作的幂等键。 |
| [TSK-04](tasks.md#tsk-04) | 核对创建请求 | `GET /api/task-requests/{clientRequestId}` | REST · JSON | 超时后查询。处理中按提示继续核对，已创建跳转，仅确定未创建可重试。 |
| [TSK-05](tasks.md#tsk-05) | 打开任务 | `GET /api/tasks/{taskId}` | REST · JSON | 按稳定编号恢复详情、对话归属、授权快照、配置与可执行操作。 |
| [TSK-06](tasks.md#tsk-06) | 开始任务 | `POST /api/tasks/{taskId}/start` | REST · JSON | 仅草稿可开始。重新核对授权期限、版本、模型和预算。 |
| [TSK-07](tasks.md#tsk-07) | 暂停任务 | `POST /api/tasks/{taskId}/pause` | REST · JSON | 仅运行中可暂停。保留节点、预算和对话。 |
| [TSK-08](tasks.md#tsk-08) | 继续任务 | `POST /api/tasks/{taskId}/resume` | REST · JSON | 从暂停点继续，先核对当前约束与待审情况。 |
| [TSK-09](tasks.md#tsk-09) | 提前结束 | `POST /api/tasks/{taskId}/end` | REST · JSON | 运行中或暂停时确认结束，进入收尾后转 cancelled，保留已有进度。 |
| [TSK-10](tasks.md#tsk-10) | 调整或恢复任务配置 | `PUT /api/tasks/{taskId}/config` | REST · JSON | 按任务 actions 中的 configure 开放。只影响本任务后续轮次，保留已用预算。 |


## 执行过程与任务数据

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [EXE-01](execution.md#exe-01) | 读取运行快照 | `GET /api/tasks/{taskId}/execution` | REST · JSON | 渲染拓扑、阶段、用量与数据卡片计数。 |
| [EXE-02](execution.md#exe-02) | 回看节点执行过程 | `GET /api/tasks/{taskId}/nodes/{nodeId}/events` | REST · JSON | 按节点读取只读对话。首屏取最近记录，向前翻页，页内按 sequence 升序，与实时消息按 eventId 合并。 |
| [EXE-03](execution.md#exe-03) | 检索意图 | `GET /api/tasks/{taskId}/intents` | REST · JSON | 按状态、轮次和节点定位规划步骤。 |
| [EXE-04](execution.md#exe-04) | 预留 · 查看意图 | `GET /api/tasks/{taskId}/intents/{intentId}` | REST · JSON | 查看该步骤的依赖、阻塞原因及关联记录。 |
| [EXE-05](execution.md#exe-05) | 检索事实 | `GET /api/tasks/{taskId}/facts` | REST · JSON | 筛选观测或推断及其来源。 |
| [EXE-06](execution.md#exe-06) | 预留 · 查看事实 | `GET /api/tasks/{taskId}/facts/{factId}` | REST · JSON | 展示事实出处并回查支撑证据。 |
| [EXE-07](execution.md#exe-07) | 读取活动与记录 | `GET /api/tasks/{taskId}/activity` | REST · JSON | 按发生时间倒序显示时间线、备注与关联记录。 |
| [EXE-08](execution.md#exe-08) | 预留 · 添加任务备注 | `POST /api/tasks/{taskId}/notes` | REST · JSON | 追加一条可回看的人工备注。备注不会发给 AI。 |


## 业务授权

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [ENG-01](authorizations.md#eng-01) | 查询业务授权 | `GET /api/engagements` | REST · JSON | 按名称、编号、状态和有效期交集筛选，给授权表和日历提供数据。 |
| [ENG-02](authorizations.md#eng-02) | 登记业务授权 | `POST /api/engagements` | REST · JSON | 登记工作范围和有效期。截止日不得早于起始日。 |
| [ENG-03](authorizations.md#eng-03) | 查看业务授权 | `GET /api/engagements/{engagementId}` | REST · JSON | 查看关联任务、有效性和不可用原因。 |
| [ENG-04](authorizations.md#eng-04) | 更新业务授权 | `PUT /api/engagements/{engagementId}` | REST · JSON | 整份替换可编辑字段，形成新版本。已绑定任务保留原快照。 |
| [ENG-05](authorizations.md#eng-05) | 停用或恢复 | `PUT /api/engagements/{engagementId}/enabled` | REST · JSON | 恢复后仍按有效期计算可用状态，保留关联记录。 |
| [ENG-06](authorizations.md#eng-06) | 回查授权变更 | `GET /api/engagements/{engagementId}/history` | REST · JSON | 按版本倒序展示登记、修改、停用和恢复记录。 |


## 审批与待办

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [APR-01](approvals.md#apr-01) | 查询待办与处理历史 | `GET /api/approvals` | REST · JSON | 在待审批和各终态间查询，时间按申请日过滤。 |
| [APR-02](approvals.md#apr-02) | 核对审批详情 | `GET /api/approvals/{approvalId}` | REST · JSON | 从任一关联入口打开同一份记录。以服务端时间判断截止状态。 |
| [APR-03](approvals.md#apr-03) | 提交决定 | `POST /api/approvals/{approvalId}/decision` | REST · JSON | 按已读版本和截止时间原子判定。冲突时返回生效记录并关闭确认框。 |
| [APR-04](approvals.md#apr-04) | 导出审批记录 | `GET /api/approvals/export` | 文件下载 | 导出全部命中记录及生效意见，忽略未提交的草稿。 |


## 证据库

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [EVD-01](evidence.md#evd-01) | 检索证据 | `GET /api/evidence` | REST · JSON | 按任务、来源节点、类型、收藏、关联发现和采集日期筛选。 |
| [EVD-02](evidence.md#evd-02) | 查看证据 | `GET /api/evidence/{evidenceId}` | REST · JSON | 核对文件摘要、来源和发现链接。 |
| [EVD-03](evidence.md#evd-03) | 预览证据 | `GET /api/evidence/{evidenceId}/preview` | REST · JSON | 取得脱敏文字，截断或不可用时展示对应提示。 |
| [EVD-04](evidence.md#evd-04) | 下载归档副本 | `GET /api/evidence/{evidenceId}/file` | 文件下载 | 按证据编号取对应文件，保留原文件名。 |
| [EVD-05](evidence.md#evd-05) | 收藏或取消收藏 | `PUT /api/evidence/{evidenceId}/bookmark` | REST · JSON | 将证据收藏状态设为指定值。 |
| [EVD-06](evidence.md#evd-06) | 导出证据清单 | `GET /api/evidence/export` | 文件下载 | 按筛选导出所有命中条目的元数据和来源。 |


## 安全发现与复核

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [FND-01](findings.md#fnd-01) | 查询发现与统计 | `GET /api/findings` | REST · JSON | 按任务、状态、等级、证据和登记日检索。 |
| [FND-02](findings.md#fnd-02) | 查看发现与历史 | `GET /api/findings/{findingId}` | REST · JSON | 读取依据、建议、关联证据、复核记录及受影响报告。 |
| [FND-03](findings.md#fnd-03) | 提交人工复核 | `POST /api/findings/{findingId}/reviews` | REST · JSON | 只处理 candidate。成功后返回新版本、复核历史和需更新的报告。 |
| [FND-04](findings.md#fnd-04) | 导出发现 | `GET /api/findings/export` | 文件下载 | 导出当前条件下的发现、证据编号与复核历史。 |


## 知识库

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [KB-01](knowledge.md#kb-01) | 载入分类 | `GET /api/knowledge/categories` | REST · JSON | 显示分类树和各分类文档数。 |
| [KB-02](knowledge.md#kb-02) | 创建分类 | `POST /api/knowledge/categories` | REST · JSON | 新增一个可供文档选择的分类。 |
| [KB-03](knowledge.md#kb-03) | 检索文档 | `GET /api/knowledge/documents` | REST · JSON | 按关键词、来源、引用任务、标签和收藏状态查找文档。 |
| [KB-04](knowledge.md#kb-04) | 导入 Markdown 草稿 | `POST /api/knowledge/import` | 上传 · multipart/form-data | 解析文件后返回编辑预览，确认保存才创建正式文档。 |
| [KB-05](knowledge.md#kb-05) | 保存新文档 | `POST /api/knowledge/documents` | REST · JSON | 保存手工填写、导入或由证据与发现整理的内容。 |
| [KB-06](knowledge.md#kb-06) | 阅读最新文档 | `GET /api/knowledge/documents/{documentId}` | REST · JSON | 取得当前正文、归档状态、来源和已引用任务。 |
| [KB-07](knowledge.md#kb-07) | 保存文档修改 | `PUT /api/knowledge/documents/{documentId}` | REST · JSON | 整份保存并追加新修订。遇到冲突保留本地编辑文本。 |
| [KB-08](knowledge.md#kb-08) | 查看修订历史 | `GET /api/knowledge/documents/{documentId}/revisions` | REST · JSON | 按修订号倒序列出历史内容和恢复来源。 |
| [KB-09](knowledge.md#kb-09) | 打开历史引用 | `GET /api/knowledge/documents/{documentId}/revisions/{revision}` | REST · JSON | 按消息引用的固定修订号读取原文，缺失时保留引用标题。 |
| [KB-10](knowledge.md#kb-10) | 从历史恢复 | `POST /api/knowledge/documents/{documentId}/revisions/{revision}/restore` | REST · JSON | 以指定内容追加新修订，保留原来的历史与来源。 |
| [KB-11](knowledge.md#kb-11) | 归档或恢复文档 | `PUT /api/knowledge/documents/{documentId}/archive` | REST · JSON | 归档后停止新的引用，已有消息继续按修订号回看。 |
| [KB-12](knowledge.md#kb-12) | 切换知识收藏 | `PUT /api/knowledge/documents/{documentId}/bookmark` | REST · JSON | 将收藏标记设为目标值。 |
| [KB-13](knowledge.md#kb-13) | 导出知识文档 | `GET /api/knowledge/documents/{documentId}/revisions/{revision}/file` | 文件下载 | 导出所选修订的 Markdown 正文及标题。 |


## 报告中心

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [RPT-01](reports.md#rpt-01) | 列出任务报告 | `GET /api/reports` | REST · JSON | 包含尚未生成的任务入口、更新标记和最近成功版本。 |
| [RPT-02](reports.md#rpt-02) | 生成或更新快照 | `POST /api/tasks/{taskId}/reports` | REST · JSON | 提交一次生成作业，返回作业编号。已有同任务作业运行时先核对。 |
| [RPT-03](reports.md#rpt-03) | 核对作业状态 | `GET /api/report-jobs/{jobId}` | REST · JSON | 按作业编号核对状态，供刷新或事件缺失后恢复。进度由 report.updated 推送，成功后按返回版本取预览。 |
| [RPT-04](reports.md#rpt-04) | 预览指定版本 | `GET /api/reports/{reportId}/versions/{version}` | REST · JSON | 读取固定章节、审批、证据和各状态发现。 |
| [RPT-05](reports.md#rpt-05) | 按预览版本下载 | `GET /api/reports/{reportId}/versions/{version}/file` | 文件下载 | 按 format 返回 JSON 快照或 Markdown 文件，内容来自同一版。 |


## 系统设置与模型

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [SET-01](settings.md#set-01) | 载入系统设置 | `GET /api/settings` | REST · JSON | 读取服务商、分配方案、参数、任务预算、通知和界面偏好。 |
| [SET-02](settings.md#set-02) | 检查服务商草稿 | `POST /api/settings/providers/validate` | REST · JSON | 校验地址格式、模型名称和标识重复项，仅检查配置，不调用外部模型。 |
| [SET-03](settings.md#set-03) | 预览设置变更 | `POST /api/settings/impact` | REST · JSON | 按候选配置列出受影响的模块、任务和替代模型。reset 仅需 action。 |
| [SET-04](settings.md#set-04) | 添加服务商 | `POST /api/settings/providers` | REST · JSON | 使用前端生成的新服务商和模型稳定编号，保留其他分配。 |
| [SET-05](settings.md#set-05) | 修改服务商与模型 | `PUT /api/settings/providers/{providerId}` | REST · JSON | 编辑、增删或停用模型，整体停用服务商时一并保存替换方案。 |
| [SET-06](settings.md#set-06) | 移除服务商 | `POST /api/settings/providers/{providerId}/remove` | REST · JSON | 移除和替换分配一起提交。至少保留一个可用模型，已有任务配置保留原快照。 |
| [SET-07](settings.md#set-07) | 保存模型分配与参数 | `PUT /api/settings/allocation` | REST · JSON | 确认统一模型或按模块分配，应用于后续新任务和显式恢复继承的任务。 |
| [SET-08](settings.md#set-08) | 更新新任务默认预算 | `PUT /api/settings/defaults` | REST · JSON | 同时保存并行数、轮次与调用上限，已有任务保持原预算。 |
| [SET-09](settings.md#set-09) | 更新界面与通知偏好 | `PUT /api/settings/preferences` | REST · JSON | 保存启动页、动效、对话快捷键和提醒选项，不影响任务配置版本。 |
| [SET-10](settings.md#set-10) | 恢复初始设置 | `POST /api/settings/reset` | REST · JSON | 确认影响后重置服务商、分配、参数、预算及偏好，保留任务、对话和知识文档。 |
| [SET-11](settings.md#set-11) | 导出设置副本 | `GET /api/settings/export` | 文件下载 | 导出当前配置 JSON，模型凭据仅保留引用名。 |


## 通知

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [NTF-01](notifications.md#ntf-01) | 读取通知 | `GET /api/notifications` | REST · JSON | 按新到旧分页，独立返回未读总数。 |
| [NTF-02](notifications.md#ntf-02) | 标记已读 | `POST /api/notifications/read` | REST · JSON | 提交一个或一批编号，重复提交维持已读，待办计数保持独立。 |


## 实时事件与断线恢复

| 编号 | 操作 | 请求 | 接口类型 | 用途 |
| --- | --- | --- | --- | --- |
| [SSE-01](events.md#sse-01) | 订阅工作空间变更 | `GET /api/events` | SSE · text/event-stream | 连接后按游标顺序接续读取，支持断线补发。每帧 data 的结构见 EventEnvelope。 |

