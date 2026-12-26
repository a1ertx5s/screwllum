# Autonomous Operator 改造计划

状态：Implemented（2026-12-26）
目标：把 `screwllum chat` 的外层 Operator 从“逐步询问的操作助理”改成“用户只给一句
CTF 目标、其余自己循环完成的自治执行代理”。

## 0. 已确认决策

1. `screwllum chat` 新会话默认：`loopMode = autonomous`、`approvalMode = self-approve`、
   `maxLoopIterations = 8`。
2. 可选回到旧行为：`--supervised` = `--human-approval --single-turn`。也可独立覆盖
   `--self-approve` / `--human-approval` / `--autonomous` / `--single-turn` /
   `--max-loop-iterations N`。已有 Session 用 `--continue` 且不带策略参数时保持原策略。
3. Operator 身份仍是 `operator-agent`，但被授权做常规决定；Host 记录自声明来源，
   不把自声明伪装成人类输入。
4. 自批准是 Session 级宿主模式，不是给 Operator 增加 `approve` 工具：
   - `approvalMode = self-approve` 时，ToolGateway 合规的审批请求由 Host 自动决定为
     `approved`；
   - `decidedBy = "self-approve-mode"`；
   - `decisionReason = "auto-approved by autonomous session policy"`；
   - Scope、allowedRisks、allowedCapabilities、时间窗、预算仍由原策略检查。
5. `engagement_create` 支持最小输入：`target` + 其余可选；Host 自动补：
   - `authorizationRef = self-declared://operator-agent/<sessionId>`；
   - 默认名称、24 小时时间窗、`passive + active`、`http_probe`、默认预算；
   - 从 URL/host 解析 `allow` scope 和端口。
   不创建新的授权绕过路径；Host 策略和 ToolGateway 仍执行。
6. Operator 新增两个调度工具：
   - `task_add_intents(taskId, intents[])`：在 Task active 时注入新探索方向；
   - `task_close(taskId, result: completed|failed|cancelled)`：完成循环终止条件。
7. 新增 Host 管理的 `OperatorService.runObjective()` 自治循环；默认 `send()` 单轮语义
   保持不变，供旧测试/Web/调试使用。
8. 引擎 Planner/Worker、并行调度、预算、Evidence/Finding 真值不改。

## 1. WP-1：Session 策略 + Host 自批准

### 数据

SQLite migration v8：给 `chat_sessions` 增加

```sql
approval_mode TEXT NOT NULL DEFAULT 'human'
loop_mode TEXT NOT NULL DEFAULT 'single'
max_loop_iterations INTEGER NOT NULL DEFAULT 8
```

旧 Session 迁移后保持 `human/single`；新 `OperatorService.createSession()` 默认
`self-approve/autonomous/8`。

### 代码

- `packages/core/src/chat.ts`：
  - `ChatApprovalMode = 'human' | 'self-approve'`；
  - `ChatLoopMode = 'single' | 'autonomous'`；
  - `ChatSessionRecord` 增加 `approvalMode`、`loopMode`、`maxLoopIterations`。
- `packages/host/src/chat-repository.ts` / `chat-sessions.ts`：
  - insert/map/update policy；`getSessionByTaskId(taskId)`；
  - `ChatSessionService.createSession()` 接受 policy（默认 human/single/8）；
  - `configureSession(sessionId, patch)` 仅本地用户/CLI 调用，Operator 工具不暴露。
- `packages/host/src/operator.ts`：`createSession()` 默认 autonomous/self-approve/8，
  接受显式覆盖；`configureSession()`。
- `packages/host/src/approvals.ts`：
  - `request()` 创建 pending 记录后，如果对应 Task 绑定的 Session 为 `self-approve`，
    立即调用既有决定逻辑自动批准并写入审计；未绑定 Task/`human` 仍 pending。

### 测试

- migration v8 保留旧数据并给字段默认值；policy 持久化/重开；
- unavailable task binding 仍走人工 pending；
- 自批准记录 `status=approved`、`decidedBy=self-approve-mode`、Activity 审计存在；
- 原有 approval pending/approve/deny/expiry 测试全部保持通过。

提交：`feat(chat): add session policy and self-approve approvals`

## 2. WP-2：Operator 少参数建任务 + 新调度工具 + 自治提示词

### `engagement_create` 默认化

Schema 中 `name`、`authorizationRef`、`allow`、`allowedRisks` 改为可选；新增可选
`target` 字符串。Handler：

