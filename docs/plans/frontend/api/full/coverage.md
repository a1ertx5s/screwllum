# 从页面操作查接口

> **第五阶段模拟版归档 · 0.2.0-draft.2**　保留 87 个接口的历史设计。后端首版请使用 [Web API v0.3.0-mvp.1](../README.md)。

[接口总表](README.md) · [通用约定](conventions.md) · [字段字典](schemas.md) · [页面覆盖](coverage.md) · [OpenAPI](openapi.yaml)

下表保留原型入口作为导航。独立前端第五阶段的调用文件、请求字段、预留状态见[逐项请求参数](parameters.md)。接口优先级和分批验收见[后端开发指导](backend-guide.md)。

## [工作台](../../../../prototypes/task.html#dash)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 统计卡、最近任务、最近会话与分布图 | [DSH-01](dashboard.md#dsh-01) · [TSK-05](tasks.md#tsk-05) · [SES-03](sessions.md#ses-03) · [FND-01](findings.md#fnd-01) | 先显示概览，点击等级带筛选进入发现列表 |
| 近 7 / 14 天、查看全部待办 | [DSH-02](dashboard.md#dsh-02) · [DSH-03](dashboard.md#dsh-03) · [APR-02](approvals.md#apr-02) · [FND-02](findings.md#fnd-02) · [ENG-03](authorizations.md#eng-03) | 趋势含零值日，审批、候选发现、到期授权分别跳转 |
| 顶部搜索、提醒与标记已读 | [DSH-04](dashboard.md#dsh-04) · [NTF-01](notifications.md#ntf-01) · [NTF-02](notifications.md#ntf-02) | 通知已读后待审数保持不变 |
| 断线提示、切页与恢复 | [SSE-01](events.md#sse-01) · [DSH-01](dashboard.md#dsh-01) | 历史游标失效时重新建立快照基准 |


## [AI 会话](../../../../prototypes/task.html#sessions)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 搜索、空会话、重命名、置顶、归档与恢复 | [SES-01](sessions.md#ses-01) · [SES-02](sessions.md#ses-02) · [SES-03](sessions.md#ses-03) · [SES-04](sessions.md#ses-04) | 归档保留任务与附件，恢复原关联 |
| 全部历史、仅会话、指定任务、回复与引用 | [SES-05](sessions.md#ses-05) · [SES-06](sessions.md#ses-06) · [KB-09](knowledge.md#kb-09) | 发送目标必须显式传值，原消息与目标一致 |
| 增量、刷新、停止、重试或重新生成 | [SSE-01](events.md#sse-01) · [SES-07](sessions.md#ses-07) · [SES-08](sessions.md#ses-08) · [SES-09](sessions.md#ses-09) | 重试沿用用户问题并产生新一轮回复 |
| 附件列表、上传、预览、管理引用 | [SES-10](sessions.md#ses-10) · [SES-11](sessions.md#ses-11) · [SES-12](sessions.md#ses-12) · [SES-13](sessions.md#ses-13) | 只列同会话任务，清空引用后可再次预览 |
| 由用户消息发起新建 | [SES-03](sessions.md#ses-03) · [SES-10](sessions.md#ses-10) · [TSK-02](tasks.md#tsk-02) · [TSK-03](tasks.md#tsk-03) · [TSK-04](tasks.md#tsk-04) | 切换会话清空原消息和附件选择 |


## [任务中心](../../../../prototypes/task.html#tasks)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 任务搜索、分页、按会话和状态筛选 | [TSK-01](tasks.md#tsk-01) · [SES-01](sessions.md#ses-01) | 分页结果与全局计数独立 |
| 创建选项、确认、超时核对、刷新详情 | [TSK-02](tasks.md#tsk-02) · [TSK-03](tasks.md#tsk-03) · [TSK-04](tasks.md#tsk-04) · [TSK-05](tasks.md#tsk-05) | 创建草稿不触发运行，同一请求避免重复创建 |
| 开始、暂停、继续、提前结束 | [TSK-06](tasks.md#tsk-06) · [TSK-07](tasks.md#tsk-07) · [TSK-08](tasks.md#tsk-08) · [TSK-09](tasks.md#tsk-09) | 按动作返回的状态刷新，收尾后保留实际进度 |
| 任务模型、预算与恢复继承 | [TSK-02](tasks.md#tsk-02) · [TSK-10](tasks.md#tsk-10) | 新建表单改动可先在本地预览，已保存任务按版本修改 |
| 任务内对话与返回会话 | [SES-03](sessions.md#ses-03) · [SES-05](sessions.md#ses-05) · [SES-06](sessions.md#ses-06) · [SES-07](sessions.md#ses-07) · [SES-08](sessions.md#ses-08) · [SES-09](sessions.md#ses-09) | 收件目标与 Pi 关注任务互不覆盖 |
| 拓扑、预算、节点详情和只读执行过程 | [EXE-01](execution.md#exe-01) · [EXE-02](execution.md#exe-02) · [SSE-01](events.md#sse-01) | 切换 Pi、Planner、Worker 或轮次按 eventId 去重 |
| 居中窗口中的意图、事实和活动记录 | [EXE-03](execution.md#exe-03) · [EXE-04](execution.md#exe-04) · [EXE-05](execution.md#exe-05) · [EXE-06](execution.md#exe-06) · [EXE-07](execution.md#exe-07) · [EXE-08](execution.md#exe-08) | 现用 03、05、07。独立详情 04、06 和追加备注 08 预留 |
| 居中窗口中的证据、发现及审批 | [EVD-01](evidence.md#evd-01) · [EVD-02](evidence.md#evd-02) · [EVD-03](evidence.md#evd-03) · [FND-01](findings.md#fnd-01) · [FND-02](findings.md#fnd-02) · [APR-02](approvals.md#apr-02) | 用同一任务编号过滤，复用独立页面详情 |


## [授权管理](../../../../prototypes/task.html#access)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 时间线、筛选、登记与查看 | [ENG-01](authorizations.md#eng-01) · [ENG-02](authorizations.md#eng-02) · [ENG-03](authorizations.md#eng-03) | 过期与已停用授权在创建选项中带原因 |
| 修改、停用、恢复、历史对照、基于授权新建 | [ENG-04](authorizations.md#eng-04) · [ENG-05](authorizations.md#eng-05) · [ENG-06](authorizations.md#eng-06) · [TSK-02](tasks.md#tsk-02) · [TSK-03](tasks.md#tsk-03) | 旧任务保留登记时版本 |


## [审批中心](../../../../prototypes/task.html#reviews)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 待办、历史、定位与倒计时 | [APR-01](approvals.md#apr-01) · [APR-02](approvals.md#apr-02) | 工作台和对话入口共享编号，展示服务端时间差 |
| 批准、拒绝、撤回冲突与导出 | [APR-03](approvals.md#apr-03) · [APR-04](approvals.md#apr-04) · [SSE-01](events.md#sse-01) | 只提交一次，冲突采用实际生效记录，导出排除草稿 |


## [证据库](../../../../prototypes/task.html#library)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 列表、关联发现、文件信息与脱敏预览 | [EVD-01](evidence.md#evd-01) · [EVD-02](evidence.md#evd-02) · [EVD-03](evidence.md#evd-03) · [FND-02](findings.md#fnd-02) | 格式不支持与来源失效分别提示 |
| 下载、收藏、清单导出 | [EVD-04](evidence.md#evd-04) · [EVD-05](evidence.md#evd-05) · [EVD-06](evidence.md#evd-06) | 按筛选导出元数据，单份文件另取 |


## [安全发现](../../../../prototypes/task.html#issues)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 筛选、详情、证据回查和历史 | [FND-01](findings.md#fnd-01) · [FND-02](findings.md#fnd-02) · [EVD-02](evidence.md#evd-02) · [EVD-03](evidence.md#evd-03) | 候选与已复核结果分开显示 |
| 验证、驳回、导出、整理成知识 | [FND-03](findings.md#fnd-03) · [FND-04](findings.md#fnd-04) · [KB-05](knowledge.md#kb-05) · [RPT-01](reports.md#rpt-01) | 通知关联报告需要更新，保存知识时保留来源 |


## [知识库](../../../../prototypes/task.html#wiki)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 分类、标签与全文查找 | [KB-01](knowledge.md#kb-01) · [KB-02](knowledge.md#kb-02) · [KB-03](knowledge.md#kb-03) | 支持按来源与任务回查 |
| 导入预览、新建、阅读、编辑 | [KB-04](knowledge.md#kb-04) · [KB-05](knowledge.md#kb-05) · [KB-06](knowledge.md#kb-06) · [KB-07](knowledge.md#kb-07) | 导入预览可取消，保存后产生修订号 |
| 历史、回看固定版本、恢复历史 | [KB-08](knowledge.md#kb-08) · [KB-09](knowledge.md#kb-09) · [KB-10](knowledge.md#kb-10) | 恢复操作追加新版本 |
| 归档、恢复、收藏与导出 | [KB-11](knowledge.md#kb-11) · [KB-12](knowledge.md#kb-12) · [KB-13](knowledge.md#kb-13) | 归档不改旧引用 |
| 选任务引用、回看历史消息 | [TSK-01](tasks.md#tsk-01) · [SES-06](sessions.md#ses-06) · [KB-09](knowledge.md#kb-09) | 选中后先进入草稿，发出后固定引用版本 |


## [报告中心](../../../../prototypes/task.html#reports)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 选任务、生成或更新、失败重试 | [RPT-01](reports.md#rpt-01) · [RPT-02](reports.md#rpt-02) · [RPT-03](reports.md#rpt-03) · [SSE-01](events.md#sse-01) | 失败后仍可预览上次成功版本 |
| 预览、回查发现、导出 Markdown 和 JSON | [RPT-04](reports.md#rpt-04) · [RPT-05](reports.md#rpt-05) · [FND-02](findings.md#fnd-02) | 下载与预览版本相同，更新后需显式切换 |


## [系统设置](../../../../prototypes/task.html#settings)

| 触发动作 | 接口 | 核对结果 |
| --- | --- | --- |
| 加载设置、配置格式检查和影响预览 | [SET-01](settings.md#set-01) · [SET-02](settings.md#set-02) · [SET-03](settings.md#set-03) | 预览不会改变已保存设置 |
| 添加、编辑、停用、移除服务商和模型 | [SET-04](settings.md#set-04) · [SET-05](settings.md#set-05) · [SET-06](settings.md#set-06) | 替代项同时保存，已有任务快照原样保留 |
| 统一与分模块参数、任务预算 | [SET-07](settings.md#set-07) · [SET-08](settings.md#set-08) | 新建任务重新读取 defaultsVersion |
| 通知、界面、快捷键、重置与导出 | [SET-09](settings.md#set-09) · [SET-10](settings.md#set-10) · [SET-11](settings.md#set-11) | 重置保留任务、对话与知识内容 |


## 前端本地处理

| 操作 | 数据边界 |
| --- | --- |
| 弹窗居中、放大、收起、布局切换、搜索菜单和回退 | 本地界面状态。路由保留可分享的资源编号和筛选项。 |
| 草稿、待发送引用、快捷提示、审批意见和新建表单 | 按会话与目标任务或审批编号隔离。确认时才写入业务数据。 |
| 切换查看任务、输入 @、切换收件目标 | 只改变本地导航与草稿范围。activeTaskId 由服务端更新。 |
| 演示运行、下一步、模拟中断、模拟过期、切换示例场景 | 保留在 HTML 演示或前端模拟环境，无线上命令。 |
| 停止文本动画、复制、图表悬浮提示、清理本地缓存 | 本地交互。明确点击停止回复才调用 SES-08。 |
| 列表首屏、加载中、空结果、网络失败和重试 | 根据各请求与连接状态展示，避免为每个画面单独建立接口。 |
