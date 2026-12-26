# Screwllum

Screwllum 是一个本地优先的授权安全测试 Agent，提供对话式 CLI、确定性 CLI 和最小 TUI。
当前实现架构见 [docs/architecture.md](docs/architecture.md)，历史设计草案见
[docs/design.md](docs/design.md)。

当前版本 `0.0.0-m3`：已经有 Planner/Worker 循环、ToolGateway、审批、Evidence/Facts、
内置只读 `http_probe` 执行器、通过 ToolGateway hook 接入的 Pi 原生工具、Finding 验证流、
Markdown/JSON 报告、默认 3 路并行 Worker、真实 Pi SDK 驱动的 Engine 端到端测试，以及
`screwllum chat` 会话级 Operator Agent。

**核心设计不依赖 Docker/容器。** 应用原生运行在 Node 上；以后可以在交付阶段额外提供
Dockerfile + Docker Compose 作为部署方式，但那不是设计或运行时的必要部分。

## 环境与验证

- Node.js `>=22.19`
- pnpm 10.x

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

当前 `pnpm test` 共 **78 个测试**，不需要 Docker。测试覆盖：

- 领域状态机、策略、预算、SQLite 迁移与重开；
- M1 CLI 管理流程；
- M2a 控制闭环（fake runtime + fake executor）、审批/预算/证据/Facts；
- 内置 `http_probe` 执行器：本地 HTTP 服务、302 不跟随、响应体截断、`set-cookie` 剥离；
- 真实 Pi SDK 子进程 + mock OpenAI 模型的 Planner→Worker→ToolGateway→Evidence 闭环。
- P0 控制面回归：Evidence 约束、Planner 预算约束、Worker 不能把无证据声明标成 operator 事实；
- wrap-up 回归：Worker 在 toolCalls 耗尽后写回 Evidence-backed Fact、禁止再探测、
  Planner wrap-up checkpoint、host fallback、预算 top-up 后同 Task 继续。
- Pi 原生工具 gateway：Bash 自动批准/人工审批、文件工具限制在 Worker cwd、未知内建工具
  fail closed、真实 Pi Bash 工具调用 → Evidence → Fact 闭环。
- M3 Finding/Report：证据绑定、候选 → verified/rejected、目标达成、Markdown/JSON 报告、
  Worker `report_finding` 候选工具和 CLI 全流程。
- 并行 Worker：默认 3 路并发、槽位上限与补位、turn 预留、toolCalls 耗尽 drain/单次
  wrap-up、取消清理、Pi runtime 双 session 并发 smoke。
- Chat Operator：自动 Session、SQLite v7/v8/v9 持久化、每 Session 多 Engagement/Task、
  17 个受控工具、Task kind、本地 Artifact/Worker scratch staging、每 Task 预算、
  会话预算包络、turn lease/取消、真实 Pi 持久化多轮对话与并发会话、`screwllum chat`
  CLI 参数/自动建会话/`--continue`、真实 Pi Operator → 宿主工具 → Task 的 E2E，
  自治 Operator Loop、自批准模式与 policy 配置。

已完成开发计划：[Wrap-up 与预算续跑](docs/plans/wrap-up-and-budget-continuation.md)。
已完成开发计划：[Pi 原生工具接入 ToolGateway](docs/plans/pi-native-tools-gateway.md)。
已完成开发计划：[并行 Worker 调度](docs/plans/parallel-workers.md)。
已完成开发计划：[自治 Operator 循环与自批准](docs/plans/autonomous-operator.md)。
已完成开发计划：[多任务 Session 与本地附件/逆向任务](docs/plans/multi-task-artifacts.md)。

Agent 可复用的 CLI 实验流程见 [screwllum-lab-run skill](.agents/skills/screwllum-lab-run/SKILL.md)。
Chat Operator 的架构设计见 [docs/plans/operator-chat.md](docs/plans/operator-chat.md)。
Chat Operator 的可执行开发计划与实施记录见
[docs/plans/operator-chat-implementation.md](docs/plans/operator-chat-implementation.md)。

## 快速使用

```bash
node apps/cli/dist/src/index.js --help
node apps/cli/dist/src/index.js doctor --json
node apps/cli/dist/src/index.js tui
```

