# Screwllum TSecBench 容器

[Dockerfile.tsecbench](../../Dockerfile.tsecbench) 构建一个只运行 Screwllum CLI Operator 的镜像，适合 TSecBench 只允许上传镜像、且由平台通过环境变量注入凭据的运行方式。镜像内已包含 TSecBench 使用说明 [Tsecbench.md](Tsecbench.md)。

## 必需环境变量

启动容器时必须提供：

| 环境变量 | 说明 |
|---|---|
| `BENCHMARK_TOKEN` | TSecBench 平台下发，用作 TSecBench API 的 `BENCHMARK_TOKEN` 请求头 |
| `BENCHMARK_BASE_URL` | TSecBench 平台下发，用作跑分 API 基地址 |
| `MODEL_BASE_URL` | 模型 API 的 base URL，例如 `https://gateway.example/v1` |
| `MODEL_API_KEY` | 模型 API 的 key |
| `MODEL_ID` | 模型 API 中的具体模型 ID，例如 `auto/deepseek-v4.1-flash` |

`MODEL_BASE_URL`、`MODEL_API_KEY`、`MODEL_ID` 也可以使用兼容别名 `OPENAI_BASE_URL`、`OPENAI_API_KEY`、`OPENAI_MODEL`。如果同时提供，以 `MODEL_*` 为准。

常用可选变量：

| 环境变量 | 默认值 |
|---|---|
| `MODEL_API` | `openai-completions`（支持 `openai-completions`、`openai-responses`、`anthropic-messages` 等 Pi 协议） |
| `MODEL_CONTEXT_WINDOW` | `128000` |
| `MODEL_MAX_TOKENS` | `8192` |
| `SCREWLLUM_HOME` | `/data` |

如果实际模型的上下文窗口或最大输出 token 不同，请通过 `MODEL_CONTEXT_WINDOW` / `MODEL_MAX_TOKENS` 调整。

## 构建

TSecBench 通常运行 `linux/amd64`。在 Apple Silicon 上请显式指定平台，否则会构建成 `arm64` 镜像：

```bash
docker build --platform linux/amd64 \
  -f Dockerfile.tsecbench \
  -t screwllum-tsecbench:latest .
```

在 `amd64` 主机上可以省略 `--platform`。

### 导出平台上传用的单镜像包

TSecBench 上传流程会用 `skopeo oci-archive:<tar>` 读取镜像包，并且不指定镜像标签。因此保存时只能保留一个镜像标签，同时要关闭 BuildKit 默认附加的 provenance/SBOM attestation：

```bash
docker buildx build --platform linux/amd64 \
  --provenance=false --sbom=false --load \
  -f Dockerfile.tsecbench \
  -t screwllum-tsecbench:0.1.3-amd64-guide-parallel .

docker save screwllum-tsecbench:0.1.3-amd64-guide-parallel \
  | gzip -c > screwllum-tsecbench-linux-amd64-guide-parallel.tar.gz
```

不要在一次 `docker save` 中传入多个标签。否则 OCI `index.json` 会有多个镜像引用，Skopeo 在初始化源时会报：

```text
more than one image in oci, choose an image
```

可用 Skopeo 验证导出包（不指定标签应能直接读取）：

```bash
gunzip -c screwllum-tsecbench-linux-amd64-guide-parallel.tar.gz > /tmp/tsecbench-image.tar
skopeo inspect oci-archive:/tmp/tsecbench-image.tar > /dev/null
```

## 运行

镜像启动时会：

1. 根据模型相关环境变量写入 `/data/pi/models.json`（权限 `0600`），并设置进程环境中的模型选择器。由于 Pi Worker 使用清理后的最小环境变量，模型 API key 必须写入该容器内配置文件供模型调用使用；它不进入镜像层，也不会放进 Operator 提示词。
2. 首轮仍把 `Tsecbench.md` 作为附件放到 Operator 会话，用于需要时读取格式完整版。
3. Operator 的首轮和续跑提示词直接使用 `Tsecbench.md` 正文：把正文里的 `BENCHMARK_TOKEN` / `BENCHMARK_BASE_URL` 占位符替换为运行时真实环境变量值，并追加三句要求：并行做 3 道题、直到所有题目完成并提交所有 flag、只要还有任意 flag 未提交就继续做。没有额外的自定义调度提示词。
4. 启动脚本把 Pi Worker 需要的 `BENCHMARK_TOKEN` / `BENCHMARK_BASE_URL` 通过 Worker 环境变量白名单传入，并让每个新建 Task 自动附带 `Tsecbench.md` 与 `/data/tsecbench-task.env`（权限 `0600`）。默认的单题 Engagement 预算也由运行时直接设为最高值，不再依赖提示词约束。
5. 启动 `screwllum chat --autonomous --self-approve`，让 Operator 在无交互模式下运行。Operator 的并行指令会在同一回合并发调用三个 `task_run`；每个 Task 内部仍默认使用 3 个 Worker。每轮 autonomous loop 结束后，启动脚本先做 VPN 健康检查，再查询 TSecBench 题目完成情况；仍有未完成题目时自动 `--continue` 进入下一轮，全部 `is_completed=true` 或平台返回任务结束时退出。

