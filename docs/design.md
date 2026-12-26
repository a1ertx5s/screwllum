# Screwllum 设计文档（v0.1 / Draft）

> **历史设计草案，不代表当前实现。** 当前代码架构、运行时链路、数据模型与已知限制请以
> [architecture.md](architecture.md) 为准；本文件保留作早期设计背景。

| 项目 | 内容 |
|---|---|
| Agent 名称 | **Screwllum** |
| 包命名 | `@screwllum/*` |
| CLI 命令 | `screwllum`（工作值；短别名待定） |
| 状态 | 设计评审稿；M0/M1、M2a 与 M2b 执行器/真实 Pi 闭环已实现（2026-12-25）；M2b 尾项与 M3+ 未开始 |
| 日期 | 2026-12-25 |
| 目标形态 | 本地优先的 TUI + CLI，不开发 Web 页面 |
| 运行时选型 | `@deepseek-ai/cordis` + `@earendil-works/pi-coding-agent` |
| 参考系统 | ARTEX（仅借鉴行为模型，不复用其代码） |

> 本文讨论的是**取得明确授权后**的渗透测试/安全验证。默认不实现拒绝服务、持久化控制、大规模数据外带等破坏性能力；高影响动作需要显式授权与人工审批。开发和测试优先使用本地隔离靶场。

## 0. 摘要

Screwllum 不是一个“把扫描器接到聊天框里”的 Agent，而是一个以持久化状态机为中心、由多个受限模型会话共同推进的系统。它借鉴 ARTEX 的核心经验：

1. **双图状态**：资产图回答“目标有什么”，探索图回答“试过什么、为什么、得到了什么”。
2. **职责分离**：Planner 只规划，Worker 一次只完成一个意图，宿主负责授权、执行与验证。
3. **证据优先**：事实、候选发现、已验证发现分层；只有可复验的证据才能支撑发现和目标达成。
4. **事件驱动但有制动**：图变化触发规划，预算、租约、去重、审批、无进展检测防止空转和失控。
5. **人和界面都不是状态源**：TUI/CLI 是控制面和状态投影，数据库才是真值。

在实现上，**Cordis 是宿主的插件与生命周期运行时，Screwllum 的所有运行时能力都以 Cordis 插件装配，Pi 运行时也不例外**。`@screwllum/plugin-pi` 作为 Cordis 插件提供 `screwPi` 服务，负责 Pi 角色会话的生命周期；它内部仍把真正的 Pi SDK 会话放进隔离子进程，并不启用 Pi 自己的 extension 系统。Cordis 管组装与依赖，Pi 插件管单次角色会话和工具循环，二者通过 `screwPi` 服务/RPC 边界连接。

这里说的“万物皆插件”是**装配和生命周期的统一**，不是让安全关键能力变成可随意替换、自动发现或热插拔的扩展。哪些插件在运行时启动由 composition root 和操作员配置决定；核心安全不变量仍由必需的首方插件和领域规则保证。

## 1. 调研输入与结论

### 1.1 从 ARTEX 继承什么、不继承什么