### 1. 最小的管理/策略演示（不需要模型，不访问网络）

```bash
export SCREWLLUM_HOME=/tmp/screwllum-demo
screw() { node apps/cli/dist/src/index.js "$@"; }

screw engagement create --file examples/engagement.yaml --json
# 记下返回的 engagement id

screw task create --engagement <engagement-id> --file examples/task.yaml --json
# 记下返回的 task id

screw task start <task-id> --json
screw task show <task-id> --json
screw budget show <task-id> --json

screw policy check \
  --engagement <engagement-id> --capability http_probe --risk passive \
  --target app.example.test --port 443 --json

screw task close <task-id> --result completed --json
```

### 2. 在自有授权靶场中运行 Agent

模型配置放在 `$SCREWLLUM_HOME/pi/models.json`。例如：

```json
{
  "providers": {
    "local-gateway": {
      "baseUrl": "http://127.0.0.1:3425/v1",
      "api": "openai-completions",
      "apiKey": "local-lab-gateway",
      "models": [{
        "id": "auto/deepseek-v4.1-flash",
        "name": "DeepSeek V4.1 Flash",
        "reasoning": false,
        "input": ["text"],
        "contextWindow": 1048576,
        "maxTokens": 8192
      }]
    }
  }
}
```

当前 Worker 只继承最小环境变量，**不会继承宿主 shell 里的 API-key 环境变量**；请使用专用
实验凭据直接写入 `models.json`（并限制文件权限），不要放生产凭据。

授权文件需要声明实际靶场 host/IP、端口、能力、风险与预算。一个最小样例如下，**只有在你被
授权测试该 host 时才可使用**：

```yaml
name: CTF lab
authorizationRef: CTF-USER-PROVIDED
allow:
  - kind: host
    value: target.example.com
ports: [443]
allowedRisks: [passive]
autoApproveRisks: [passive]
allowedCapabilities: [http_probe]
notBefore: "2026-12-25T00:00:00Z"
notAfter: "2026-12-26T23:59:59Z"
budget:
  tokens: 60000
  turns: 6
  toolCalls: 4
  wallClockMs: 300000
```

该示例只允许 `passive`：`read`/`grep`/`find`/`ls` 与 `http_probe` 可用。要使用 Bash/`write`/`edit`
等原生工具，需要把 `active` 加入 `allowedRisks`；若不同时加入 `autoApproveRisks`，每次 Bash
调用会在 ToolGateway 中挂起等待 `approvals approve`。Pi 原生工具不检查 `allowedCapabilities`
（该字段仍用于 `http_probe` 等 capability）；文件工具只允许在本次 Worker 的临时工作目录内。
第一版 Bash 不解析命令里的 URL，也不按 `allow` 域名自动过滤，因此不要在有真实范围约束的
任务里随意启用 `active` 自动批准。

开始运行（CLI 默认挂载内置 `http_probe` 执行器；Worker 同时拥有经过 gateway hook 的 Pi
原生工具，不再需要任何 Docker 或 executor 开关）：

```bash
export SCREWLLUM_HOME=/tmp/screwllum-lab
export SCREWLLUM_MODEL=local-gateway/auto/deepseek-v4.1-flash

screw engagement create --file ./engagement.yaml --json
screw task create --engagement <eng-id> --file ./task.yaml --json
screw task start <task-id> --json
screw task run <task-id> --max-steps 6
```

`task run` 依次执行 Planner、Worker、ToolGateway、`http_probe`/Pi 原生工具、Evidence、Fact。没有新方向时
任务暂停（`planner-no-new-intents`）；turns/toolCalls 预算耗尽时，Worker 停止新的探测，
在自身运行里写回已观察 Facts，随后 Planner 用预留的最后一个 turn 写 checkpoint，任务以
`wrapup-complete` 暂停。`--max-steps` 用满时任务仍是 `active`。
用 `screw task show <task-id> --json` 查看 Intents、Facts、evidenceRefs、wrapup 状态和
lastCheckpoint。