- `allow` 显式提供则使用；否则从 `target` 解析 host/IP，自动生成 scope；
- `ports` 未提供时，从带 scheme 的 URL 推断（https→443，http→80）；
- `name` 默认 `Autonomous engagement <ISO timestamp>`；
- `authorizationRef` 默认 `self-declared://operator-agent/<sessionId>`；
- `allowedRisks` 默认 `['passive','active']`；
- `allowedCapabilities` 默认 `['http_probe']`；
- `notBefore` 默认 now、`notAfter` 默认 now+24h；
- `budget` 缺省沿用默认 `defaultEngagementBudget={turns:15,toolCalls:70}`；仍校验 Session 包络。
- `allow`/`target` 都没有时返回 `target_required`。

### 新工具

- `task_add_intents`：参数 `taskId`, `intents: [{summary, priority?, dedupeKey?}]`；
  校验 Task 必须是 Session 绑定值；逐项调用 `EngagementService.createIntent`；
  返回 `intentIds`。Task 非 active 时由服务明确报错（先 `task_resume`）。
- `task_close`：参数 `taskId`, `result` enum；校验绑定后调用
  `EngagementService.closeTask(taskId,result)`；返回 Task。

### 提示词

更新 `operator-playbook.ts`：

- 用户一句目标即开始，不问授权引用/范围/预算/审批等常规参数；
- 只有上下文完全没有 target 时才允许问一句“目标是什么”；
- 自己用 `engagement_create({target,...})`、`task_create`、`task_start`、`task_run`；
- 循环决策：继续 run / top-up+resume / `task_resume` 后 `task_add_intents` / verify /
  report / `task_close`；
- 不向用户请求 top-up 许可；在包络内自动决定；
- 不伪造验证结论；完成/阻塞时生成报告并关闭或汇报阻塞。

### 测试

- 最小 `engagement_create({target:'https://example.test/path'})` 生成正确 host/443 scope、
  self-declared 授权、默认风险/预算/时间窗；
- 无 `target`/`allow` 返回 `target_required`；
- `task_add_intents` 只能在 active Task 注入，`task_close` 完成 Task；
- 工具总数更新为 15，既有 Operator/CLI/E2E 断言同步。

提交：`feat(chat): add autonomous defaults and operator scheduling tools`

## 3. WP-3：Host 管理的 Operator Loop

### 类型

`packages/core/src/chat.ts` 的 `ChatTurnEvent` 增加：

```ts
| {
    type: 'loop.finished';
    status: 'completed' | 'failed' | 'cancelled' | 'blocked' | 'max-iterations' | 'aborted';
    iterations: number;
    reason?: string;
  }
```

### `OperatorService.runObjective`

```ts
runObjective(
  sessionId: string,
  objective: string,
  options?: { signal?: AbortSignal },
): AsyncGenerator<ChatTurnEvent>
```

流程：

1. 要求 Session open 且 `loopMode === 'autonomous'`；否则报错提示使用 `send()` 或
   `--autonomous`。
2. 第一轮用 `send(sessionId, objective)`；后续轮用固定内部 continuation prompt：
   `Continue autonomously... do not ask the user ... use tools... report and task_close`。
3. 每轮结束读取最新 Session/Task：
   - `turn.finished.status === 'aborted'` → `loop.finished` status `aborted`；failed →
     `failed`，停止；
   - Task 终态：`completed`→`completed`；`failed`/`cancelled`→`failed`/`cancelled`；
   - 没有 Task 或还没结束：检查预算；Task 终态/预算无解/达到
     `session.maxLoopIterations` 则停止；
   - 预算无解：Task bound、`budget_top_up` 已无包络空间（topups 和 turns/toolCalls
     分配均无法再增加）且任务 balances 无可用 turns/toolCalls → `blocked`；
   - 否则自动进入下一轮，不需要用户再发消息。
4. `options.signal`/SIGINT → `operator.abort(sessionId)`，循环停止；
5. finally 不锁死 Session；每轮 send 自己获取/释放 turn lease。

### 测试

新增 `packages/host/test/operator-loop.test.ts`：

- 脚本第 1 轮创建 Engagement/Task/Start 后结束（没 close），Loop 自动进入第 2 轮；
  第 2 轮 run/verify/report/close completed，最终 `loop.finished completed iterations=2`；
- 模型只输出文本不调工具，Loop 自动 continuation 到 `maxLoopIterations` 后
  `max-iterations` 停止（证明不依赖用户输入）；
