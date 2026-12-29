# ![Screwllum · A local-first AI workspace for authorized security testing](docs/assets/banner-en.png)

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
  &nbsp; | &nbsp;
  <a href="#quick-start">Quick start</a> · <a href="docs/deployment.md">Deployment</a> · <a href="docs/architecture.md">Architecture</a> · <a href="https://github.com/a1ertx5s/screwllum/releases">Releases</a>
</p>

**Screwllum** lets you manage several authorized security assessments in a single conversation. Ask Pi Engine for an overview, or open a task to see how the Planner divided the work, what each Worker did, and which actions need your approval. Each task has its own budget, evidence and report history.

![Demo task with two active Workers. Worker 03 is waiting for approval to write an audit summary. The conversation on the right shows the same request.](docs/assets/task-detail.png)

<p align="center">
  Demo data &nbsp; · &nbsp; <a href="docs/assets/dashboard.png">Dashboard</a> &nbsp; · &nbsp; <a href="docs/assets/sessions.png">Multi-task session</a> &nbsp; · &nbsp; <a href="docs/assets/reports.png">Reports</a>
</p>

## Quick start

**On Windows**, download the [v0.1.3 Windows source ZIP](https://github.com/a1ertx5s/screwllum/releases/download/v0.1.3/screwllum-0.1.3-windows-source.zip) and follow the [Windows deployment guide](docs/windows.md). Extract the entire archive before launching the script.

You can also clone the repository and choose one of the options below. Run all commands from the repository root. The interface and the detailed guides are in Simplified Chinese.

```bash
git clone https://github.com/a1ertx5s/screwllum.git
cd screwllum
```

| Goal | Requirements | Default address |
| --- | --- | --- |
| [Try the demo](#local-demo) | Node.js ≥ 22.19, pnpm 10.32.1 | [127.0.0.1:5173](http://127.0.0.1:5173) |
| [Deploy the full workspace](#docker-compose) | Docker Engine, Docker Compose v2 | [127.0.0.1:3840](http://127.0.0.1:3840) |
| [Run from source](#run-from-source) | Windows, macOS or Linux, Node.js ≥ 22.19, pnpm 10.32.1 | [127.0.0.1:3840](http://127.0.0.1:3840) |

### Local demo

```bash
pnpm --dir screwllum-ui install --frozen-lockfile
pnpm --dir screwllum-ui dev
```

The demo uses MSW to simulate the API in your browser. It runs without a backend or an API key. If the default port is busy, use the address Vite prints in the terminal.

1. Open the [sample session](http://127.0.0.1:5173/#/sessions/nebula). Switch between the storefront assessment and the API review within the same conversation.
2. Open [task details](http://127.0.0.1:5173/#/tasks/TSK-2026-048). Select the Planner or a Worker to read its execution history. The request from Worker 03 also appears in the approval center.
3. Open [findings](http://127.0.0.1:5173/#/issues?status=candidate), review the supporting evidence and record your decision. Visit [reports](http://127.0.0.1:5173/#/reports/TSK-2026-048) to browse versions and download Markdown or JSON.

You can also try the [setup wizard](http://127.0.0.1:5173/?setup=1#/setup). Use fictional data and leave real credentials out of the demo.

> [!WARNING]
> The full workspace is for a single operator on a local machine. The web service has no authentication, user isolation or TLS. The Pi Bash tool has no OS sandbox. Keep the service on loopback and run tasks only in a trusted, isolated lab with explicit authorization. Read the [safety notes](#safety-and-privacy) before use.

### Docker Compose

```bash
docker compose up -d --build
docker compose ps
```

Once the container is healthy, open <http://127.0.0.1:3840> and [configure the models](#first-run). One container serves both the UI and API. The host does not need Node.js.

- Stop the service with `docker compose down` and restart it with `docker compose up -d`. The default volume, `screwllum-data`, is mounted at `/data`. **Adding `-v` to the stop command deletes the volume.**
- If port 3840 is busy, run `SCREWLLUM_PORT=3910 docker compose up -d --build` and open <http://127.0.0.1:3910>. See the [Compose guide](docs/deployment.md#2-docker-compose-部署) for other options.

### Run from source

**Windows** users can install Node.js and pnpm, then double-click [start-windows.cmd](start-windows.cmd). It checks the port, installs missing dependencies, builds both projects and starts the local service. Leave the terminal open and visit <http://127.0.0.1:3840> once the address appears. See the [Windows guide](docs/windows.md) for other ports and troubleshooting.

On macOS and Linux, use the following commands.

The backend and UI have separate dependencies and lockfiles. Use `build:live` to connect to the real API. The UI's default `build` command produces the demo.

```bash
pnpm install --frozen-lockfile
pnpm --dir screwllum-ui install --frozen-lockfile
pnpm build
pnpm --dir screwllum-ui build:live
node apps/server/dist/src/index.js --home "$HOME/.screwllum" --port 3840
```

Open <http://127.0.0.1:3840>. The server resolves `screwllum-ui/dist` relative to its working directory. If you start it elsewhere, pass the absolute path to the built UI with `--static-dir`.

## First run

1. Enter a provider name, protocol and trusted endpoint. The wizard supports OpenAI-compatible endpoints, OpenAI Responses, Anthropic Messages and Ollama. Leave the API key blank for a local gateway that requires no authentication.
2. Select **获取模型列表** to fetch models. The server sends the key you entered to that endpoint. If the provider does not support listing models, add a model ID manually.
3. Choose one model for all roles or assign separate models to Pi Engine, the Planner and Workers. Review the default budget per task (`workers=3`, `turns=15`, `calls=70`) and complete setup.

Use **系统设置** to replace a key, change model assignments or adjust task defaults later. See the [setup guide](docs/deployment.md#5-首次初始化) and [troubleshooting](docs/deployment.md#10-常见问题).

## Session auto-continue

Open **AI 会话** and look for **自动续跑** (auto-continue) to the left of Send. The switch defaults to off and is saved per session. Turning it on queues one reply if no task is running or wrapping up. Pi follows up when the engine pauses a task or a task ends, once all tasks have stopped running or wrapping up. Pausing a task yourself does not trigger a reply.

There is no round limit. Pi waits for task events between replies without repeatedly calling the model. **停止回复** (Stop reply) stops only the current reply. Turning off the switch cancels queued and active automatic replies. Replies you requested and background tasks continue. See [auto-continue behavior](docs/plans/frontend/api/auto-continue-integration.md).

## Storage and backups

The data directory defaults to `~/.screwllum`. Override it with `--home` or `SCREWLLUM_HOME`. Compose uses `/data` inside the container.

| Path | Contents |
| --- | --- |
| `screwllum.db` | SQLite database for sessions, tasks, authorizations, approvals, findings, knowledge and settings |
| `pi/models.json` | Provider settings and **plaintext API keys**, created with mode `0600` on macOS and Linux. Restrict access to the data directory on Windows |
| `chat/`, `artifacts/` | Conversation logs and uploaded attachments |
| `evidence/`, `reports/` | Evidence files keyed by SHA-256 and versioned reports |

Stop the service and back up the **entire data directory**. Copying a live `.db` file alone can omit pending writes and external files. Protect backups as sensitive data. See the [directory layout](docs/deployment.md#6-数据目录与模型配置) and [backup, recovery and upgrades](docs/deployment.md#8-备份恢复与升级).

## Safety and privacy

- Keep the host binding on `127.0.0.1`. Do not expose the web service directly to a LAN or the internet.
- The Host checks scope, time windows, risk and budgets. Automatic approval skips human confirmation. Pi Bash lacks a command allowlist, target argument filtering and network egress controls. Keep human review enabled and isolate the environment.
- Remote model providers receive relevant context. Check the provider's data handling terms. Keep production credentials out of the workspace and sensitive material out of Git.
- Confirm written authorization, scope and timing before a run. Review AI findings against the original evidence before including them in a report or sharing them. See the [full safety notes](docs/deployment.md#9-安全边界).

## Development and documentation

The Fastify [server](apps/server) serves the [React UI](screwllum-ui) and [Web API](packages/web-api). The [Host](packages/host) manages task lifecycles and approvals. The [Pi runtime](packages/plugin-pi) handles models and Workers. See the [CLI](apps/cli) and [YAML examples](examples) for the command-line interface.

Follow [Run from source](#run-from-source) to install dependencies and start the backend. In another terminal, run `pnpm --dir screwllum-ui dev:live`. Vite serves the UI on port `5174` and proxies API requests to port `3840`.

```bash
pnpm test
pnpm --dir screwllum-ui typecheck
pnpm --dir screwllum-ui test
pnpm --dir screwllum-ui api:check
```

Browser tests require Chrome. Run `pnpm --dir screwllum-ui test:e2e` for the demo and `pnpm --dir screwllum-ui test:live` for an isolated backend with simulated models. See the [frontend guide](screwllum-ui/README.md).

- [Architecture and runtime](docs/architecture.md) · [Deployment and operations](docs/deployment.md)
- [OpenAPI contract](docs/plans/frontend/api/openapi.auto-continue.yaml) · [Model configuration API](docs/plans/frontend/api/model-setup-integration.md) · [Frontend changelog](docs/plans/frontend/CHANGELOG.md)
- [TSecBench unattended CLI container](docs/tsecbench/README.md)
- [Screwllum v0.1.3](https://github.com/a1ertx5s/screwllum/releases/tag/v0.1.3) uses draft Web API `0.10.0-auto-continue.1` with 95 operations. The application and API contract have independent version numbers.

## License

[Apache License 2.0](LICENSE)