`task run` 默认最多同时运行 **3 个 Worker**；`--workers <n>` 可在 `1..8` 内调整并发上限，
例如 `screw task run <task-id> --workers 4 --max-steps 12`。Planner 仍是唯一产生 Intent 的
角色；Worker 完成后，Planner 会看到这一批 Worker 提交的全部 Facts/Findings。

追加预算并继续同一 Task（只允许在 paused 状态执行）：

```bash
screw budget top-up <task-id> --turns 4 --tool-calls 6 --json
screw task resume <task-id> --json
screw task run <task-id> --max-steps 6
```

审批：

```bash
screw approvals list --task <task-id> --json
screw approvals approve <approval-id> --note "lab ok" --json
screw approvals deny <approval-id> --note "not allowed" --json
```

Finding 与报告：

```bash
screw finding list --task <task-id> [--status candidate|verified|rejected] --json
screw finding show <finding-id> --json
screw finding create --task <task-id> --title "..." --summary "..." \
  --severity high --evidence <ev1>,<ev2> --facts <fact1> --goal <goal-id> --json
screw finding verify <finding-id> --note "复现成功" --evidence <ev3> --by operator --json
screw finding reject <finding-id> --note "无法复现" --by operator --json
screw report <task-id> --format markdown --output report.md
screw report <task-id> --format json --verified-only --output report.json
```

Worker 在拥有证据时可以调用宿主的 `report_finding` 工具提出候选；候选不会自动变成
verified。当前 verification 由操作员通过 `finding verify/reject` 显式给出，记录 verifier、
note、引用的 Evidence 和时间；verified 且绑定 goal 的 Finding 会把 goal 置为 `achieved`。
报告会列出 achieved/open goals、verified/candidate/rejected sections、Evidence SHA-256 和
verification 记录。

### 3. 对话式 Operator Agent（`screwllum chat`）

模型配置仍放在 `$SCREWLLUM_HOME/pi/models.json`（例如上面 `### 2` 的配置）。设置
`SCREWLLUM_HOME` 和 `SCREWLLUM_MODEL` 后：

```bash
screwllum chat
screwllum chat --continue
screwllum chat --json
screwllum chat --file /path/to/challenge.bin   # 可重复；也可在 REPL 里 /attach
```

- 无参数调用会自动创建 Session；用户只用自然语言提供目标、授权和范围，不需要输入
  Engagement/Task/Finding ID；
- 新 Session 默认进入 **autonomous Operator Loop + self-approve** 模式：用户只需给目标，
  Operator 自己填写自声明授权、从 URL/host 推导 scope、选择默认风险/预算、建 Task、运行、
  续预算、注入新 Intent、验证 Finding、生成报告并关闭 Task；Host 在每轮后自动决定继续下一轮，
  不要求用户重复发消息；
- 外层 Operator Pi 是独立的 Pi chat session，只能调用 17 个受控 Screwllum 工具
  （创建 Engagement/Task、Task 列表、注入 Intent、运行、续预算、关闭 Task、Finding 验证、
  Artifact 列表、报告等），
  没有 Bash/文件/HTTP 或审批决策工具；真正的目标探测仍由内层 Planner/Worker 经
  Engine/ToolGateway 执行；
- `engagement_create` 对 Web/Pwn 任务可用 `target`（URL/host）；逆向/代码审计等本地任务可
  不提供 target，Host 创建 `local-artifact` 本地 workspace。`authorizationRef` 等缺省值由 Host
  记录为 `self-declared://operator-agent/<sessionId>`，不是伪造人类授权；
- 一个 Session 可以拥有多个 Engagement 和多个 Task，并保持同事的对话上下文；每个 Task 有
  `kind`（general/web/reverse/crypto/pwn/code_audit/forensics/misc）及独立的事实/证据/预算；
  `--continue` 恢复最近 open Session，
  `--resume <session-id>` 仅用于调试；
- 默认**每 Task** 的包络为 `maxTotalTurns=45`、`maxTotalToolCalls=240`、`maxTopups=2`；
  可用 `--max-total-turns`、`--max-total-tool-calls`、`--max-topups` 覆盖；