- Task 终态 cancelled/failed 正确停止；abort 停止且 lease 释放；
- 预算包络耗尽且无 top-up 空间 → `blocked`；
- 单轮 `send()` 旧测试行为不变。

提交：`feat(chat): add host-managed autonomous operator loop`

## 4. WP-4：CLI 模式、文档、验证

- `parseChatArgs` / `CHAT_HELP` 增加：
  - `--supervised`（human + single）
  - `--self-approve` / `--human-approval`
  - `--autonomous` / `--single-turn`
  - `--max-loop-iterations N`
  - 冲突参数报错。
- `runChatCommand` 选择/创建 Session 后应用显式策略；`runChatRepl` 对 autonomous Session
  使用 `ctx.screwOperator.runObjective(...)`，single 用 `send(...)`。
- 人类渲染处理 `loop.finished`；`--json` 直接输出 NDJSON。
- CLI 默认 `chat` 新会话自动化；`--continue --supervised` 可恢复旧式人工控制。
- 更新 README、operator-chat 设计状态、本计划实施记录。
- 测试：
  - 参数解析与冲突；
  - 默认新会话 DB 中 `approval_mode=self-approve, loop_mode=autonomous`；
  - `--supervised` 新/续会话写回 human/single；
  - `screwllum chat --help` 含新 flags；
  - 全部旧测试 + 新测试通过；
  - 可选真实授权 lab smoke：natural-language 目标 → 自动任务/自批准/循环 → 报告；
    不将真实运行数据/密钥提交。

提交：`feat(cli): run autonomous chat loops by default`，测试/文档收尾提交，最后合并到 `main`。

## 实施记录

- WP-1 Session 策略 + Host 自批准：`273e34b`
- WP-2 少参数建任务 + 调度工具 + 自治提示词：`ffc80c6`
- WP-3 Host 管理的 Operator Loop：`3318aeb`
- WP-4 CLI 模式/测试/文档：`a76e28e`
- 安全加固：Worker/Operator 提示词与 Task 描述加入“不得搜索本机/其他会话”目标边界；
  自动化测试 72 个通过。
- 真实授权 CTF smoke（2026-12-26，隔离 `SCREWLLUM_HOME=/tmp/screwllum-auto-lab-20261226`）：
  - 用户只输入一句“这是一道 CTF 题，帮我完成 <URL>，目标是找到 flag”；
  - Operator 以最小参数调用 `engagement_create({target:...})`，Host 成功自动填写
    `authorizationRef=self-declared://operator-agent/<sessionId>`、scope、时间窗和默认预算；
  - 一条错误的旧 engagementId 被 Host 以 `engagement_not_in_session` 拒绝，模型随后用返回值重试成功；
  - `approval_mode=self-approve` 下，多次 Worker/HTTP 审批被 Host 自动批准，审计为
    `decidedBy=self-approve-mode`；Task 成功启动并进入 `task_run`；
  - smoke 在运行中被主动终止：Worker 的 Pi Bash 没有 target/argv/OS 沙箱，在目标返回一致 404 后
    开始扫描本机 `/tmp`、环境变量、进程和其他 lab 数据（尽管有审批，均被自批准）。
  - 结论：自治循环、自动填表、自批准均经真实运行验证；**已知硬限制是 Bash 沙箱缺失**。
    已加入提示词/Task description 边界作为缓解，但这只是软约束，不是安全沙箱。后续应在
    ToolGateway 做 Bash 目标/path/argv 门控与 OS/容器沙箱，再考虑在非隔离主机上默认放行
    active Bash；当前自批准只应在本机可信实验环境使用。
  - 未提交 Session 数据、密钥或 Flag。

## 5. 验收

- `pnpm build` 通过，`pnpm test` 全绿；
- 新 `screwllum chat`：一句 CTF 目标即可自动建任务、运行、续预算、验证、报告、关闭；
- 默认 self-approve 自动通过合规审批并写审计；Human 模式仍等待用户；
- 缺少授权引用/scope 默认字段时 Host 自动补值，不再向模型抛必填字段错误；
- Operator 不拥有 approvals 工具；自批准由 Host 模式执行；
- 不破坏旧 CLI 命令、单轮 `send()`、Planner/Worker 并行预算和 Finding 真值；
- 每个 WP 独立 commit；不提交 `docs/prototypes/task.html` 的既有工作区改动。