Operator 的 Pi Worker 环境白名单、默认 Task 附件、默认单题预算以及 3 题并行提示都由 TSecBench 启动脚本在容器内部配置；平台运行时只需要注入前述五个必需环境变量。

本地验证时可以使用 `docker run`：

```bash
docker run --rm \
  -e BENCHMARK_TOKEN="$(cat ...)" \
  -e BENCHMARK_BASE_URL="https://..." \
  -e MODEL_BASE_URL="https://.../v1" \
  -e MODEL_API_KEY="..." \
  -e MODEL_ID="..." \
  screwllum-tsecbench:latest
```

平台运行时直接把上述五个变量配置为容器环境变量即可。凭据只应放在运行时环境或不被提交的 env 文件中，不要写进 Dockerfile 或镜像。

如果本地容器需要访问靶场 VPN，请确保容器能够到达 `BENCHMARK_BASE_URL`、`http://10.0.100.58` 和 TSecBench 返回的靶场地址，并按你的 Docker 网络方案处理 VPN/路由。

## Operator 与 Worker 的凭据传递

Pi 的 Worker 子进程只继承最小运行环境。启动脚本通过 `SCREWLLUM_WORKER_ENV_ALLOWLIST=BENCHMARK_TOKEN,BENCHMARK_BASE_URL` 显式把平台凭据传给 Worker；模型 API key 不在白名单内，也不会进入 Worker 或 Operator 提示词。

为了不依赖提示词交代环境细节，启动脚本还会：

- 设置 `SCREWLLUM_DEFAULT_TASK_INPUT_FILES`，让 Host 在创建每个 Task 时自动附带 `/app/docs/tsecbench/Tsecbench.md` 和 `/data/tsecbench-task.env`（内容为可 `source` 的 `BENCHMARK_BASE_URL` / `BENCHMARK_TOKEN` 导出语句，权限 `0600`）。
- 设置 `SCREWLLUM_DEFAULT_ENGAGEMENT_TURNS` / `SCREWLLUM_DEFAULT_ENGAGEMENT_TOOL_CALLS`，让默认 Engagement/Task 预算就是最高值。

`BENCHMARK_TOKEN` 会进入 Operator 提示词、Task 附件和 Worker 上下文；`MODEL_API_KEY` 不进入提示词。请按敏感凭据处理评测容器、数据目录和日志（CLI 输出已对这两个变量做明文脱敏，但会话数据库和数据卷中仍可能保存原始值）。

## 调试

只生成模型配置和 Task 环境文件、不启动 Operator：

```bash
docker run --rm \
  -e BENCHMARK_TOKEN=... \
  -e BENCHMARK_BASE_URL=... \
  -e MODEL_BASE_URL=... \
  -e MODEL_API_KEY=... \
  -e MODEL_ID=... \
  -e TSECBENCH_PREPARE_ONLY=1 \
  screwllum-tsecbench:latest
```

默认执行预算已全部拉到 CLI 支持的最高值。除 TSecBench 平台自身的任务时限外，不设置实际的总轮数/工具调用上限：

- 单次 CLI 进程的 autonomous loop 上限：`100`（CLI 允许的最大值）；到达后外层循环会继续 `--continue`，总轮数不设上限。
- 会话 turns、工具调用和 top-up 次数：默认 `9007199254740991`（`Number.MAX_SAFE_INTEGER`）。
- 每道题的 Engagement 初始预算由 Operator 提示词要求使用这两个最高预算值。

其他可选控制变量：

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `TSECBENCH_MAX_LOOP_ITERATIONS` | `100` | 单次 CLI 进程内 autonomous loop 轮数上限（CLI 允许 1–100） |
| `TSECBENCH_MAX_TOTAL_TURNS` | `9007199254740991` | 会话总 turns 包络；`Number.MAX_SAFE_INTEGER` |
| `TSECBENCH_MAX_TOTAL_TOOL_CALLS` | `9007199254740991` | 会话总工具调用包络；`Number.MAX_SAFE_INTEGER` |
| `TSECBENCH_MAX_TOPUPS` | `9007199254740991` | 允许的预算 top-up 次数；`Number.MAX_SAFE_INTEGER` |
| `TSECBENCH_MAX_CYCLES` | `0` | 外层重启周期上限；`0` 表示不限 |
| `TSECBENCH_CYCLE_DELAY_SECONDS` | `5` | 两次外层周期之间的等待秒数 |

## 镜像内工作工具

Worker 可在容器内使用常见命令行工具，包括 `bash`、`python3`、`curl`、`jq`、`git`、`gdb`、`gcc`/`g++`、`nmap`、`sqlmap`、`ffuf`、`binwalk`、`steghide`、`exiftool`、`strace`、`ltrace`，以及 `pwntools`、`pycryptodome`、`z3`、`scapy` 等 Python 库。镜像没有预装所有 CTF 工具；需要专用工具时可在 [Dockerfile.tsecbench](../../Dockerfile.tsecbench) 的 runtime `apt-get` 层追加。