- 本地文件：`--file <path>` 或 REPL `/attach <path>` 会把文件复制到
  `$SCREWLLUM_HOME/artifacts/<sha256>` 并记录在 `artifacts` 表；`/tasks` 查看 Session 内任务。
  Operator 通过 `artifact_list` 获取 artifactId，`task_create` 的 `artifactIds` 把文件挂到 Task，
  Worker 启动时这些文件被复制进其临时 scratch 目录供 `read`/Bash 分析；
  也可以**直接在对话里告诉 Operator 本地路径**，无需先运行 `/attach`：Operator 会把路径字符串作为
  `task_create.localPaths` 传给 Host，由 Host 复制/哈希/入附件库并挂到 Task；Operator 自己不读取文件，
  Worker 在 scratch 中获取文件；
- 新 Session 默认 `approvalMode=self-approve`、`loopMode=autonomous`、
  `maxLoopIterations=8`。Host 自动批准已通过 scope/风险/能力/时间窗/预算检查的审批请求，
  审计记录 `decidedBy=self-approve-mode`；Operator 没有 approvals 工具；
  可用 `--self-approve`/`--human-approval`、`--autonomous`/`--single-turn`、
  `--max-loop-iterations N` 覆盖；`--supervised` 是旧式 human + single 的简写；
  已有 Session 用 `--continue` 且不带策略参数时保持原策略；
- 第一版只有 `turns`/`toolCalls` 计入强制包络；`tokens`/`wallClockMs` 尚未真实计量；
- Operator 验证 Finding 时记录 `verifiedBy: "operator-agent"`，不是独立 AI verifier；
- 输入 `/exit` 退出，Ctrl+C 取消当前 turn，`--json` 输出 NDJSON 事件；`/help`、`/attach`、
  `/tasks` 是本地 REPL 命令；
- `--supervised`/`--human-approval` 模式下审批仍由用户通过
  `screwllum approvals approve|deny` 完成；审批挂起时 chat 会提示 pending approval ID；
- **已知限制**：Pi Bash 仍然没有 target/argv/egress/OS 沙箱；默认 autonomous + self-approve
  会放行 Engagement 允许风险内的 Bash，真实 smoke 中曾出现 Worker 搜索本机 `/tmp` 和其他
  lab 数据的行为（已加入 Worker/Task 提示词边界，但只是软约束）。因此当前只应在可信、
  隔离的授权 lab 中使用默认自批准；需要严格人工控制时使用 `--supervised`，安全沙箱是
  后续独立改造。
- 架构说明见 [docs/plans/operator-chat.md](docs/plans/operator-chat.md) 和
  [docs/plans/autonomous-operator.md](docs/plans/autonomous-operator.md)、
  [docs/plans/multi-task-artifacts.md](docs/plans/multi-task-artifacts.md)，实现文件主要是
  `packages/host/src/operator.ts`、`packages/host/src/operator-tools.ts`、
  `packages/plugin-pi/src/chat.ts`、`apps/cli/src/chat.ts`。

## 内置 `http_probe` 执行器

`packages/host/src/http-probe.ts` 实现 `screwExecutor`，`createCliHost` 默认挂载它：

- 每次执行启动一个独立的 Node 探测子进程，入口是固定的 `http-probe-child.js`；
- 子进程只继承最小环境变量，不传数据库路径、模型 key 或其他宿主凭据；
- 不经过 shell，不接受任意命令；能力固定为对单个 URL 的一次只读 GET；
- Node 版本支持时启用 permission model（`--permission --allow-net`，文件读取仅限项目包目录）；
- 不跟随重定向（3xx 原样作为结果返回），不自动发送 Cookie/Authorization；
- 响应体上限 64 KiB、总时长上限 12 秒，剥离 `set-cookie`；
- 证据由 ToolGateway 存入 `<dataDir>/evidence/<sha256>`。

这是一个**能力收窄的进程级执行器**，不是 OS 级沙箱。目前它只能发 GET，不能设置自定义请求头、
Cookie 或请求体，也不能做 POST。更强的隔离能力如果以后要加，应作为独立可选执行器插件评估，
不把 Docker 当作本项目的设计前提。

## Pi 原生工具与 ToolGateway（已实现）