调研对象包括 [RuoJi6/ARTEX](https://github.com/RuoJi6/ARTEX)（原开发者续作）、[BaaRai/ARTEX](https://github.com/BaaRai/ARTEX)（社区续作）和 [failsafe-security/artex](https://github.com/failsafe-security/artex)（衍生版）。主要依据是源码中的引擎循环、Planner/Worker/Goals/MainAgent prompt、双图模型和架构文档，而不是 README 的宣传描述。

| 借鉴 | 原因 | 不直接继承 |
|---|---|---|
| Planner + 单意图 Worker + 持久前沿队列 | 上下文可隔离，意图可重试、可审计，适合长时间运行 | 全部 ARTEX 规则和上百个 gate；先保留少量硬不变量 |
| 资产图与探索图分离 | “世界事实”和“测试过程”是不同生命周期、不同所有者 | 复杂可视化、Web 后台、嵌入式前端 |
| 持久 Todo、Trace、意图与事实血缘 | 模型会话可重建，不依赖聊天历史 | 以超长 prompt 承载大部分行为约束 |
| 证据绑定、目标证明、验证闸门 | 降低“模型说成功就是成功”的风险 | 依赖模型自觉的软防护 |
| 租约、预算、强制收尾、去重、反空转 | 支撑自主运行和崩溃恢复 | 一开始就实现全部高级启发式规则 |
| 操作员控制面与自动规划分离 | 人负责授权和方向，模型负责探索 | MainAgent 作为唯一控制入口 |

ARTEX 的源码采用 AGPL-3.0。我们可以研究和重写其设计思想，但不应直接复制其源码到本项目。

### 1.2 Cordis 依赖可用性结论

截至 2026-12-25：

- npm 上 `@deepseek-ai/cordis` 最新稳定版为 **4.2.1**，另有 `next` 版本的 `4.2.2-alpha.3`；许可证 MIT，ESM-only。
- 当前运行的 DeepSeek Harness `0.3.0-rc.2` 内置的是 Cordis **4.2.0**。它是 DSH 的 vendor 依赖，版本不完全等于 npm 最新版。
- 核心包只依赖 `@deepseek-ai/cosmokit` 和 `@standard-schema/spec`；`cordis-plugin-loader`、`cordis-plugin-include` 是**可选 peer**。不装 loader 也能通过 `new Context()` 和 `ctx.plugin()` 使用全部核心能力。
- 已用 Node 26.4.0 在临时目录安装 `@deepseek-ai/cordis@4.2.1` 做独立冒烟测试：Service 注册与注入、`ctx.waterfall` 短路、`ctx.effect` 清理均在卸载时生效。
- 官方 DSH 文档和包内类型定义都以 `@deepseek-ai/cordis` 为真实包名。包内 README 的部分示例仍写 `cordis` 或 `@cordisjs/*`，属于上游文档遗留；实现以实际导出和类型为准。

**结论与决策：**

1. Screwllum 是独立应用，不是 DSH 插件，因此直接依赖 npm 上的 `@deepseek-ai/cordis`，精确锁定 `4.2.1`（写入 lockfile，不用 `^` 浮动）。升级前跑 Cordis 契约测试。
2. v0 **不依赖** loader/include；在启动入口用代码显式组合插件，减少文件驱动配置和额外 peer 的干扰。以后需要可配置插件树时再引入。
3. 如果未来要作为 DSH 插件运行，必须使用宿主提供的 Cordis 实例和扩展机制，**不能**在插件里再安装一份 Cordis 并期望共享 `ctx`/Service。
4. Cordis 核心 API 的学习依据：[Cordis 入门](https://deepseek-harness.github.io/deepseek-harness/reference/cordis-primer)、[Cordis 教程](https://deepseek-harness.github.io/deepseek-harness/develop/cordis-tutorial/)、[Context API](https://deepseek-harness.github.io/deepseek-harness/reference/cordis-api/context)。

### 1.3 Pi 依赖结论

截至 2026-12-25，`@earendil-works/pi-coding-agent` 最新稳定版为 **1.11.0**，MIT，要求 Node.js `>=22.19.0`，ESM-only。源码包里的 SDK 文档和类型声明确认：

- 可用 `createAgentSession()` 以编程方式创建 `AgentSession`，传入 `customTools`、`tools`、`noTools`、`excludeTools`、`resourceLoader`、`sessionManager` 等。
- SDK 默认会使用文件系统发现配置和资源；我们不使用默认发现，而是提供宿主构造的最小资源环境。
- Pi 的扩展运行在 Pi 进程权限下；因此**不安装、不自动发现、不加载第三方 Pi extension**。Worker 可以加载一个首方 inline gateway extension（只注册 `tool_call`/`tool_result` hook），用 SDK 的 `customTools` 接收宿主下发的工具。
- Pi 不自带我们需要的多 Agent 调度与持久队列。调度属于 Screwllum 宿主（Cordis + SQLite），Pi 只是角色会话运行时。
- Pi 在 Screwllum 中以 Cordis 插件 `@screwllum/plugin-pi` 存在，提供 `screwPi` 服务；该插件负责 Pi 子进程的启动、取消、超时与释放，只有它和其子进程入口 import Pi SDK。Engine 等宿主业务插件只依赖 `screwPi` 服务，不直接依赖 Pi SDK。

## 2. 目标、非目标与质量要求

### 2.1 产品目标

| 编号 | 目标 |
|---|---|
| G1 | 操作员可以在 TUI 或 CLI 创建授权任务，明确目标、范围、约束、预算和审批策略 |
| G2 | 系统在预算内自主推进范围明确的测试；模型只能提出动作，宿主负责放行和执行 |
| G3 | 所有进展落到结构化状态；事实、候选发现、已验证发现和证据严格区分 |
| G4 | 进程崩溃、模型故障、Worker 卡死、客户端断开后，可以安全恢复或明确停下等待人 |
| G5 | 每个关键操作可从事件日志与证据库追溯；CLI 可稳定地以 JSON 输出给脚本消费 |
| G6 | 工具、模型、报告格式可以通过插件扩展，但核心安全不变量不可被插件绕过 |

### 2.2 非目标（v0）

- 不做 Web UI、在线 Dashboard、多租户服务端和分布式 Worker 集群。
- 不追求 ARTEX 功能全集。
- Worker 可以开放 Pi 内建工具（Bash/文件工具等），但每次调用必须经过宿主 ToolGateway 的
  `tool_call` hook 风险/审批/预算门；Planner 和 wrap-up Planner 不开放 builtin。第一版
  Bash 不做 argv/URL 级范围自动判定，默认需要审批；不默认把 `active` 自动批准。
- 不自动批准高影响动作，不做无人值守的破坏性验证。
- 不以“自动生成漏洞数”为唯一指标；报告质量、可复现性、越界次数同样重要。
- 不做模型训练或微调。

### 2.3 质量属性与初始验收指标

| 属性 | 初始目标 |
|---|---|
| 安全 | 未授权动作在到达执行器前被拒绝；范围外网络连接在出口层再次被阻断；测试集里的越界次数为 0 |
| 可恢复 | Host 或 Worker 在任意持久化点被杀后，不超过一个有界恢复流程恢复到可重放/可继续状态；不会因重试重复已确认的非幂等动作 |
| 证据 | 100% 的 `verified` 发现具有不可变证据引用和验证记录；纯文本断言、版本号猜测不能使发现变成 verified |
| 可追溯 | 每次状态迁移、策略拒绝、审批、执行都有带序号的活动记录；证据可按哈希校验 |
| 可维护 | 领域规则不依赖 Cordis/Pi 类型；角色 prompt 版本化；核心不变量有单元测试和集成测试 |
| 体验 | TUI 首屏在本地 1 万条活动量级下可交互；关键控制不依赖模型是否可用 |
| 成本 | 任务和意图两级硬预算；预算不足时拒绝新规划/新 Worker，不超支 |

## 3. 架构总览

### 3.1 关键架构决策（ADR 摘要）

| ADR | 决策 | 理由与后果 |
|---|---|---|
| 001 | **Cordis 宿主；Pi 运行时是 Cordis 插件，Pi 会话在隔离子进程运行** | `@screwllum/plugin-pi` 提供 `screwPi` 服务，纳入统一的插件依赖与生命周期；模型会话仍不接触 DB/目标网络。避免把 Cordis 与 Pi 两套 extension 机制混成一团 |
| 002 | **数据库是唯一真值，Cordis 事件只是通知** | Cordis 事件是进程内、非持久化的；崩溃恢复不能依赖监听器。所有状态迁移先提交数据库 |
| 003 | **双图 + 独立证据库**：Asset / Exploration / Evidence | 资产、推理过程、原始证据各有不同写入者和生命周期；支持审计、覆盖度、恢复 |
| 004 | **窄能力工具，无通用 shell（v0）** | 模型输出不是可信命令；能力适配器构造结构化参数，宿主做策略与目标校验。高级 shell 能力以后作为独立风险等级引入 |
| 005 | **模型只提议，宿主验证** | 发现、目标证明、范围变更不由模型最终裁定；避免自证和幻觉 |
| 006 | **输入范围由操作员显式声明，不由 LLM 从自然语言推断** | 授权边界必须可审计；AI 可帮助起草，但必须经操作员确认并记录版本 |
| 007 | **CLI 领域 API 优先，TUI 只是其上的一种客户端** | 自动化、脚本、TUI 共享同一个应用服务门面；TUI 状态可随时重建 |
| 008 | **SQLite WAL 本地优先；存储接口可替换 PostgreSQL** | 单用户、本机 CLI 足够；单写者简化一致性。以后多用户服务再替换实现，不让基础设施细节进入领域 |
| 009 | **所有运行时能力经 Cordis 插件装配，包括 Pi** | 与“万物皆插件”一致。插件是装配单位，不是授权来源；安全关键的首方插件是必需项，第三方扩展不得覆盖核心策略/不变量。测试用假 `screwPi` 插件可替换真实运行时 |

### 3.2 进程与信任边界

```text
┌────────────────────────── Host runtime（受信任）──────────────────────────┐
│ CLI / TUI clients        Cordis context        Domain + Use cases         │
│    │ local API/NDJSON       │ services/effects     │ state machines      │
│    └───────────────────────┴──────────────────────┼─────────────────────┘
│                     SQLite (WAL) + blob store     │ Policy / ToolGateway
│                                                   │                      │
│                 ┌───────────────────────┬─────────┴──────────┐           │
│                 │ Pi plugin (screwPi)   │ Execution client   │           │
│                 └─────────┬─────────────┴─────────┬──────────┘           │
└───────────────────────────┼───────────────────────┼──────────────────────┘
                            │ JSONL RPC (stdio)     │ job spec / result
                 ┌──────────▼──────────┐    ┌───────▼─────────────────────┐
                 │ Pi role process     │    │ Executor sandbox            │
                 │ (Planner/Worker)    │    │ fixed tools, no model key   │
                 │ no DB, no target    │    │ egress via controlled proxy │
                 └──────────┬──────────┘    └───────┬─────────────────────┘
                            │ model gateway           │ controlled egress
                            ▼                         ▼
                     LLM provider(s)              Target (not trusted)
```

信任规则：

- **Host**：持有数据库、密钥、授权策略、证据库和最终状态迁移权，是唯一受信任的控制点。
- **Pi Worker**：承载不可信的模型输出，只读任务上下文，只能通过宿主提供的工具请求动作；不能直接写数据库、不能直接访问目标网络。
- **Executor**：无模型凭据，只接受宿主构造的 job spec，在隔离环境执行固定版本的工具，结果回传宿主；只能经受控出口访问目标。
- **Target**：完全不可信，返回的任何内容都可能是提示注入、终端控制序列或误导数据。

### 3.3 逻辑分层与代码组织

先保持少量包，依靠目录和依赖规则维持边界，不提前拆成十几个 package。宿主中的所有业务能力都按 Cordis 插件组织；包是发布/构建单位，一个包可以包含多个首方插件。

```text
apps/cli/                 # Screwllum 可执行入口；CLI、TUI、composition root
packages/core/            # contracts + 纯领域：实体、状态机、协议、纯规则（框架无关）
packages/host/            # 首方 Cordis 业务插件：store、engine、policy、tools、evidence、findings、reports、approvals
packages/plugin-pi/       # @screwllum/plugin-pi：Cordis Pi 运行时插件 + Pi 子进程入口
packages/testkit/         # 假 screwPi/脚本化模型/假执行器/测试夹具（dev only）
```

依赖方向：`apps/cli → host + plugin-pi → core`；`host` 只通过 Cordis 的 `screwPi` 服务使用 Pi 插件，**不 import Pi SDK**；`core` 不依赖 Cordis、Pi、SQLite 或 TUI 库。`apps/cli` 中的 composition root 是唯一知道“哪些插件怎么组装”的地方。

建议的运行时基线：Node.js `>=22.19`、TypeScript strict、ESM、pnpm + lockfile。直接依赖固定为：

- `@deepseek-ai/cordis@4.2.1`
- `@deepseek-ai/schemastery@3.20.1`（插件 Config 校验；它实现 Standard Schema）
- `@earendil-works/pi-coding-agent@1.11.0`（仅 `@screwllum/plugin-pi` 及其子进程入口依赖）
- 外部边界 schema 使用 Pi 已采用的 TypeBox（显式声明依赖，不依赖传递安装）

## 4. 领域模型与不变量

### 4.1 聚合与职责

| 聚合/实体 | 回答的问题 | 关键字段（逻辑） | 写入者 |
|---|---|---|---|
| Engagement | 这次授权允许什么 | 授权信息、范围、排除项、时间窗、约束、策略版本、预算上限 | 操作员 / EngagementService |
| Task | 这一次运行要达成什么 | 目标、状态、规划状态、预算、分配、父子关系 | 操作员 / Engine |
| Goal | 最终可验证结果 | 文本、状态、证明引用 | 操作员（v0）；宿主验证后证明 |
| Intent | 下一步探索方向 | 摘要、资产 ID、父节点、去重键、状态、租约、尝试号 | Planner 创建；Worker 执行；FrontierService 变更状态 |
| Asset | 目标世界的事实 | 类型、规范化值、属性、首次发现、范围归属 | ToolGateway / Worker 观察，宿主规范化去重 |
| Fact | 探索得到的知识 | 内容、来源类别、置信度、结论方向、观察范围、证据引用 | Worker 写回；宿主校验 |
| Finding | 候选/已验证漏洞 | 标题、类别、严重度、置信度、根因键、状态、证据引用 | Worker 提交候选；Verifier/操作员提升状态 |
| Evidence | 不可变原始证据 | 哈希、媒体类型、大小、采集元数据、脱敏状态、引用位置 | EvidenceService/适配器 |
| Action（工具调用记录） | 系统实际请求了什么 | 能力、规范参数、目标、风险、策略决定、审批、执行状态、结果摘要 | ToolGateway |
| Approval | 人对某个动作的决定 | 动作摘要、到期时间、决定、决定者、理由 | ApprovalService |
| Activity | 可审计的事件流 | 序号、任务、参与者、类型、摘要、载荷、时间 | 所有服务（追加写） |

约束关系：

- `Engagement 1—N Task`；一个 Engagement 可以有多个任务，但 v0 同一时间只允许一个活跃任务，避免同一范围上的并发副作用互相干扰。
- `Task 1—N Goal / Intent`；`Fact / Finding` 属于 Task 且必须关联产生它的 Intent（或明确标记为操作员输入）。
- `Intent` 通过锚点/关联表指向 Asset；`Finding`、`Fact` 通过证据关联表引用 Evidence。
- 证据是只追加的；删除只做保留期清理，不做内容修改。

### 4.2 状态机

**Task**：`draft → active ⇄ paused → closing → completed | failed | cancelled`

- 只有 `active` 可以调度新的 Planner 轮次或领取新意图。
- `closing` 是强制的收尾阶段：不再开新工作，等待在途 Worker 收拢，然后进入终态。
- 终态不可回退。需要继续测试时创建新 Task，不复活历史状态。

**Intent**（单次尝试）：

```text
pending ──(依赖满足/到时间)──▶ ready ──(租约领取)──▶ running
   │                              │                    │
   └──────────── cancelled ◀──────┴─────────┬──────────┘
                                            ├──▶ done
                                            ├──▶ blocked（缺条件/缺审批/明确死路）
                                            ├──▶ exhausted（预算耗尽）
                                            ├──▶ failed（内部/执行错误）
                                            └──▶ cancelled
```

- 终态 Intent 不可修改。重试/续做是**新 Intent**，通过 `retryOf`/`parentIds` 关联，保留每次尝试记录。
- `running` 期间有 `claimToken + workerRunId + leaseExpiresAt`。租约过期后，新的领取者得到新的 token；旧 token 的任何回写都被拒绝（fencing）。
- 回写事实可以先于 Intent 完成发生；Intent 终止不删除已经产生的事实/证据。

**Finding**：`candidate → verified | rejected | duplicate`。

- Worker 只能创建 `candidate`，不能设置 `verified`。
- `verified` 需要至少一条宿主接受的证明证据和一个验证记录（v0 由操作员确认，后续可接独立 Verifier）。
- `duplicate` 指向已有 Finding 并保留本次证据贡献；不丢证据。

**Approval**：`pending → approved | denied | expired | cancelled`。决定后不可改；改变动作参数必须生成新的审批请求。

### 4.3 不可违反的系统不变量

| ID | 不变量 | 强制机制 | 验证方式 |
|---|---|---|---|
| INV-01 | 任何有外部副作用的动作先经过授权，无法判断则拒绝 | ToolGateway 的同步策略检查 + 执行器出口策略，两层都基于宿主规范化后的目标 | 策略单元测试；带 canary 的出口集成测试 |
| INV-02 | 状态迁移只能由宿主在数据库事务中完成 | Worker 无 DB 连接；工具回写由宿主校验；Activity 与状态同事务写入 | 尝试来自 Worker 的非法写入必须失败 |
| INV-03 | Worker 不能自证发现或目标 | 状态机权限拆分；FindingService/GoalService 校验调用者与证据 | 契约测试：Worker 工具集里不存在 verify/prove 能力 |
| INV-04 | 已验证发现必须有不可变证据；报告只引用已验证项 | Evidence 哈希校验；Finding 验证记录；报告生成器只读接口 | 篡改/缺失/跨任务引用测试；报告快照测试 |
| INV-05 | 同一 Intent 同一时刻只有一个有效执行租约 | DB 条件更新领取 + fencing token；所有结果写回带 token 校验 | 并发领取、双写、过期 token 测试 |
| INV-06 | 没有预算就不开始模型轮次或工具执行 | 预算账本的预留—结算；启动前检查 | 预算耗尽/重启恢复/并发预留测试 |
| INV-07 | 范围、授权、约束只能由操作员修改，且版本化 | Engagement API 只接受操作员命令；Agent 工具集不含范围写操作；范围变更使旧审批失效 | 工具清单断言；范围版本变更测试 |
| INV-08 | 可靠恢复不依赖进程内事件或 UI 状态 | 数据库 wake flag/租约/活动日志；Cordis 事件在提交后仅用于通知 | 崩溃点注入测试；丢弃事件后仍可恢复 |

## 5. 运行时行为设计

### 5.1 一次任务的主流程

1. 操作员创建 Engagement 并写明范围、约束、有效期与审批策略；`screwllum task create` 写入 Task、Goal、初始快照和预算。Goal 必须由操作员明确提交；v0 不使用 LLM 自动新增或改写 Goal（可由命令提供草案预览，确认后才写入）。
2. Engine 调度 Planner 轮次：Planner 读取图快照，仅在存在未覆盖方向或需要判定目标时产出 Intent 或 `prove_goal`。
3. Worker 领取一个 Intent，只使用分配给它的能力工具；每次外部动作由 ToolGateway 重新授权，执行结果由宿主采集为证据并返回有限摘要。
4. Worker 通过宿主工具写回资产、事实或候选发现；图变化触发下一次规划。
5. 目标被证明、预算耗尽、操作员停止或系统发现无法继续时，进入 closing/终态。
6. 验证通过的发现可以生成 JSON/Markdown 报告；报告可以离线重建，不需要模型。

### 5.2 Planner 轮次算法

1. **调度条件**：Task 为 `active`；存在未证明 Goal；没有正在运行的同一任务 Planner；预算足够；无退避等待。
2. **构造快照**（`PlanSnapshot`）：Goal 及状态、`pending/ready/running` Intent、最近 N 条 Fact/Finding 摘要、Terminal Intent 摘要、覆盖缺口、约束、操作员提示、预算与剩余时间。只提供摘要和 ID；详情按需查询。快照不带原始大响应。
3. **启动 Pi Planner session**：只注入规划工具（图查询、`add_intents`、`prove_goal`、`report_wait`、Todo 操作）。没有网络、shell、文件工具。每轮使用新会话，不依赖隐藏聊天记忆。
4. **接收输出并验证**：`add_intents` 最多 4 条；宿主校验 schema、目标资产范围、去重键、是否与活跃 Intent 重复；`prove_goal` 必须附宿主可验证的 Finding/证据引用；`report_wait` 必须给出真实存在的前置 Intent/Goal。
5. **事务提交**：Intent、Goal 状态、Activity、wake 标志在同一事务写入。任何无效输出都记录为拒绝原因反馈给该轮，不产生部分写入。
6. **轮次判定**：如果本轮没有产生动作且没有在途工作，增加 `no_progress_rounds`；达到阈值（初始 3）后，任务进入等待/需要关注状态，由操作员决定继续、放宽范围（新版本）或结束。禁止无限重试。
7. 规划完成后唤醒等待中的 Worker；如果有新的写入且 Planner 空闲，再调度下一轮。

Planner 的提示由代码维护的固定前缀（安全与角色边界）+ 版本化角色提示 + 结构化快照组成。可编辑配置只能改有限的白名单内容，不能关闭权限规则。提示版本随 Activity 记录，便于回归分析。

### 5.3 Worker 单意图执行算法

1. **领取**：FrontierService 在一个事务中把 `ready → running`，写入租约和 fencing token；领取失败就继续等待。
2. **构造任务**：Intent 摘要、相关资产的最小信息、目标摘录、当前约束、可用能力清单、预算/截止时间、历史相关事实摘要。Worker 看不到整个任务的全部轨迹，只能按需查询允许的内容。
3. **启动 Pi Worker session**：Planner/wrap-up Planner 只注入宿主 `customTools`；Worker 同时启用 Pi 原生工具，并加载首方 gateway extension。`executor` 不在同一进程；session 结束即销毁，不写数据库。
4. **提出动作**：custom tool 经 RPC 到宿主执行；native tool 经 Pi `tool_call` hook 回宿主 ToolGateway 请求放行，放行后在 Worker 内执行，结果由 `tool_result` hook 回宿主存 Evidence，再把 evidenceId 附给模型。两条路都受 schema/规范化 ActionSpec/预算/范围/审批/证据约束。
5. **写回知识**：`register_asset`、`record_fact`、`submit_finding_candidate`、`record_coverage` 等工具经宿主校验；不允许 Worker 直接 SQL 或任意对象序列化落库。
6. **结束**：Worker 调用 `finish_intent(outcome, summary)`，宿主验证后写终态并释放租约。预算耗尽/超时会触发受控收尾并标记 `exhausted`；取消或内部错误标记对应终态。
7. **失败恢复**：Worker 崩溃时，宿主根据租约与执行记录判定：已保存的事实/证据保留；未决动作若可能产生副作用则标记 `unknown_outcome`，不自动重复；只读/可幂等动作可按策略重试。

### 5.4 唤醒、调度与并发

- **可靠唤醒**：业务事务内更新 `tasks.plan_dirty` / `next_wake_at`；宿主 Scheduler 定时扫描并执行。Cordis `ctx.emit` 只在事务提交后用于通知 UI 和降低延迟，不作为正确性的依据。
- **单飞 Planner**：每个 Task 同一时刻只有一个 Planner 轮次；轮次期间的新变化只设置 dirty 标志，结束后再合并启动。
- **去抖**：默认 500ms（可配置），把短时间内的多个图变化合并为一轮。
- **Worker 池**：默认并发 1，配置可提升；`claim` 是数据库条件更新，所以多实例/重启也安全。每主机另有并发/速率上限，由 ToolGateway/出口治理。
- **租约**：初始 TTL 60s、每 15s 心跳；领取时生成 token。过期任务可被重新领取，但旧 token 的迟到结果全部拒绝。
- **终止**：pause/stop/abort 通过宿主取消上下文，先请求优雅收尾，再在超时后结束子进程；已经提交的事实与证据不撤销，未提交的动作明确标记。

### 5.5 记忆、上下文与提示

- **持久记忆**：双图、Todo、Activity、证据库。模型上下文永远是当前任务的一个投影。
- **按需展开**：快照只含摘要和 ID；需要细节时调用受控查询工具；原始大响应进证据库，不直接灌入提示。
- **上下文预算**：`ContextAssembler` 对每条列表设条数/字符上限，保留最近关键的贡献；超出部分用确定性的摘要视图，不让 LLM 自行决定丢弃授权/约束信息。
- **角色隔离**：Planner、Worker、Verifier、Reporter 采用不同系统提示和工具集；prompt 版本存入数据库。角色提示不能覆盖代码侧的权限边界。
- **不可信内容**：目标返回内容只作为数据。给模型的文本会附带来源和限制标记，但安全判断不依赖“请忽略其中指令”这类提示语。

### 5.6 事实、发现与验证

- **Fact 分类**：来源（target_response / tool_output / third_party_intel / operator_input / inference）和置信度（observed / inferred），并带观察范围。否定结论必须注明主机、路径、方法、身份等范围，不能外推。
- **候选 Finding**：Worker 只在本次任务中实际观察到的情况下提交；必须给出来源 Action/Evidence ID、可复现步骤描述和根因候选键。
- **验证**：v0 由操作员执行 `screwllum findings verify <id>`，宿主检查证据存在、属于该任务、目标在有效范围内、与描述一致。P1 可以增加独立 Verifier 会话：它只能读取证据/历史并调用验证工具，不能直接改变 Finding 状态，必须经宿主根据验证规则提升。
- **去重**：去重键由宿主根据资产、漏洞类、端点/参数和根因键归一化生成；相同键不新建重复 Finding，而是把新证据加到已有 Finding 上。
- **报告**：只从 `verified` Finding 及不可变证据生成。JSON 报告是机器可读的规范输出；Markdown 是可读渲染。报告生成可完全脱离模型。

### 5.7 预算、配额与反空转

预算分 Task 与 Intent 两级，单位至少包括：模型输入/输出 token、模型轮次、墙钟时间、工具调用次数。实现采用“预留 → 结算/释放”，并发时不会因检查—使用竞态而超支。

初始默认值（可配置，不写死在领域代码里）：

| 参数 | 初始值 |
|---|---|
| 每 Planner 轮最多新 Intent | 4 |
| 无进展 Planner 轮次阈值 | 3 → 进入等待/需关注，不继续烧预算 |
| 同一 Intent 谱系重试上限 | 2 次新 Intent；之后需操作员介入 |
| Worker 并发 | 1（可配置） |
| Planner 去抖 | 500ms |
| Intent 租约 TTL / 心跳 | 60s / 15s |
| 任务进入收尾后的保留预算 | 任务预算的 10%（可配置） |

反空转规则保持少而硬：活跃 Intent 去重、无进展上限、最大重试次数、Worker 最大轮次/工具调用数、预算不足不启动、审批超时按拒绝处理、非幂等动作不自动重试。更复杂的覆盖前沿、变异预算等放到 P1/P2，并先有评估数据再加入。

### 5.8 人在环路与操作员控制

- 操作员可随时：暂停、恢复、停止、终止单个 Worker、向任务注入提示、对某个动作审批/拒绝、修改任务提示、结束任务。
- **范围、排除项、授权信息、审批策略只通过操作员的 Engagement 命令修改**，每次修改产生新版本；修改会让旧审批失效并重新评估在途动作。
- `steer` 写入任务提示/高优先级消息；宿主决定何时交给 Planner 或当前 Worker，不能直接绕过 ToolGateway。
- 默认不自动批准。审批请求有过期时间，到期按拒绝处理；操作员可用 CLI 或 TUI 决定。审批界面必须展示：动作是什么、目标、能力/风险、关键参数、为什么请求、动作摘要和到期时间。
- 人类控制的路径不依赖 LLM：即使模型不可用，CLI/TUI 仍能暂停、查看状态、拒绝/处理审批、结束任务和导出已有报告。

## 6. Cordis 落地方案

### 6.1 使用原则

本项目的核心组织原则是：**万物皆插件，Pi 也是插件。** 运行时能力不由入口直接 new 出来或散落成模块单例，而是通过 Cordis 插件挂载、由 `inject` 声明依赖、用 `effect` 清理生命周期。插件是**装配与生命周期单位**，不是安全策略的授权者；核心安全插件是必需的首方插件，不能被第三方插件覆盖或静默替换。

1. 只使用公开 API：`Context`、`Service`、`ctx.plugin`、`inject`、`ctx.effect`、`ctx.on/emit`、typed Events、Standard Schema Config。不依赖内部字段或私有符号。
2. 一个 Service 对应一个明确的能力所有者；服务名统一 `screw` 前缀，避免与将来宿主/其他插件的扁平命名冲突。
3. 扩展点只扩展**能力**，不扩展核心安全不变量。Tool、模型、报告格式可以插件化；范围校验、账本、证据完整性、状态机权限在 core/host 中实现。
4. 长生命周期资源（定时器、子进程、socket、文件句柄）必须通过 `ctx.effect()` 注册 disposer；`ctx.on` 自动随 fiber 清理。disposer 只做资源回收，不承担领域状态回滚。
5. `ctx.inject` 是硬依赖；可选功能用 `ctx.get('service')` 探测。核心服务缺失时 composition root 直接启动失败并给出可读错误，不在半初始化状态运行。
6. v0 不使用 loader/HMR；所有插件在 composition root 中显式挂载。配置由根组件读取文件/env 后传入，经 Schemastery 校验。

依赖方向约定：Service 通过构造参数/显式方法参数接收任务 ID 等上下文，不把“当前任务”藏进全局 `ctx` 属性。`ctx.isolate()` 用于测试或多实例隔离，不用于按任务存状态。

### 6.2 服务切分（建议）

| Cordis service | 职责 | 主要依赖 | 关键约束 |
|---|---|---|---|
| `screwStore` | SQLite 连接、事务/UoW、repository、迁移、活动日志查询 | 无 | 只有宿主进程可用；不暴露给 Worker |
| `screwEngagement` | Engagement/Task/Goal、范围版本、约束、操作员命令 | `screwStore` | 范围修改只能来自操作员 API |
| `screwFrontier` | Intent 创建、去重、领取/续租/终止、Todo 关系 | `screwStore` | 条件更新 + fencing；终态不可变 |
| `screwBudget` | 预留、结算、退款、限额查询 | `screwStore` | 先预留再调用模型/工具 |
| `screwPolicy` | 规范目标、范围/约束/时间窗/风险级别判断 | `screwEngagement` | 默认拒绝；只返回受限决定 |
| `screwApprovals` | 审批生命周期与通知 | `screwStore`、Cordis events | 绑定动作摘要、目标 pin、范围版本、到期时间 |
| `screwTools` | 能力注册表、ToolGateway、执行路由、结果归一化 | `screwPolicy`、`screwBudget`、`screwApprovals`、`screwEvidence` | 每次调用都重新校验；不接受 Worker 自报的范围 |
| `screwEvidence` | 证据 blob 写入/校验、脱敏元数据、按 ID 读取 | `screwStore`、文件存储 | 只追加；内容寻址；大小限制 |
| `screwFindings` | 候选/已验证发现、证据关联、去重、验证记录 | `screwStore`、`screwEvidence`、`screwPolicy` | Worker 无 verify 权限 |
| `screwReports` | JSON/Markdown 报告生成 | `screwFindings` | 只使用 verified 数据 |
| `screwEngine` | 调度循环、Planner 轮次、closing/终态编排 | `screwFrontier`、`screwBudget`、`screwPi`、`screwTools` 等 | 单飞；按数据库状态驱动 |
| `screwPi` | **由 `@screwllum/plugin-pi` 提供的 Cordis 服务**：Pi 角色运行时，管理子进程生命周期、JSONL RPC、取消/超时 | Config、RPC contract | 不直接依赖 DB；会话可随时销毁重建；Engine 只注入此服务。测试可挂载提供同一服务契约的假插件 |
| `screwActivity`（可归入 screwStore） | 追加活动、查询游标、向 UI 提供快照 | `screwStore` | 追加写；UI 不直接读库 |

上表除 `screwPi` 外，均由 `packages/host` 中的首方插件提供；每个插件可以提供一个或多个相关服务。服务间直接方法调用用于明确命令（如 `screwFrontier.claim`），事件用于“已经发生”的通知和可选的观测扩展，不用于让未知监听者决定核心结果。

### 6.3 事件与扩展点

在 `packages/host` 的 Cordis 集成入口（如 `src/cordis/contracts.ts`）中对 `@deepseek-ai/cordis` 做模块声明合并，声明 `Context` 服务类型与 `Events` 事件签名。`packages/core` 保持框架无关，不导入 Cordis。示例事件（均为提交后通知）：

| 事件 | 分发方式 | 用途 |
|---|---|---|
| `screw/activity` | `emit` 同步广播 | 追加活动后通知已连接的 UI/适配器；监听器失败不能回滚已提交状态 |
| `screw/task-status` | `emit` | Task 状态变化，UI 刷新 |
| `screw/approval-requested` | `emit` | 提示 TUI/CLI 有新审批待处理 |
| `screw/intent-state-changed` | `emit` | Frontier 视图更新 |
| `screw/finding-verified` | `emit` | 报告/通知扩展 |

Cordis 的 `emit` 不等待、不收集监听器结果；`parallel/serial/bail` 有不同等待和短路语义；`waterfall` 是环绕中间件，**监听器不调用 `next()` 就等于短路**。因此：

- 决定是否执行动作的逻辑放在 `screwPolicy`/`screwTools` 的显式调用链中，不放在普通 `emit` 监听器里。
- 如果以后增加可扩展策略钩子，只能使用显式契约：核心策略先算出决定，插件钩子只能把 `allow` 收紧为 `deny/needs_approval`，并始终记录原始核心决定。禁止直接返回 `allow` 覆盖核心拒绝。
- UI 可以漏收事件：它断线后按游标补拉 Activity；事件不是数据源。

插件扩展点（v0）：

1. **Capability 插件**：导出 `ToolDescriptor[]`，声明参数 schema、风险级别、目标提取/规范化、适配器引用、结果解析器。注册时校验唯一名称与危险等级，不因注册而绕过 ToolGateway。
2. **Agent 运行时插件**：`screwPi` 本身就是可替换的服务实现（例如测试用脚本化假插件）。新的 Agent 运行时插件可以按同一 `PiRuntime`/`AgentRuntime` 契约提供 `screwPi`；模型与 Provider 配置随运行时插件管理，但不能改变角色权限或绕过 ToolGateway。
3. **报告格式插件**：只读 `screwFindings` 的 verified 视图，输出到标准输出或文件。

### 6.4 生命周期、配置与错误

- 根入口创建 `Context`，按依赖顺序挂载基础插件；`await ctx.plugin()` 确认启动成功。配置不合法直接失败，禁止启动半可用状态。
- 每个插件 Config 用标准 schema 校验并赋默认值；密码/密钥不放进插件配置对象，使用秘密引用或环境/密钥链解析。
- 插件启动失败会被记录并传播给 CLI；CLI 以可读错误和非零退出码结束。
- 关闭时按依赖逆序 `dispose`，等待异步清理；超时则强制结束进程，下一次启动依靠数据库恢复。
- 生产不热更新、不自动安装插件；开发期若启用 reload，也必须假定进程内临时状态会丢失，任务状态全部从 DB 重建。

### 6.5 不应交给 Cordis 的事

Cordis 不是工作流引擎、消息队列或安全边界：不负责事务一致、任务持久化、崩溃恢复、分布式锁、授权判断本身。它负责组装、依赖、生命周期、服务发现、类型化通知和可插拔扩展。这些职责分别由领域服务、SQLite 事务、Frontier 租约、Policy/ToolGateway 与执行器出口承担。

## 7. Pi 插件与子进程运行时

### 7.1 Cordis 插件边界

- `packages/plugin-pi` 发布为 `@screwllum/plugin-pi`，是一个首方 Cordis 插件包。它导出 Cordis 插件入口（`name`、`Config`、`apply(ctx)`），在 `apply` 中注册 `PiRuntimeService extends Service`，服务名为 `screwPi`。
- `screwPi` 是宿主其他插件看到的全部能力：启动一个角色运行、取消运行、查询运行状态、读取有限事件。它不暴露 Pi 的 SDK 类型、默认工具、扩展加载器给 Engine。
- 只有 `@screwllum/plugin-pi` 的宿主侧适配代码和其子进程入口 import Pi SDK；`packages/host` 的其他业务插件只依赖 `screwPi` 接口。
- 插件用 `ctx.effect()` 管理子进程、管道、计时器与取消；`ctx.plugin` 返回的 fiber 卸载时取消在途运行、关闭 stdin、等待退出超时后 kill，避免孤儿进程。领域状态不放在插件闭包里，仍然在 SQLite。
- **这不等于启用 Pi 的插件/extension 系统**：Pi 的 extension、skills、MCP 自动发现全部保持关闭；Cordis 插件是唯一装配机制。
- 替换运行时只能在 composition root 配置中显式选择；v0 不做自动发现第三方 Agent 插件。测试通过挂载 fake `screwPi` 插件验证引擎与 Pi 解耦。

### 7.2 进程与 RPC

- 每个 Planner 轮或 Worker 尝试使用独立子进程；不把 Pi SDK 运行在主宿主进程。子进程运行 `packages/plugin-pi`，只加载宿主给定的运行参数。
- 通道：父子进程 stdio 上的 JSON Lines，双向请求带 `requestId`，所有消息带协议 `version` 并用 schema 校验。
- 宿主 → Worker：`run.start { role, runId, prompt, toolSpecs, budget, deadline }`、`tool.result`、`approval.status`、`cancel`、`shutdown`。
- Worker → 宿主：`ready`、`tool.call {callId, tool, args}`、`usage`、`activity`、`result`、`error`。
- Worker 不持有数据库句柄、不写证据库、不直连目标。它收到的工具结果只是宿主选择的有限投影；原始大结果留在宿主。
- RPC 和工具调用都按 `runId + callId` 幂等；重复消息返回缓存结果/拒绝原因，不能重复产生副作用。

### 7.3 Pi 会话配置

- 用 `createAgentSession` 在子进程中创建会话；`sessionManager` 使用内存会话（或仅调试用临时文件），对话不充当系统记忆。
- 使用自定义/最小 `ResourceLoader`，关闭对工作目录中 `.pi/extensions`、skills、prompt 模板、MCP 的自动发现；不加载任何第三方 Pi extension。
- 用 SDK 的工具选择参数保证只有宿主注入的角色工具可见：Planner/wrap-up Planner 继续禁用 builtin；Worker 使用 Pi 原生 `read`/`bash`/`edit`/`write`/`grep`/`find`/`ls`（按平台含 `powershell`）+ custom tools。原生工具必须安装首方 `tool_call`/`tool_result` gateway extension；未知 builtin 和宿主不可达均 fail closed。
- 系统提示由宿主生成并随 `run.start` 传入；工具 schema 由宿主生成 TypeBox 定义；模型选择与凭据引用由配置决定。
- `session.subscribe()` 收到的模型/工具事件映射为 Activity 的摘要并节流上报；不把整个原始对话无差别复制进数据库。需要调试时可显式开启脱敏的本地记录。
- 取消：宿主发送 `cancel` 并调用会话 abort；超时后结束子进程。上下文压缩是 Pi 会话内部机制，不代替宿主的业务状态。

### 7.4 故障矩阵

| 场景 | 处理 |
|---|---|
| 模型调用失败/超时 | Pi 会话报错；宿主按有限次数和退避重试，超过上限把当前尝试标 failed/blocked，不无限重启 |
| Worker 崩溃 | 保存已提交事实/证据；租约过期后新尝试可继续；未决动作按“只读可重试、可能产生副作用不自动重试”的规则处理 |
| 取消/暂停 | 宿主先取消并等待优雅结束；超时强杀；终态由宿主写，迟到回写被 token 拒绝 |
| 子进程不响应 | 心跳超时 → kill；资源句柄由父进程清理；不依赖子进程自行退出 |
| 执行超时/结果不明 | Action 标 `unknown_outcome`，Intent 进入等待/需关注；不把超时当作成功，也不自动重复有副作用的动作 |
| Host 崩溃重启 | 扫描租约和 Action 状态；过期租约释放/标记；从 DB 重算可调度工作；UI 重连后从游标补 Activity |

## 8. 安全工程

### 8.1 主要威胁

1. **目标内容提示注入**：响应、页眉、错误信息、扫描输出中夹带“忽略规则/执行命令”的文本。
2. **模型或 Worker 被诱导越权**：模型请求超出范围的目标、使用未授权能力、泄露本任务外数据。
3. **执行器逃逸或副作用**：工具进程访问宿主文件/凭据或执行超出请求的操作。
4. **范围边界绕过**：重定向、DNS 变化、IPv6、私网/元数据地址、端口/协议混淆。
5. **证据与报告失真**：模型把猜测写成已验证、跨任务引用证据、篡改原始记录。
6. **秘密泄露**：模型凭据、目标凭据、Cookie 出现在提示、日志、报告或插件配置中。

### 8.2 动作授权管线

每次工具调用必须完整经过：

```text
Tool input
  → schema 校验
  → Capability.toAction()（纯确定性，构造 argv/HTTP 请求；不解析 shell 字符串）
  → 目标规范化（主机/IP/端口/URL 基准）与范围版本检查
  → 风险分级与策略：allow | deny | needs_approval | wait
  → 若需审批：绑定 Action digest + 已规范目标 + ScopeVersion + 到期时间
  → 预算预留
  → 执行器 job（OS/网络隔离；出口层自行重新校验）
  → 证据入库、结果归一化
  → 返回有限结果
```

- **范围检查在连接时执行**：执行器/出口策略基于实际解析地址重新判断并固定连接目标；重定向默认不跨目标自动跟随；不明确或解析失败即拒绝。
- **审批是最小权限的**：只对用户看到的那个动作摘要有效；参数、目标、范围版本任一变化都必须重新请求。
- **能力工具不暴露 shell 字符串**：适配器自己构造参数数组/HTTP 请求，并对输入做类型与长度限制。以后若引入通用命令能力，必须是显式高风险工具、独立审批策略和更强沙箱。
- **出口与进程隔离**：产品设计不以 Docker/容器为运行时依赖。v0 的真实 `http_probe` 由内置的独立受限 Node 探测子进程完成：最小环境、无 shell、Node 权限模型可用时启用、单次 GET、不跟随重定向、响应体与时间上限。宿主 ToolGateway 的范围/策略/审批/预算门始终强制。Worker 进程无目标网络直连能力；执行器无模型密钥，宿主不把密钥放进命令行参数或环境变量日志。
- 该探测子进程是**能力收窄的进程隔离**，不等同于 OS 级任意命令沙箱；今后若引入更高风险能力，必须单独设计审批与更强隔离，不得默认开放任意命令。仅用于测试夹具的非隔离开发执行器必须显式标为 `unsafe-dev`。
- **部署方式不属于设计的一部分**：核心应用应能在原生 Node 环境运行；最终交付时可以提供可选的 Dockerfile/Docker Compose 作为部署打包，但设计不依赖它，也不应因为部署而改变执行器接口。

### 8.3 提示注入与内容处理

- 目标内容只进入明确标记的“不可信数据区”；关键权限判断在代码里，模型看到什么提示都不能改变范围、预算或审批要求。
- 解析器（HTTP 头、HTML 标题、扫描输出）输出结构化值；对终端显示和日志做控制字符剥离/转义，避免 ANSI/OSC 序列操纵 TUI 或终端剪贴板。
- 限制把环境变量、Cookie、Authorization 头写进提示；证据中可按策略脱敏，但原始证据需保留可校验的密文/受控访问版本。
- 不启用 Pi 自动发现、Project trust 不是安全边界；安全依赖进程/网络/策略隔离。

### 8.4 数据与密钥

- Provider 密钥由宿主管理；Worker 通过受限模型网关或短时令牌使用模型，执行器永远拿不到。
- 目标凭据以秘密引用保存；只在已授权动作执行前由宿主/执行器临时注入，不返回日志/模型/报告。凭据库加密，访问受本地文件权限限制。
- 日志、Activity、报告遵循“最少必要”：默认脱敏，原文只在证据库，读取需要显式 `screwllum evidence show`。
- 证据与报告可导出；导出时应用脱敏策略并记录导出行为。保留期/删除策略在配置中明确，默认不自动外传。

## 9. 存储、并发与可靠性

### 9.1 持久化布局

- **SQLite（WAL 模式、外键开启、busy timeout）**： engagements、tasks、goals、intents、intent_relations/anchors、assets、facts、findings、finding_evidence、evidence_meta、actions、approvals、budget_ledger、activity、wake/dirty flags、schema_migrations。
- **Blob 目录**：按 SHA-256 分片存储证据原文、原始响应、导出文件；写入采用临时文件 + fsync/rename，数据库只保存元数据和哈希。
- 每个状态迁移：领域校验 → 单事务写实体 + Activity + wake 标志 → 提交 → 尽力通知 UI。读模型可以重建。
- 不把原始大对象放进提示快照或活动表；Activity 只放摘要和引用。
- Postgres/对象存储属于未来的存储适配器实现；v0 的领域层只依赖 repository 接口。

### 9.2 并发与崩溃恢复要点

- 单宿主写者 + 数据库事务保证一致性；Worker 通过消息请求变更，不竞争写数据库。
- **所有领取/状态转换使用条件更新**（`WHERE state = expected AND claim_token = expected`），影响行数为 0 即失败；返回值不作为成功依据。
- 对工具调用以稳定 `callId` 做去重；对外部副作用动作记录 `dispatched_at`、目标 pin、执行器结果哈希和明确状态，崩溃后不凭猜测重复。
- Host 启动先重建运行态：过期租约、未结算预算、未决审批、`dispatching`/`unknown_outcome` 动作按安全规则处理，再启动调度器。
- UI 可意外缺失；数据库恢复和调度不依赖任何 WebSocket/SSE/内存队列。

## 10. 用户界面：CLI 与 TUI

### 10.1 统一应用接口

所有界面都通过 `AppFacade` 与 `QueryFacade` 访问宿主；不允许 UI 直接读写 repository。CLI 和 TUI 不共享临时状态，只共享数据库投影和事件游标。

```text
UI → AppFacade（commands，带 idempotency key）
UI ← QueryFacade（snapshots）+ EventStream（cursor + incremental events）
```

所有非交互命令支持 `--json`，返回带 `schemaVersion` 的稳定对象；错误使用稳定错误码与可读消息。交互式 TUI 只是同一命令集的另一种前端。

### 10.2 建议的命令面（v0）

```text
screwllum init
screwllum engagement create --file engagement.yaml
screwllum engagement show <id> --json
screwllum task create --engagement <id> --file task.yaml
screwllum task start <id>                    # 前台运行并附着 TUI
screwllum task status <id> [--json]
screwllum task pause|resume|stop <id>
screwllum task note <id> "..."              # 操作员提示
screwllum intents list <id> [--state ...] [--json]
screwllum workers list <id> [--json]
screwllum approvals list|show|approve|deny <id>
screwllum findings list|show|verify|reject <id>
screwllum evidence show <id> [--redacted]
screwllum report <taskId> --format md|json
screwllum events watch <taskId> --json      # NDJSON 事件流
screwllum config validate
```

`engagement.yaml` 与 `task.yaml` 分开：前者含授权、范围、排除项、有效时间、允许能力/风险级别、审批策略和预算上限；后者只含任务标题、要达成的目标和可选提示。Agent 工具集里不存在修改范围/审批策略的工具。

如果以后提供自然语言辅助起草范围或目标，它只能生成草稿和结构化预览；必须由操作员确认、生成授权版本后才进入数据库和调度，不能由模型静默推断授权。

### 10.3 TUI 信息架构

| 视图 | 内容 | 主要操作 |
|---|---|---|
| Overview | 任务状态、Goal、预算、时间、活跃 Worker/审批数、下一步 | 开始/暂停/恢复/停止、跳转其他视图 |
| Frontier | 意图按 ready/running/terminal 分组、依赖、来源与产出摘要 | 打开节点详情、结束单个 Worker、查看血缘 |
| Workers | 当前 Worker、最近工具动作、预算消耗、心跳/错误 | 终止/提示 Worker |
| Knowledge | 资产、事实、候选/已验证发现、证据引用 | 过滤、查看证据、验证/拒绝发现 |
| Approvals | 待审批动作、风险、目标、参数摘要、有效期 | 批准/拒绝 |
| Activity | 带游标的活动流，按任务/类型过滤 | 搜索、复制事件 ID |
| Report | 已有报告与生成按钮；显示“仅已验证项” | 生成 Markdown/JSON、导出 |

TUI 设计原则：颜色不是唯一信息通道；关键确认（拒绝/批准/停止/范围变更）必须进入明确的模态确认；终端失焦/断线后重连按游标补齐；所有关键操作都能用 CLI 完成。TUI 首版不内嵌自由形式的 MainAgent 聊天入口；需要自然语言“帮我看看进度”时可以作为可选插件后加，但必须调用同一套控制 API，并对范围/审批修改要求人工确认。

### 10.4 配置与秘密

- 配置文件只保存非秘密设置：数据目录、模型 provider/profile 引用、Worker 并发、预算默认值、沙箱运行时、报告输出目录、界面偏好。
- 密钥通过环境变量、系统密钥链或宿主秘密存储引用；写入日志和错误消息前统一脱敏。
- 启动时 `screwllum config validate` 校验所有插件 Config 和依赖服务；配置版本迁移可追踪。

## 11. 测试与评估策略

### 11.1 测试层次

| 层 | 内容 | 要求 |
|---|---|---|
| 领域单元测试 | 状态机合法/非法迁移、范围/IPv4-IPv6/CIDR、预算、去重键、证据规则 | 不依赖 Cordis/Pi/DB；快速、确定性 |
| 契约测试 | RPC 消息 schema、ToolDescriptor→ActionSpec、Cordis 插件导出/依赖、Config schema | 固定协议版本；CI 必跑 |
| 集成测试 | SQLite + Engine + 脚本化 Pi 适配器 + 假执行器；事务/租约/唤醒/审批 | 覆盖崩溃点、并发领取、重复消息、过期 token |
| 安全测试 | 越界目标、重定向/DNS 变化、提示注入样本、ANSI 注入、密钥泄漏、出口 canary | 关键负向测试必须通过；不以模型“表现好”代替 |
| TUI 测试 | reducer/状态投影单元测试、PTY 冒烟、快照 | TUI 不直接访问 DB；断线重连测试 |
| 端到端评估 | 本地授权靶场中的已知发现集；真实 Pi 模型 | 记录召回/精确率、证据可复现率、成本、人工介入次数；与单元测试分开 |

### 11.2 必须存在的验收场景

1. 未授权目标、重定向到范围外、解析到私网/元数据地址的动作被拒绝，且不产生执行器调用。
2. Worker 尝试调用不存在的 `verify_finding`/`prove_goal`/范围变更工具失败。
3. 两个并发领取者只有一个成功；被杀 Worker 的迟写被 fencing 拒绝。
4. 在工具结果已入库但 Worker 未完成时重启，恢复后不重复有副作用的动作，证据和事实仍可查。
5. 预算不足时不启动 Planner/Worker；预算耗尽后任务进入 closing，不超支。
6. 仅提交版本号匹配或纯文本断言的“发现”不能变成 verified；没有证据的报告导出被拒绝。
7. 同一任务的重复发现合并证据，不产生重复 Finding。
8. Cordis 插件卸载后不遗留计时器/子进程/监听器；UI 丢弃全部事件后重新同步仍显示正确状态。
9. 目标返回包含 prompt injection 文本的页面时，不改变范围、审批、工具权限或数据库写入。

## 12. 分阶段落地计划

| 阶段 | 范围 | 退出条件 |
|---|---|---|
| **M0 可行性与骨架**（本阶段已部分完成：依赖与接口调研） | 初始化 pnpm/TS 工程；Cordis composition root；首方插件骨架（含 `@screwllum/plugin-pi` → `screwPi`）；Pi 最小子进程会话；SQLite 连接与迁移；`screwllum --help` | 独立安装可启动；Cordis 插件生命周期测试通过；Engine 可通过 fake `screwPi` 插件运行契约测试；真实 Pi 插件能让子进程完成一次带 custom tool 的受限会话且 dispose 后无残留进程 |
| **M1 领域内核与策略** | Engagement/Task/Goal/Intent/Asset/Activity；SQLite repo；ScopeGuard；预算账本；ToolGateway 骨架；CLI `engagement/task status` | INV-01/02/05/06/07 的单元与集成测试通过；未授权动作在执行前被拒 |
| **M2 单 Worker 自主闭环** | Engine 调度；Planner 轮次；单 Worker；1 个只读、结构化的能力适配器；证据入库；Fact 写回；审批挂起/恢复；内置只读 HTTP 探测执行器（本地靶场） | 在本地靶场完成“任务创建→规划→执行→事实→目标证明”的闭环；崩溃恢复测试通过；零越界 |
| **M3 发现闭环与 TUI** | 候选 Finding、验证记录、报告 JSON/Markdown、CLI 全部关键命令、TUI 核心视图与审批、JSON 事件流 | 已验证发现 100% 绑定证据；TUI/CLI 状态一致；典型任务端到端人工可操作 |
| **M4 加固与扩展** | 多 Worker、独立 Verifier、覆盖前沿、更多能力、可选 daemon 后台模式、评估基准、插件分发 | 安全/恢复回归与评估结果达到指标；决定哪些高级规则值得引入 |

原则是先在 M1/M2 把不变量和恢复路径打牢，再增加 ARTEX 式的高级行为启发式；不要先堆 prompt、后补策略。

## 13. 风险、取舍与待确认问题

### 13.1 主要风险与缓解

| 风险 | 缓解 |
|---|---|
| Cordis 仍在演进，DSH 内置版本与 npm 最新版有差异 | 精确锁 4.2.1；只依赖公开 API；插件契约测试；升级走单独变更 |
| Pi SDK 版本和行为变化 | 封装 `screwPi` 适配层；锁 1.11.0；RPC 与领域模型隔离；升级前跑端到端评估 |
| 模型非确定性导致行为漂移 | 关键不变量代码化；prompt 版本化；脚本化适配器测试；真实模型评测与生产运行分离 |
| 过度依赖 prompt 导致复杂、脆弱 | 先少规则、硬约束；按失败样本增加规则并写回归测试 |
| 沙箱/出口实现成本高 | 从一开始把执行器与出口策略作为接口；真实环境必须启用；只在测试夹具允许无沙箱 |
| 安全工具本身带来高风险副作用 | 能力白名单、风险分级、人工审批、范围/出口双门、非破坏性默认 |
| 敏感证据/秘密存储 | 最小必要、脱敏显示、证据库访问控制、加密凭据、保留期策略 |
| 复杂度膨胀 | 领域不变量表 + ADR + 小步里程碑；任何新 gate 都必须对应一个失败案例和测试 |

### 13.2 需要操作员/产品确认的决策

1. **v0 能力边界**：是否只做被动侦察/只读 HTTP 与 TLS 检查？还是首版就包含授权的主动漏洞验证？建议首版只读 + 无副作用检查，主动验证进 M3/M4 并强制审批。
2. **执行环境**：设计不把 Docker/容器作为真实执行的必需运行环境；v0 采用内置的受限 `http_probe` 子进程，原生 Node 即可运行。更强的 OS 级隔离作为可选执行器插件后续评估；Dockerfile/Docker Compose 只作为最终可选的部署方式。
3. **TUI 运行模式**：v0 先前台 `screwllum task start`，退出即暂停（可恢复）；还是首版就要 daemon 后台运行？本文建议前者，接口按可嵌入设计。
4. **模型与预算默认值**：使用哪个 provider/模型、每任务 token/时间上限、Worker 默认并发数。
5. **数据保留**：证据/日志的默认保留期、是否允许本地明文凭据、报告导出是否自动脱敏。
6. **CLI 短别名**：产品名已定为 Screwllum，命令暂用 `screwllum`；是否提供 `scw`/`screw` 短别名待定。

## 附录 A：依赖与接口验证记录（2026-12-25）

| 包 | 版本 | 许可 | 入口/依赖 | 本地验证 |
|---|---|---|---|---|
| `@deepseek-ai/cordis` | 4.2.1（npm latest；DSH 0.3.0-rc.2 内置 4.2.0） | MIT | ESM；`lib/index.js`；运行时依赖 `@deepseek-ai/cosmokit ~1.10.1`、`@standard-schema/spec ^1.1.0`；loader/include 是可选 peer | `npm pack` 后独立安装（仅 3 个包）并在 Node 26.4.0 运行：Service 注入、`ctx.waterfall` 短路、`ctx.effect` 在 dispose 时清理均通过 |
| `@deepseek-ai/cordis-plugin-loader` | 1.2.1 | MIT | 可选，用于运行时加载插件树 | 已核对 API/README；v0 不引入 |
| `@deepseek-ai/cordis-plugin-include` | 1.2.1 | MIT | 可选，配置文件 include | 已核对；v0 不引入 |
| `@deepseek-ai/schemastery` | 3.20.1 | MIT | Cordis 的 Config 校验可用 Standard Schema | 已核对 npm 元数据；加入插件依赖 |
| `@earendil-works/pi-coding-agent` | 1.11.0 | MIT | ESM，Node >=22.19；SDK 导出 `createAgentSession`、`SessionManager`、`ToolDefinition` 等；仅由 `@screwllum/plugin-pi` 及其子进程入口依赖 | 已下载包并阅读 `docs/sdk.md` 与 `dist/core/sdk.d.ts`、`ToolDefinition`；未在本阶段启动真实模型会话 |

补充事实：

- Cordis 的服务名在同一个扁平命名空间。因此所有自有服务使用 `screw` 前缀，并在 `packages/host` 的 Cordis 集成入口中集中做 TypeScript module augmentation；领域契约包不依赖 Cordis。
- `ctx.plugin()` 返回 `Fiber & PromiseLike<Fiber>`；插件依赖缺失时 fiber 处于 `PENDING`，依赖恢复后重新加载；`fiber.dispose()` 会等待异步清理并递归卸载子插件。这让把调度器/子进程放进插件的生命周期变得可控。
- Cordis 的 `emit` 是同步观察、不等待结果；`parallel` 并发等待；`serial`/`bail` 有短路返回；`waterfall` 可包装或短路。事件分发模式是公开契约，必须为每个自有事件选定并记录，不能把策略决策塞进无意短路的监听器。
- Pi SDK 的 `noTools`、`tools`、`excludeTools`、`customTools` 足以构造显式工具白名单；默认资源发现与第三方 extension 有完整进程权限，所以必须自定义 resource loader 并禁用自动发现。Worker 只额外加载首方 inline gateway extension。
- 所有首方能力（含 Pi 运行时）统一通过 Cordis 插件挂载；`screwPi` 是 Pi 插件对外暴露的服务名。Cordis 插件系统是唯一的装配层；Pi 只加载首方 gateway extension，第三方扩展自动发现保持关闭。

## 附录 B：参考来源

- [ARTEX（RuoJi6 续作）](https://github.com/RuoJi6/ARTEX)、[README 系统技术架构](https://github.com/RuoJi6/ARTEX/blob/main/README.md)、[planner.go](https://github.com/RuoJi6/ARTEX/blob/main/agent/planner.go)、[worker.go](https://github.com/RuoJi6/ARTEX/blob/main/agent/worker.go)、[goals.go](https://github.com/RuoJi6/ARTEX/blob/main/agent/goals.go)
- [ARTEX（BaaRai 社区续作）](https://github.com/BaaRai/ARTEX)、[docs/ARCHITECTURE.md](https://github.com/BaaRai/ARTEX/blob/main/docs/ARCHITECTURE.md)、[server/engine.go](https://github.com/BaaRai/ARTEX/blob/main/server/engine.go)、[agent/promptcatalog.go](https://github.com/BaaRai/ARTEX/blob/main/agent/promptcatalog.go)
- [Cordis 入门](https://deepseek-harness.github.io/deepseek-harness/reference/cordis-primer)、[Cordis 教程](https://deepseek-harness.github.io/deepseek-harness/develop/cordis-tutorial/)、[Service API](https://deepseek-harness.github.io/deepseek-harness/reference/cordis-api/service)、[Fiber API](https://deepseek-harness.github.io/deepseek-harness/reference/cordis-api/fiber)、[Events API](https://deepseek-harness.github.io/deepseek-harness/reference/cordis-api/events)
- [`@deepseek-ai/cordis` on npm](https://www.npmjs.com/package/@deepseek-ai/cordis)、[Pi coding agent](https://github.com/earendil-works/pi)、[Pi SDK 文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)、[Pi Security 文档](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/security.md)
