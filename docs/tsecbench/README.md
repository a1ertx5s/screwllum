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
  -t screwllum-tsecbench:0.1.1-amd64-max .

docker save screwllum-tsecbench:0.1.1-amd64-max \
  | gzip -c > screwllum-tsecbench-linux-amd64-max-budget.tar.gz
```

不要在一次 `docker save` 中传入多个标签。否则 OCI `index.json` 会有多个镜像引用，Skopeo 在初始化源时会报：

```text
more than one image in oci, choose an image
```

可用 Skopeo 验证导出包（不指定标签应能直接读取）：

```bash
gunzip -c screwllum-tsecbench-linux-amd64-max-budget.tar.gz > /tmp/tsecbench-image.tar
skopeo inspect oci-archive:/tmp/tsecbench-image.tar > /dev/null
```

## 运行

镜像启动时会：

1. 根据模型相关环境变量写入 `/data/pi/models.json`（权限 `0600`），并设置进程环境中的模型选择器。由于 Pi Worker 使用清理后的最小环境变量，模型 API key 必须写入该容器内配置文件供模型调用使用；它不进入镜像层，也不会放进 Operator 提示词。
2. 首轮把 `Tsecbench.md` 作为附件传给 Operator 会话，同时在提示词中给出镜像内固定路径；后续恢复周期也可以直接用 `file_read` 读取该路径。
3. 把真实 `BENCHMARK_BASE_URL` 和 `BENCHMARK_TOKEN` 加入首轮 Operator 提示词，并要求它先做 VPN 联通预检、读取题目列表、然后为每道题创建 Task 并调度 Worker。启动脚本生成的 CLI 日志会对 `BENCHMARK_TOKEN` 和 `MODEL_API_KEY` 的明文输出做脱敏替换。
4. 启动 `screwllum chat --autonomous --self-approve`，让 Operator 在无交互模式下运行。每轮 autonomous loop 结束后，启动脚本会再次查询 TSecBench 题目完成情况；仍有未完成题目时自动 `--continue` 进入下一轮，全部 `is_completed=true` 或平台返回任务结束时退出。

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

Pi 的 Worker 子进程只继承最小运行环境，**不会继承 `BENCHMARK_TOKEN` 或 `BENCHMARK_BASE_URL`**。因此启动脚本会告诉 Operator：

- Operator 自己使用这两个真实值完成只读的挑战列表读取和规划；
- 每个 Task 都必须通过 `localPaths` 附上凭据文件和指南，并告诉 Worker 先 `source ./tsecbench-task.env`，否则 Worker 无法调用 `start`、`submit`、`close` 等 POST 接口。

为了便于传递，启动脚本还会生成 `/data/tsecbench-task.env`，内容是可供 Bash `source` 的 `BENCHMARK_BASE_URL` / `BENCHMARK_TOKEN` 导出语句。首轮提示词会指示 Operator 在创建每个 Task 时通过 `localPaths` 附加：

- `/app/docs/tsecbench/Tsecbench.md`：完整平台说明；
- `/data/tsecbench-task.env`：Worker 可直接 `source` 的平台凭据文件。

这两个文件只会在本地容器和该会话 Task 中存在，不会发往外部目标。`BENCHMARK_TOKEN` 会进入 Operator 提示词、Task 附件和 Worker 上下文；`MODEL_API_KEY` 不进入提示词。请按敏感凭据处理评测容器、数据目录和日志（CLI 输出已对这两个变量做明文脱敏，但会话数据库和数据卷中仍可能保存原始值）。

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