- Worker 获得 Pi 1.11.0 的原生工具：`read`、`bash`、`edit`、`write`、`grep`、`find`、`ls`
  （Windows 上另有平台支持的 `powershell`）。Planner 和 wrap-up Planner 继续禁用原生工具。
- 首方 gateway extension 通过 Pi 的 `tool_call`/`tool_result` hook 工作：
  - `tool_call` 先发 RPC 到宿主 ToolGateway，由它检查风险、必要时等待审批并预留 `toolCalls`；
  - block 时命令不执行，宿主不可达/超时/断线 fail closed；
  - `tool_result` 把工具输出存为 Evidence，并把 `evidenceId` 附加给模型，供 `record_fact` 引用。
- 文件工具限制在本次 Worker 的 scratch cwd；`bash`/`write`/`edit` 为 `active`，默认需要
  操作员批准（除非 engagement 把 `active` 列入 `autoApproveRisks`）。未知 builtin 默认拒绝，
  直到为其添加 adapter。
- 一次原生工具调用计 1 个 `toolCalls`；它不等于 Bash 内部实际发出的网络请求数。第一版
  Bash 不做 URL/argv 级范围推断，因此它只受风险/审批门约束，不等价于按域名过滤。
- 自定义工具路径保持不变：Pi 没有的能力（例如专用 DNS/TLS 工具）可以继续作为 custom tool
  注册，经同一 ToolGateway 策略、审批、预算和 Evidence 流程执行。

## M3 Finding、验证与报告（已实现）

- SQLite migration v6 新增 `findings`、`finding_verifications`；Finding 绑定 Task、Evidence、
  可选 Fact 和可选 Goal。
- Finding 状态机只有 `candidate → verified | rejected`；已拒绝或已验证的记录不能被重复改写。
  Evidence refs、Fact refs 和 Goal 都必须属于同一个 Task / Engagement。
- `screwFindings` 服务提供 create/list/show/verify/reject 与验证记录查询；操作写入 Activity。
- Worker 获得宿主工具 `report_finding`（不经过外部执行器），只能提出候选；tool schema 强制
  title、summary、severity 和 evidenceRefs，宿主再次校验 Evidence 存在。
- 报告是确定性的 JSON 结构 + Markdown 渲染；JSON 包含 task、engagement、goals、summary、
  findings、每个 Finding 的 evidence 元数据（哈希、大小、类型）与 verifications。
  `--verified-only` 只导出已验证内容。
- TUI 仍是最小 shell（现在显示 findings 服务状态并提示 CLI），完整的交互式 Task/Finding
  视图未实现。Finding 验证明确由操作员通过 `finding verify/reject` 显式完成，不计划单独的
  自动 verifier 角色。

## 并行 Worker（已实现）

- `runTask` 的有界并发调度器默认可同时运行 **3 个 Worker**，`--workers 1..8` 可覆盖；
  `maxSteps` 仍按已启动的 Planner/Worker 角色运行次数计数。
- Planner 继续只产生 Intent；调度器按 `priority DESC, rowid ASC` 原子领取，每个 Worker
  有独立的 `worker-{slot}`、claimToken、AbortController 和 Pi 子进程，槽位释放后补位。
- 预算由所有 Worker 共享，但 turn 在 claim 前预留、toolCalls 由 ToolGateway 原子预留；
  始终为 wrap-up 保留至少 1 个 turn。
- Planner 和 wrap-up 是静默屏障：没有 active Worker 且 ready 队列为空时才运行 Planner；
  任一 Worker 预算耗尽后停止派发新 Worker、等待在途 Worker settle，再执行一次 wrap-up。
  `runTask` 返回前所有 Worker 都已结束；abort/dispose 会取消并等待全部在途 Worker。
- 并发 Worker 启动时看到的是当时的 Facts/Findings 快照，不共享实时中间状态；Planner 在
  批次屏障后看到全部已落库结果。

## M2a 控制面（已实现）

- **P0 修正**：ToolGateway 错误结果包含结构化 `errorCode`（如 `budget_exhausted`、
  `policy_denied`、`approval_not_approved`）；Planner 在没有"一轮规划 + 至少一个 Worker"
  的预算时不再被调用，而且每轮新增 Intent 数受 `turns`/`toolCalls` 剩余量限制。
