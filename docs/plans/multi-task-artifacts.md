# 多任务 Session + 本地附件/逆向任务改造

状态：Implemented（2026-12-26）
目标：Session 变成长期工作空间（可拥有多个 Task、Engagement 和附件），支持
Web/Reverse/Code Audit/Crypto/Forensics 等非 URL 任务，并让 Operator Loop 能连续处理
Session 中的多个题目。

## 0. 决策

1. **Session 1 — * Task/Engagement**：移除“一 Session 只绑定一个 Task/Engagement”的限制。
   - 新表 `chat_session_engagements(session_id, engagement_id)`；
   - 新表 `chat_session_tasks(session_id, task_id)`；
   - 旧 `chat_sessions.engagement_id/task_id` 保留为兼容的 primary/first 字段，不再作唯一门槛；
   - `chat_sessions.active_task_id` 表示当前活跃 Task；
   - 所有 Operator 工具按“task 属于当前 Session”校验，不再要求等于唯一绑定值。
2. **Task 增加 kind**：`kind TEXT NOT NULL DEFAULT 'general'`；Operator 工具支持
   `web | reverse | crypto | pwn | code_audit | forensics | misc | general`。
3. **Task 可无网络目标**：`engagement_create` 在没有 target/allow 时创建本地 workspace
   Engagement（allow 用合成规则 `host:local-artifact`，只用于本地任务，不用于网络探测）。
4. **附件/Artifact 管线**：
   - CLI：`screwllum chat --file <path>`（可重复）、REPL `/attach <path>`；
   - Host `screwArtifacts`：复制到 `$SCREWLLUM_HOME/artifacts/<sha256>`，SQLite 记录
     `artifacts(id, session_id, task_id, filename, size, sha256, created_at)`；
   - Operator 新工具 `artifact_list`；`task_create` 支持 `artifactIds`，校验属于当前 Session；
   - Worker 启动前 PiRuntimeService 把 task artifacts 复制进该 Worker 的临时 scratch 根目录
     （只读语义由 Worker 文件工具 cwd 容器保证，至少文件名可见）；Task description 自动写明
     附件文件名在 Worker scratch 中；
   - Operator 的 system prompt 动态列出 Session 附件。
5. **每 Task 独立预算**：
   - 新表 `chat_task_budgets(task_id PRIMARY KEY, allocated_turns, allocated_tool_calls, topups)`；
   - Session 的 `budgetEnvelope` 是**每个 Task** 的包络（maxTotalTurns/maxTotalToolCalls/maxTopups）；
   - `engagement_create` 只校验初始预算不超过每 Task 包络；`task_create` 初始化该 Task 的
     budget state；`budget_top_up`/loop blocked 按 task state 判断；
   - 兼容：`chat_sessions.budget_state_json` 继续镜像最近 Task 的状态供旧 UI/tests 读取。
6. **多任务 Operator Loop**：
   - 新工具 `task_list`（session 内全部 Task 摘要）；`task_show/start/run/close` 等操作会更新
     `active_task_id`；
   - `runObjective` 在 active Task terminal 后：
     - 如果 Session 还有非终态 Task，切换 active 到下一个并继续，不结束整个 loop；
     - 只有没有未完成 Task 时才按当前 terminal 状态结束；
     - 预算耗尽的 active Task 若无未尝试 Task 则 blocked；若还有其他 Task，可跳过并继续；
   - continuation prompt 要求查看 `task_list` 并继续未完成题目，不在两道题之间问用户；
   - `maxLoopIterations` 仍限制 Operator turns（1..100，可 CLI 覆盖）。
7. **CLI/repl**：
   - `--file <path>` 可重复，Session 创建/恢复后立即导入该 Session；
   - `/attach <path>` 导入附件；`/tasks` 展示 Session 任务列表；
   - 新的 local-artifact / 逆向题直接一句：“这是一道逆向题，文件已附加/地址在 ...，帮我完成”。
8. **不做**：具体比赛平台登录/抓题 API、自动提交 flag、把任意宿主目录暴露给 Worker、OS 级
   Bash 沙箱。此次提供通用 Task/Artifact/Task-list 基础，平台接入是后续 adapter。

## WP-1：migration v9 + 多 Task 关联 + 每 Task 预算

- store.ts migration v9：
  - `ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'general'`；
  - 新表 `chat_session_engagements`, `chat_session_tasks`, `chat_task_budgets`, `artifacts`；
  - `chat_sessions ADD COLUMN active_task_id TEXT`；
  - 从旧 `chat_sessions.engagement_id/task_id` 回填关联表，并设置 active_task_id = 旧 task_id；
