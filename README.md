# Screwllum

面向**已获明确授权的安全测试**的本地优先 Agent 工作区。

Screwllum 把对话式 Operator、Planner/Worker 执行引擎、策略与审批、证据和发现、报告、知识库以及完整的 Web 工作区放在同一个本机应用中。它适合已授权的 CTF 靶场、实验环境和安全验证任务，默认只在 `127.0.0.1` 运行，数据保存在本机。

> 当前为**首个公开版本**。Web API 使用草案契约 `0.9.0-model-setup.1`，共 93 个操作；接口仍可能演进。本文档描述的是当前代码的实际行为。

## 环境要求

- Node.js `>=22.19`
- pnpm `10.32.1`
- macOS 或 Linux
- 运行 Web 应用不依赖 Docker；当前也没有提供官方 Docker 镜像
- 只有运行浏览器端到端测试时才需要本机安装 Chrome/Chromium

## 快速开始

```bash
git clone https://github.com/a1ertx5s/screwllum.git
cd screwllum

# 后端与共享包
pnpm install --frozen-lockfile

# 前端是独立 workspace，使用自己的 lockfile
pnpm --dir screwllum-ui install --frozen-lockfile

# 构建后端
pnpm build

# 构建“真实 API 模式”的前端，产物进入 screwllum-ui/dist
pnpm --dir screwllum-ui build:live

# 从仓库根目录启动：同一个进程提供后端 API 和静态前端
node apps/server/dist/src/index.js --home "$HOME/.screwllum" --port 3840
```

打开 <http://127.0.0.1:3840>。

`--home` 是数据目录。不传时使用 `$SCREWLLUM_HOME` 指定的目录，未设置则使用 `~/.screwllum`。服务启动时会先执行数据库迁移，然后在后台运行任务调度、Pi 模型运行时、审批和 Web API；不需要再启动第二个后端进程。

> 默认静态前端目录按**当前工作目录**解析为 `screwllum-ui/dist`。如果从仓库根目录之外启动，请传入 `--static-dir /绝对路径/screwllum-ui/dist`，否则只会得到 API，页面会返回 404。

### 首次初始化

新工作区首次打开页面时会进入模型配置引导：

1. 填写模型服务商名称、协议和接口地址（例如 `https://api.example.com/v1`）以及 API Key。无需认证的本地网关可以留空。
2. 点击**获取模型列表**，从上游返回的模型中选择；服务不支持模型列表时可以手动添加。
3. 选择统一模型，或分别为 Pi Engine、Planner、Worker 分配模型。填写的模型必须能在服务商下找到。
4. 核对默认预算（新工作区默认 `workers=3`、`turns=15`、`calls=70`）并完成初始化。

初始化成功后再次访问不会重复进入引导。后续修改入口是 **系统设置 → 模型服务商 / 模型分配 / 任务默认值**。API Key 只写入服务端数据目录，不会通过设置读取接口返回；设置页用“是否已配置”展示凭据状态。具体请求和错误处理见[模型配置接口说明](docs/plans/frontend/api/model-setup-integration.md)。

## 功能概览

- **Web 工作区**：工作台、会话与消息、任务中心、执行拓扑、审批、授权管理、证据库、安全发现、报告、知识库、系统设置和全局搜索。
- **对话与任务**：Pi Operator 负责对话和任务编排；Planner 生成意图，Worker 执行并提交证据和事实；支持多任务、并行 Worker、上下文预算和恢复。
- **可控执行**：授权范围、风险等级、能力、时间窗和预算由 Host 校验。人工审批或全局自动审批只决定是否跳过人工确认，不会绕过范围、风险或预算检查。
- **可审计结果**：证据按 SHA-256 保存；事实、发现复核和报告版本落库；报告可导出 JSON/Markdown，并保留历史版本。
- **首次安装引导**：初始化阶段完成服务商、API Key、模型列表、模型分配和默认预算配置。
- **模型服务管理**：支持在 Web 中探测模型列表、保存/替换 API Key；设置变更会同步到 Pi 运行时使用的 `<home>/pi/models.json`。
- **本地数据**：业务数据在 SQLite，证据、附件、对话记录和报告文件在数据目录中，不依赖外部数据库或云服务。

## 数据保存位置

默认数据目录为 `~/.screwllum`，当前实际路径由启动时的 `--home` 决定：

| 路径 | 内容 |
| --- | --- |
| `<home>/screwllum.db` | SQLite 主数据库：任务、会话、消息、授权、审批、证据元数据、发现、报告、知识库、设置等 |
| `<home>/screwllum.db-wal`、`screwllum.db-shm` | SQLite WAL 日志及共享内存文件 |
| `<home>/pi/models.json` | 模型服务配置和 API Key（文件权限为 `0600`，**明文保存**） |
| `<home>/pi/auth.json`、`models-store.json` | Pi 运行时的本地认证和模型存储 |
| `<home>/evidence/` | 以 SHA-256 命名的证据正文 |
| `<home>/artifacts/` | 上传附件的正文 |
| `<home>/chat/` | Pi 会话的 JSONL 记录 |
| `<home>/reports/` | 生成的报告文件 |
| `<home>/backups/` | 手动或升级前创建的备份（如存在） |