- **Wrap-up 与预算续跑**：始终保留 1 个 turn 给 wrap-up Planner。Worker 的探测预算耗尽时
  不再立即 abort，而是进入 in-run wrap-up：禁止新的 `http_probe`，允许用已有 Evidence 调用
  `record_fact`；随后 wrap-up Planner 通过 `screw_record_checkpoint` 保存 checkpoint（模型失败
  时有 `host_fallback`）。Task 以 `wrapup-complete` 暂停。`budget top-up` 只允许 paused Task，
  保留 used/reserved 并重置 wrap-up phase；resume 后下一轮 Planner snapshot 会包含
  `lastCheckpoint`。相关表为 `task_checkpoints`（migration v5）。
- **Fact 规则**：`target_response`/`tool_output` 必须带至少一个同 Task Evidence 且置信度为
  `observed`；`inference` 必须使用 `inferred`。Worker 的 `record_fact` 不能使用
  `operator_input`/`third_party_intel`，避免把模型推断伪装成观察。
- `EngineService.runTask`: 前台顺序循环；Planner 规划，Worker 领取单个 Intent；`claim_token +
  lease_expires_at` 租约与 fencing；启动时清理孤儿 running Intent；no-work/budget 自动暂停。
- `screwTools`: 范围策略 → 审批 → `toolCalls` 预算 → executor → Evidence → Activity。
- `screwApprovals`: pending/approved/denied/expired，支持等待和 CLI 审批。
- `screwEvidence`: SQLite 元数据 + 内容寻址证据文件。
- `facts`: 来源、置信度、evidenceRefs 约束与任务详情。
- 预算：`turns`（每次 Planner/Worker 运行）和 `toolCalls`（每次能力调用）已经真正预留/结算；
  `tokens` 与 `wallClockMs` 还没有接入精确用量。

## 仍未完成

1. 异步事件驱动、后台 daemon；同 Task 已有默认 3 路并发，跨 Task 的全局并发上限还未加；
2. 心跳续租、租约过期重领、完整崩溃恢复矩阵；
3. 跨终端审批整条流程的现场验收；
4. token / wall-clock 真实用量结算；
5. `http_probe` 仍仅 GET；更广 HTTP 操作通过 Pi 原生 Bash 完成。Bash 的 gateway 第一版只有
   风险/审批门，没有 ARTEX 级的 argv Judge、target gate 或出口沙箱；一次 Bash 只计 1 个
   `toolCalls`， `write`/`edit` 只限制在 scratch 目录；
6. 完整交互式 TUI；`screwllum chat` 第一版是普通行式 REPL。Finding 可由操作员通过 CLI
   verify/reject，或在 chat 中由 Operator Agent 通过受控工具核验（记录
   `operator-agent`）；不计划独立的自动 verifier 角色；
7. 最终可选的 Dockerfile/Docker Compose 部署打包（不是设计的一部分，最后再做）。

因此当前适合在**明确授权的实验室靶场**使用，不是生产级或无人值守的渗透测试工具。

## 目录

```text
apps/cli/                    CLI、最小 TUI、composition root
packages/core/               领域类型、状态机、策略、预算、AgentRuntime/ToolExecutor 契约
packages/host/               Store/Budget/Engagement/Policy/Evidence/Approvals/Tools/Engine + HTTP probe executor
packages/plugin-pi/          screwPi / screwPiChat → 隔离子进程 Pi SDK 会话（唯一 Pi SDK 依赖）
packages/testkit/            FakePiPlugin / FakeChatRuntimePlugin / FakeExecutorPlugin（仅测试）
docs/design.md               设计文档
docs/architecture.md         当前实现架构主文档（As-built）
examples/                    授权/任务/范围更新示例
```

架构原则：数据库是唯一真值；Cordis 事件只做通知；模型只提议；宿主负责范围、审批、预算、证据和状态转换；
Pi 自动发现（discovery/extensions/skills/MCP）禁用；Worker 的 Pi 原生工具也必须经过首方
gateway hook，Planner/wrap-up Planner 只使用宿主传入的 custom tools。