- core `TaskRecord`/domain `CreateTaskInput` 等加 kind；TaskRepository insert/select/map 更新；
- ChatSessionService：
  - `listSessionEngagements`, `listSessionTasks`, `sessionHasTask/Engagement`,
    `setActiveTask`, `bindEngagement/bindTask` 支持多次（旧列只填第一次），`task_id` 不再阻止多任务；
  - 每 Task budget methods：`initTaskBudget`, `getTaskBudgetState`, `recordTaskBudgetAllocation`;
- OperatorService/Operator tools 改造 membership 校验、task_list、task_create kind/multiple、
  engagement_create 可多 Engagement/local workspace、预算每 Task；
- 旧“重复绑定失败/一个 session 一个任务”测试按新语义更新，新增多任务/跨 session/每 Task
  预算隔离测试。

提交：`feat(chat): support multiple tasks per session`

## WP-2：Artifact 存储 + Worker staging + 附件 CLI

- 新 `packages/host/src/artifacts.ts`：`ArtifactPlugin` / `screwArtifacts`；
  `attach(sessionId,path)`, `listSessionArtifacts`, `getArtifact`, `attachToTask`,
  `listTaskArtifacts`, `getTaskInputFiles(taskId)`；
- core `AgentRunRequest.inputFiles?: {name,path}[]`；PiRuntimeService spawn 前把文件复制到
  scratch root；
- Engine 构造 Planner/Worker request 时，如果存在 `screwArtifacts`（optional），把 task 附件
  作为 inputFiles 传给 Worker（Planner 不需要实际文件，但 Task description 含文件名）；
- `OperatorPlugin` 注入/使用 `screwArtifacts`（无 ArtifactPlugin 的旧测试 setup 要同步补挂）；
  `OperatorService.send` 在 systemPrompt 追加 Session 附件摘要；
- `operator` 新增 `artifact_list` 工具（总数 16）；`task_create` 增加 `artifactIds`；写 description；
- CLI composition 挂载 ArtifactPlugin；`chat --file` 和 `/attach`、`/tasks`；
- 测试：attach 文件/相同内容去重/跨 session、task_create 绑附件、Worker scratch 里文件存在可读
  （真实 Pi 或 FakeRuntime request 断言）、CLI --file/DB。

提交：`feat(chat): add local artifact staging for reverse tasks`

## WP-3：多任务 Operator Loop + CLI/文档/测试

- 更新 `runObjective` 多任务选择/terminal 续跑/预算 blocked 跳过/continuation prompt；
- Operator playbook 更新多题/逆向/代码审计/无 URL/附件说明；
- CLI 默认 flags 不变；`--file` 可重复；`/attach`, `/tasks`；
- README、docs/architecture.md、本计划实施记录；
- 全量 `pnpm build && pnpm test`；必要时真实授权 lab smoke（不提交运行数据/Flag/密钥）；
- 合并到 main，保留用户既有未提交文件不动。

提交：`feat(chat): continue autonomous loop across session tasks`

## 验收

- 一个 Session 可创建多个 Engagement/Task，互不覆盖；跨 Session 仍拒绝访问；
- Task kind 持久化并出现在 `task_list`/`task_show`/report；
- 无 target 可创建本地 artifact Engagement/Task；
- `--file`/`/attach` 文件被 Host 哈希保存，Worker scratch 中可见并可用 `read`/Bash 分析；
- 每 Task 有独立 45/240/2 等包络，一个 Task 用尽预算不影响下一个 Task；
- 多任务 Loop 在单 Task 完成后自动处理下一个未完成 Task，全部终态才结束；
- 现有 72 测试与新增测试全绿；每个 WP 独立 commit。

## 实施记录

- migration v9 + 多 Engagement/Task 归属 + 每 Task 预算、Task kind、Task list、
  Operator 多 Task Loop：本次核心实现提交。
- ArtifactService、CLI `--file` / `/attach` / `/tasks`、`artifact_list`、`task_create.artifactIds`、
  Engine → PiRuntimeService 的 scratch staging：同上。
- 自动化测试：78 个通过（新增多 Task 绑定/每 Task 预算、Artifact、真实 Pi inputFiles staging、
  CLI 附件、跨 Task Operator Loop 测试）。
- 后续修复：新增 `task_create.localPaths`，用户可直接在对话里给本地文件路径；Operator 不读取
  文件，Host 复制为 Session Artifact 并交给 Worker staging。`--file`/`/attach` 保留为可选入口。
- 尚未实现：具体比赛平台登录/抓题/交 flag API、后台队列 worker、Bash OS/argv 沙箱。
  当前“批量做题”方式为同一 Session 中已有多个 Task 时，Operator Loop 自动跨 Task 继续；
  题目/附件仍需通过对话、`--file` 或 `/attach` 导入。