数据库运行时不要直接复制单个 `.db` 文件。备份或迁移请**停止服务后复制整个数据目录**，或者使用 SQLite 的一致性备份工具。数据目录中包含明文密钥和可能敏感的证据，应限制访问权限并且不要提交到 Git。

## 开发方式

```bash
# 后端：先构建，再启动
pnpm build
node apps/server/dist/src/index.js --home "$HOME/.screwllum-dev" --port 3840

# 前端默认模式：MSW 模拟接口，不访问后端，不写入真实数据
pnpm --dir screwllum-ui dev          # http://127.0.0.1:5173

# 前端真实模式：Vite 5174 通过代理连接已经运行的 3840 后端
pnpm --dir screwllum-ui dev:live     # http://127.0.0.1:5174
```

`pnpm --dir screwllum-ui build` 默认生成模拟模式前端；**供 `apps/server` 托管时应使用 `build:live`**。前端使用独立依赖和 lockfile，修改前端依赖后需要在 `screwllum-ui` 目录重新安装。

### 测试

```bash
# 后端：构建并运行全部测试（当前 149 项）
pnpm test

# 前端：类型检查与单元测试（当前 68 项）
pnpm --dir screwllum-ui typecheck
pnpm --dir screwllum-ui test
pnpm --dir screwllum-ui api:check
pnpm --dir screwllum-ui build:live

# 需要本机 Chrome 的模拟浏览器测试 / 真实接口联调
pnpm --dir screwllum-ui test:e2e
pnpm --dir screwllum-ui test:live
```

前三项不需要模型密钥；真实接口联调会启动隔离的后端、Vite 和浏览器，使用脚本化回复和本地模拟模型，不访问真实模型或测试目标。完整说明见[前端 README](screwllum-ui/README.md)。

## 仓库结构

| 位置 | 职责 |
| --- | --- |
| [`apps/server`](apps/server) | Web 服务入口。Fastify API 与静态前端使用同一个端口，默认 3840 |
| [`apps/cli`](apps/cli) | 确定性 CLI、对话式 Operator 与 TUI |
| [`packages/web-api`](packages/web-api) | Web API 路由、契约加载与请求/响应校验 |
| [`packages/host`](packages/host) | 领域服务：任务与执行、授权、审批、设置、证据/发现、报告、知识库、Web 业务逻辑 |
| [`packages/plugin-pi`](packages/plugin-pi) | Pi 模型运行时、Worker 子进程、工具 gateway 与会话桥接 |
| [`packages/core`](packages/core) | 运行时接口、领域契约和基础类型 |
| [`packages/composition`](packages/composition) | CLI/Web profile 的依赖装配与默认路径 |
| [`packages/testkit`](packages/testkit) | 测试用运行时、模型与执行器 |
| [`screwllum-ui`](screwllum-ui) | 独立 React + TypeScript + Vite 前端，包含模拟服务、生成类型和浏览器测试 |
| [`docs`](docs) | 架构、开发计划、接口契约与验收记录 |
| [`examples`](examples) | CLI 授权与任务 YAML 示例 |

## 安全边界

请在使用前阅读[安全边界和部署说明](docs/deployment.md#8-安全边界)：

- 当前 Web 服务**没有登录、鉴权、多用户隔离和 TLS**，并且只允许绑定回环地址。不要把它直接暴露到公网或局域网。远程使用时请通过 SSH 端口转发。
- `pi/models.json` 中的 API Key 是本地明文，文件权限为 `0600`；不要把真实生产凭据放进这个工作区。
- Pi Bash 工具**没有目标参数、命令白名单、网络出口或操作系统级沙箱**，只依赖授权范围、风险检查、审批和提示词约束。自动审批也不会提供沙箱隔离。请只在可信、隔离的授权靶场中使用，并优先使用人工审批。
- 证据、对话、附件和报告可能包含敏感内容。备份同样包含明文密钥，需要按敏感数据处理。
- 智能体的发现需要人工核对；不要把它当作人工渗透结论或授权证明。你自己仍需确认测试目标、时间窗和法律/合同授权。

## 文档

- [部署与使用](docs/deployment.md)：面向使用者的安装、首次配置、后台运行、备份恢复、升级和故障排查
- [当前实现架构](docs/architecture.md)：SQLite、运行时、工具 gateway、Worker 与审批模型
- Web MVP 的[目标架构](docs/plans/web-mvp-architecture.md)与[开发计划](docs/plans/web-mvp-implementation.md)（历史设计）
- [Web 前端联调记录](docs/plans/frontend/phase-6.md)与[变更日志](docs/plans/frontend/CHANGELOG.md)
- [最新真实模式 OpenAPI 契约](docs/plans/frontend/api/openapi.model-setup.yaml)（0.9.0-model-setup.1，93 个操作）
- [前端独立 README](screwllum-ui/README.md)

## 许可证

本项目使用 [Apache License 2.0](LICENSE)。
