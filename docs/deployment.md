# Screwllum 部署与使用指南

[项目 README](../README.md) · [当前实现架构](architecture.md) · [前端说明](../screwllum-ui/README.md)

本文面向第一次在 Docker 或本机 Node.js 环境部署 Screwllum 的使用者，覆盖容器部署、安装、首次配置、数据位置、后台运行、备份升级和常见问题。

Screwllum 当前是**单用户、本地运行**的应用：没有内置账号体系，也没有公网服务所需的认证和租户隔离。本机方式只监听回环地址；Docker Compose 方式只把端口发布到宿主机的回环地址。容器内部需要监听通配地址才能通过 Docker 端口映射访问，这不需要你进入容器，也不会自动把服务暴露到局域网。

## 1. 系统要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Docker 方式由 Docker Engine 支持；本机方式支持 macOS 或 Linux，另提供 [Windows 原生启动试用](#windows) |
| Docker | Docker 方式：Docker Engine 与 Docker Compose v2；当前 Release 提供本地构建，不依赖预构建镜像 |
| Node.js | 本机方式：`>=22.19`；Docker 方式不需要 |
| pnpm | 本机方式：`10.32.1`；Docker 方式不需要 |
| 浏览器 | 支持 ES2022、EventSource 的现代浏览器 |
| 需要测试功能时 | Chrome 或 Chromium（仅浏览器端到端测试） |

使用本机方式时先确认版本：

```bash
node --version    # 应为 v22.19.0 或更新
pnpm --version    # 应为 10.32.1
```

如果 Node.js 已安装但没有 pnpm，可通过 Corepack 激活项目锁定的版本：

```bash
corepack enable
corepack prepare pnpm@10.32.1 --activate
```

## 2. Docker Compose 部署

仓库提供 [Dockerfile](../Dockerfile)、[docker-compose.yml](../docker-compose.yml) 和 [.dockerignore](../.dockerignore)。Compose 会从当前源码构建本地镜像 `screwllum:0.1.2`；后端 API 与前端由同一个容器进程提供。Docker 会把容器端口转发到宿主机，因此你直接在宿主浏览器访问，不需要进入容器。

### 2.1 启动与访问

确认 Docker 可用：

```bash
docker --version
docker compose version
```

在仓库根目录启动：

```bash
git clone https://github.com/a1ertx5s/screwllum.git
cd screwllum
docker compose up -d --build
```

默认映射为宿主机 `127.0.0.1:3840 → 容器 3840`。等待容器健康后打开 <http://127.0.0.1:3840>，首次访问按[第 5 节](#5-首次初始化)配置模型。

```bash
docker compose ps                   # 容器和健康状态
docker compose logs -f screwllum    # 查看日志
docker compose down                 # 停止并移除容器，保留数据卷
docker compose up -d                # 再次启动
```

- 如果宿主机 3840 已被占用，可改用其他宿主机端口：

  ```bash
  SCREWLLUM_PORT=3910 docker compose up -d
  ```

  然后打开 <http://127.0.0.1:3910>。容器内端口仍为 3840。
- 容器已经在镜像内显式允许绑定 `0.0.0.0`，这是 Docker 端口映射所必需的；**宿主机侧只绑定 `127.0.0.1`**。不要把 `docker-compose.yml` 的端口改成 `"3840:3840"`，否则没有登录鉴权的 Web 服务会直接监听所有宿主机网卡。
- 服务运行在容器内，`docker compose down` 后数据仍在命名卷中；`docker compose down -v` 才会删除数据卷。迁移或删除前请先按[第 2.2 节](#22-数据卷与备份)备份。

### 2.2 数据卷与备份

Compose 默认把命名卷 `screwllum-data` 挂载到容器内的 `/data`，用于保存 SQLite 数据库、`pi/models.json`、证据、附件、聊天记录和报告。这个路径等同于本机方式的 `<home>` 目录。

停止服务后备份整个卷：

```bash
docker compose stop
docker run --rm --user root \
  -v screwllum-data:/data:ro \
  -v "$PWD":/backup \
  screwllum:0.1.2 \
  tar -czf /backup/screwllum-data-$(date +%F).tar.gz -C /data .
docker compose start
```

如果以 `SCREWLLUM_VOLUME` 使用了其他卷名，请替换命令中的 `screwllum-data`。上面的备份容器以 root 读取卷，因此生成的 tar 文件在部分 Linux 主机上可能属于 root；必要时执行 `sudo chown "$(id -u):$(id -g)" screwllum-data-*.tar.gz`。备份包含明文模型密钥和可能的敏感证据，请限制访问权限。

需要恢复时，先停止并替换数据卷（会删除当前卷数据）：

```bash
docker compose down
docker volume rm screwllum-data
docker run --rm --user root \
  -v screwllum-data:/data \
  -v "$PWD":/backup \
  screwllum:0.1.2 \
  tar -xzf /backup/screwllum-data-YYYY-MM-DD.tar.gz -C /data
docker compose up -d
```

恢复前确认当前卷数据已不再需要，并确认使用了正确的卷名。镜像运行用户是 `node`，恢复出来的文件归属和权限由备份内容决定。

### 2.3 升级代码

升级前先备份。Compose 会保留 `/data` 卷，重新构建并替换容器：

```bash
git pull --ff-only
docker compose up -d --build
```

启动时会自动执行数据库迁移。当前没有独立的自动降级流程；如果数据库迁移后需要回退代码，请同时恢复升级前的备份。

### 2.4 Compose 变量与镜像工具

- `SCREWLLUM_PORT`：宿主机发布端口，默认 `3840`；必须保持绑定在 `127.0.0.1`。
- `SCREWLLUM_VOLUME`：数据卷名称，默认 `screwllum-data`。使用其他名称时，备份和恢复命令也要同步替换。
- 模型由 Web 首次初始化或“系统设置”决定。确实需要显式覆盖时，可编辑 `docker-compose.yml` 的 `environment`，取消 `SCREWLLUM_MODEL` 注释并填写 `provider/model`。
- 镜像内包含 Node.js、Pi 运行时以及 `bash`、`curl`、`dnsutils`、`file`、`git`、`iproute2`、`jq`、`netcat`、`openssl`、`procps`、`python3`、`ripgrep`、`xxd` 等常用命令。它不是完整的安全工具箱；需要更多工具时扩展 [Dockerfile](../Dockerfile) 并重新构建。

## 3. 安装与构建（本机 Node.js）

<a id="windows"></a>

### Windows 原生启动（试用）

安装 Node.js 22.19 或更新版本和 pnpm 10.32.1。将项目解压到当前用户可写的本地目录，双击 [start-windows.cmd](../start-windows.cmd)，也可以在 PowerShell 里从仓库根目录启动。

```powershell
.\start-windows.cmd
```

脚本会切换到仓库根目录，检查 Node.js 和端口。首次缺少编译工具时会按两个锁文件安装依赖，需要能访问包仓库。每次启动都会构建前后端，网页和接口共用同一个回环端口。等终端出现 `Screwllum Web API listening`，再访问 <http://127.0.0.1:3840>。保持窗口打开，用 Ctrl+C 停止。

默认数据目录是 `%USERPROFILE%\.screwllum`。如需改用其他端口或目录，在同一个 PowerShell 窗口设置变量。更改数据目录会切换工作区。已有数据请沿用原目录。

```powershell
$env:SCREWLLUM_PORT = '3910'
$env:SCREWLLUM_HOME = Join-Path $HOME 'Screwllum 数据'
.\start-windows.cmd
```

上例使用 <http://127.0.0.1:3910>。切换分支或升级依赖后，可先执行 `pnpm.cmd install --frozen-lockfile` 和 `pnpm.cmd --dir screwllum-ui install --frozen-lockfile`。

**首次初始化的排查步骤**

1. 保存时若失去连接，请保留填写页面。另开标签访问同一地址的 [初始化状态](http://127.0.0.1:3840/api/setup/status)，自定义端口时同步修改地址。确认服务窗口仍在运行。恢复服务后点“重新检查”，这一步只读取状态。
2. `needsSetup` 为 `false` 时可进入工作区，在系统设置中核对分配。为 `true` 时，检查保留的表单，确认后再提交。页面不会自动重发 API Key。
3. `MODEL_CONFIG_BUSY` 表示文件被占用或无法替换。关闭占用 `pi\models.json` 的程序，确认当前用户有权写入目录。遇到 `MODEL_CONFIG_IO` 请检查磁盘空间、目录权限和 JSON 格式。先备份原文件，避免丢失已保存的凭据。排查时不要分享请求体、模型配置文件或 API Key。
4. 开发模式的 `dev:live` 需要另有后端进程运行。使用启动脚本时只需访问它显示的地址。

**隔离自测** 在完成构建后从仓库根目录执行以下命令。浏览器测试使用临时目录和随机本机端口，覆盖三模型分配、服务中断、恢复与重启。Windows 默认使用 Edge，也可以先设置 `$env:PW_CHANNEL = 'chrome'`。测试不会调用远端模型。

```powershell
node --test packages/host/dist/test/model-config-file.test.js packages/web-api/dist/test/onboarding.test.js
node --test screwllum-ui/tests/native-setup.mjs
```

### macOS 和 Linux

从仓库根目录执行。前端 `screwllum-ui` 有独立的 `pnpm-lock.yaml`，所以需要单独安装它的依赖。

```bash
git clone https://github.com/a1ertx5s/screwllum.git
cd screwllum

# 后端和共享包
pnpm install --frozen-lockfile

# 前端独立 workspace
pnpm --dir screwllum-ui install --frozen-lockfile

# 构建后端
pnpm build

# 构建真实 API 模式前端，产物在 screwllum-ui/dist
pnpm --dir screwllum-ui build:live
```

确认产物存在：

```bash
test -f apps/server/dist/src/index.js && echo "backend ok"
test -f screwllum-ui/dist/index.html && echo "frontend ok"
```

说明：

- `pnpm build` 构建后端 TypeScript；启动 Web 服务前必须先执行。
- `pnpm --dir screwllum-ui build` 默认会生成使用 MSW 模拟接口的前端，**不是**供真实后端托管的版本。
- 供 `apps/server` 托管时使用 `build:live`。前端静态资源不需要单独的文件服务器。
- 当前安装不需要模型密钥，模型配置在首次打开页面后完成。

可选安装检查：

```bash
pnpm test                              # 后端测试
pnpm --dir screwllum-ui typecheck
pnpm --dir screwllum-ui test           # 前端单元测试
pnpm --dir screwllum-ui api:check
```

## 4. 启动 Web 服务（本机 Node.js）

### 4.1 选择数据目录

推荐使用固定的绝对路径。以下示例使用 `$HOME/.screwllum`：

```bash
export SCREWLLUM_HOME="$HOME/.screwllum"
mkdir -p "$SCREWLLUM_HOME"
chmod 700 "$SCREWLLUM_HOME"
```

数据目录包含 SQLite 数据库、模型密钥和测试证据，请只允许运行服务的系统用户访问。启动时即使不手动创建目录，服务也会创建数据库，但提前建立并设置权限更清晰。

### 4.2 前台启动

**在仓库根目录执行**：

```bash
node apps/server/dist/src/index.js \
  --home "$SCREWLLUM_HOME" \
  --port 3840
```

看到类似下面的输出表示启动成功：

```text
Screwllum Web API listening on http://127.0.0.1:3840 (... draft)
```

同一个 Node 进程同时提供：

- 后端 `/api/**` 和 SSE 事件流；
- SQLite 与任务/模型运行时；
- `/`、`/assets/**` 等前端页面资源，来自 `screwllum-ui/dist`。

浏览器打开 <http://127.0.0.1:3840>。按 `Ctrl+C` 停止服务。

### 4.3 启动参数

| 参数 | 环境变量 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `--home <dir>` | `SCREWLLUM_HOME` | `~/.screwllum` | 数据目录。数据库与 `pi/models.json` 都在其中 |
| `--host <host>` | `SCREWLLUM_WEB_HOST` | `127.0.0.1` | 默认只接受 `127.0.0.1`、`::1`、`localhost`；容器内通配地址需要配合 `--allow-non-loopback` |
| `--port <n>` | 无 | `3840` | HTTP 端口；没有 `SCREWLLUM_WEB_PORT` |
| `--static-dir <dir>` | `SCREWLLUM_STATIC_DIR` | `<当前目录>/screwllum-ui/dist` | 前端构建产物目录 |
| `--model <provider>/<model>` | `SCREWLLUM_MODEL` | 未设置 | 可选的显式模型覆盖；通常由首次引导或系统设置决定 |
| `--allow-non-loopback` | 无 | 关闭 | 仅允许容器内使用 `0.0.0.0` 或 `::` 通配监听；不会增加认证 |

查看帮助：

```bash
node apps/server/dist/src/index.js --help
```

后端的这些选项来自启动参数或进程环境变量，不会从仓库中的 `.env` 文件自动读取。

本机使用时不要传入 `--allow-non-loopback`。Docker 镜像在容器内使用 `--host 0.0.0.0 --allow-non-loopback` 以配合端口映射；外部访问仍由 Docker Compose 的宿主机端口绑定控制，默认只绑定 `127.0.0.1`。

如果不在仓库根目录启动，默认静态目录会找不到。请显式传入：

```bash
node /opt/screwllum/apps/server/dist/src/index.js \
  --home /var/lib/screwllum \
  --port 3840 \
  --static-dir /opt/screwllum/screwllum-ui/dist
```

## 5. 首次初始化

首次打开的浏览器若发现当前工作区没有可用的模型分配，会进入全屏初始化页。引导按工作区的设置判断，不使用浏览器的“首次访问”状态，因此换浏览器或刷新不会跳过它。

### 5.1 配置模型服务商

填写：

- **服务商名称**：仅用于本地展示，例如“我的模型网关”；
- **协议**：`openai_compatible`、`openai_responses`、`anthropic_messages` 或 `ollama`；
- **接口地址**：例如 `https://api.example.com/v1`；
- **API Key**：服务端请求模型时使用；无需认证的本地网关可以留空。

点击**获取模型列表**后，后端会请求该服务的模型列表接口：

- 地址通常填写到 `/v1`，后端会请求 `<地址>/models`；
- 如果地址已经以 `/models` 结尾，则直接使用该地址；
- 模型探测请求不会保存服务商或密钥；
- 上游没有实现模型列表接口时，可以手动添加模型编号；
- 只填写你信任的服务地址：探测请求会将你填写的 API Key 发送到该地址。

模型列表会用于接下来的分配步骤。若获取失败，表单会保留名称、地址和 Key；修正后可以重试，也可以改为手动添加模型。

### 5.2 分配模型与预算

选择：

- **统一模型**：所有角色使用同一个模型；
- **按模块分配**：分别为 Pi Engine、Planner、Worker 选择模型。

随后核对默认预算。新工作区默认：

```text
workers = 3
turns   = 15
calls   = 70
```

完成初始化后，服务端会确认设置已经生效，再进入工作台。API Key 只在初始化这一次写操作中发送，成功后页面不会保留明文。后续修改模型、分配、默认预算或替换 Key，请进入**系统设置**。

### 5.3 验证

可以用只读接口确认服务正常：

```bash
curl -s http://127.0.0.1:3840/api/setup/status
```

初始化完成后应包含 `"needsSetup": false`。之后新建一个会话，发送一条简单消息并确认收到回复；这可以验证模型服务、密钥和接口地址都已生效。

## 6. 数据目录与模型配置

`--home` 目录（Docker 方式对应容器内 `/data`）的结构：

```text
<home>/
├── screwllum.db          # SQLite 主数据库
├── screwllum.db-wal      # WAL 日志（运行时存在）
├── screwllum.db-shm      # 共享内存文件（运行时存在）
├── pi/
│   ├── models.json       # 服务商连接信息、模型与 API Key（明文）
│   ├── auth.json
│   └── models-store.json
├── evidence/             # 按 SHA-256 命名的证据正文
├── artifacts/            # 上传附件正文
├── chat/                 # Pi 会话 JSONL
├── reports/              # 报告文件
└── backups/              # 自行创建的备份
```

- **SQLite**：任务、会话、消息、审批、授权、证据元数据、发现、报告版本、知识库、设置和通知已读状态等业务数据。
- **`pi/models.json`**：模型服务商地址、协议、模型列表和 API Key。它是 Pi 运行时实际读取的文件；Web 设置保存凭据后会同步更新，macOS 和 Linux 上创建权限为 `0600`。Windows 的实际访问权限取决于文件和目录的访问控制列表，请使用当前用户的私有目录。
- **模型分配、默认预算、偏好**等设置保存在数据库中，并由 Web 设置接口维护。
- **`evidence/`、`artifacts/`、`chat/`、`reports/`**：数据库只保存索引/元数据，正文或较大文件放在这些目录。

Docker 方式下，`/data` 挂载到命名卷，目录结构与本机方式相同；备份和恢复见[第 2.2 节](#22-数据卷与备份)。

关键区别：

- `GET /api/settings` 只返回 `credentialRef` 等引用信息，不返回密钥；
- 密钥在 `<home>/pi/models.json` 中是**本机明文**，并不是由操作系统密钥链或 KMS 加密；
- 当前设置页支持替换密钥，但没有单独的“删除密钥”接口。不再使用某个上游凭据时，请在其服务方吊销它，并限制数据目录权限。

## 7. 后台运行

服务支持 `SIGINT` 和 `SIGTERM` 优雅退出。生产或长期使用时，建议用 systemd 管理，而不是依赖终端窗口。

使用 Docker Compose 时由容器重启策略管理（`restart: unless-stopped`），不需要 systemd；本节下面的单元文件适用于本机 Node.js 安装。

下面是一个示例单元文件。请按实际安装位置修改 `User`、`WorkingDirectory`、`ExecStart` 中的 Node 路径和 `--home`；仓库不要放在临时目录。

```ini
[Unit]
Description=Screwllum local Web workspace
After=network.target

[Service]
Type=simple
User=screwllum
Group=screwllum
WorkingDirectory=/opt/screwllum
ExecStart=/usr/bin/node /opt/screwllum/apps/server/dist/src/index.js --home /var/lib/screwllum --port 3840
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

准备工作：

- 让运行用户拥有 `/var/lib/screwllum`，权限设为 `0700`；
- 让运行用户能够读取 `/opt/screwllum` 和前端构建产物；
- 如果 `WorkingDirectory` 不是仓库根目录，请在 `ExecStart` 中增加 `--static-dir /opt/screwllum/screwllum-ui/dist`；
- 使用绝对路径启动 Node 和入口文件。

启用：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now screwllum
sudo systemctl status screwllum --no-pager
```

查看日志和停止/启动：

```bash
sudo journalctl -u screwllum -f
sudo systemctl stop screwllum
sudo systemctl start screwllum
```

重启服务会中断正在进行的模型回复。执行升级或恢复前，请先在页面确认没有正在运行的任务或对话。

## 8. 备份、恢复与升级

**升级前请先停止服务并备份完整数据目录或数据卷。** 从 v0.1.1 升级到 v0.1.2 沿用数据库 v20。从 v0.1.0 直接升级时，首次启动会将数据库从 v19 迁移到 v20，为每个会话保存自动续跑状态。已有会话默认关闭。若需回退，请使用升级前的备份和匹配的旧版本。

### 8.1 备份

使用 Docker Compose 时请按[第 2.2 节](#22-数据卷与备份)备份和恢复命名卷；以下命令针对本机 Node.js 安装。

服务运行时，SQLite 会同时使用 `screwllum.db`、`-wal` 和 `-shm`，因此**不要只复制 `.db` 文件**。首选做法是停止服务后备份整个数据目录：

```bash
sudo systemctl stop screwllum
tar -C /var/lib -czf "$HOME/screwllum-backup-$(date +%F).tar.gz" screwllum
sudo systemctl start screwllum
```

tar 包包含数据库、模型密钥、证据、附件和报告，备份文件应按敏感数据保护。若只希望获得 SQLite 的一致快照，可以在服务运行时使用 SQLite 的一致性备份命令，但仍需另外备份 `pi/`、`evidence/` 等文件才能完整恢复：

```bash
sqlite3 /var/lib/screwllum/screwllum.db \
  ".backup '/安全位置/screwllum.db'"
```

离线恢复：

```bash
sudo systemctl stop screwllum
sudo mv /var/lib/screwllum /var/lib/screwllum.before-restore
sudo tar -C /var/lib -xzf "$HOME/screwllum-backup-YYYY-MM-DD.tar.gz"
sudo chown -R screwllum:screwllum /var/lib/screwllum
sudo chmod 700 /var/lib/screwllum
sudo systemctl start screwllum
```

恢复后确认文件归属、目录权限和启动日志。旧的 `models.json` 与数据库必须一起恢复；只恢复其中一个会丢失模型分配或密钥。

### 8.2 升级代码

升级前先备份完整数据目录，然后停止服务并按锁定版本重装、重建：

```bash
sudo systemctl stop screwllum
cd /opt/screwllum
git pull --ff-only
pnpm install --frozen-lockfile
pnpm --dir screwllum-ui install --frozen-lockfile
pnpm build
pnpm --dir screwllum-ui build:live
sudo systemctl start screwllum
```

启动时会执行数据库迁移。当前没有独立的自动降级流程；如果数据库迁移后需要回退代码，应同时恢复升级前的完整数据目录。

如果升级了 Node.js 或 pnpm 版本，先确认没有低于本文档要求的版本，再重新运行安装和构建。

## 9. 安全边界

在对外开放一个 Screwllum 实例之前，请确认以下事项：

1. **没有登录和鉴权。** Web API 假定只有一个可信操作员；没有用户、角色、会话或 CSRF 边界。本机方式不允许对外监听，Docker Compose 方式默认只把端口发布到宿主机 `127.0.0.1`。容器内必须用显式的 `--host 0.0.0.0 --allow-non-loopback` 才能配合 Docker 端口转发；这不代表可以把容器端口或宿主机端口对外发布。不要把 Compose 的 `ports` 改成 `"3840:3840"`，也不要用局域网共享或公网反向代理直接暴露该服务。远程使用时通过 SSH 端口转发：

   ```bash
   ssh -N -L 3840:127.0.0.1:3840 user@your-server
   ```

   然后在自己电脑打开 <http://127.0.0.1:3840>。不要用局域网共享或公网反向代理直接暴露 3840。

2. **API Key 是本地明文。** 获得 `pi/models.json` 或备份的人可以读到 Key。使用独立的测试凭据，限制数据目录和备份权限，不要放入生产凭据。

3. **运行工具没有 OS 沙箱。** Pi Bash 工具不按授权域名或目标 argv 做强制过滤，也没有命令白名单、网络出口隔离或系统调用沙箱。授权范围、风险、审批和预算检查仍会执行，但它们不是进程隔离。Docker 容器以非 root 用户运行可以收窄对宿主文件的直接访问，但它不是为执行不可信代码而设计的安全沙箱，也没有限制模型发起网络访问。只应在可信、隔离的 CTF/实验靶场中使用；优先保留人工审批。

4. **全局自动审批不等于放开所有限制。** 系统设置中的全局自动审批会立即通过满足现有授权、风险、预算等条件的审批请求，并适用于之后的请求；它不会扩大授权范围，也不会改变风险等级。开启后仍可能运行高风险的 Bash 等工具，默认应保持关闭。

5. **智能体输出需要复核。** Finding 可以由模型提出，验证记录和报告也可能包含错误。不要把智能体发现直接当作人工渗透结论、法律授权或可公开披露的报告。请保存原始授权、证据和人工决策。

6. **数据目录可能包含敏感信息。** 证据、附件、聊天记录和报告可能包含目标数据、认证信息或个人信息；删除/分享前请检查和脱敏。`backups/` 也遵循同样的保护要求。

## 10. 常见问题

### 页面返回 404 或只有 API

未构建真实模式前端、构建了错误模式，或启动时工作目录不对。重新执行：

```bash
pnpm --dir screwllum-ui build:live
node apps/server/dist/src/index.js --home "$SCREWLLUM_HOME" --port 3840
```

如果必须在其他目录启动，传入 `--static-dir` 指向 `screwllum-ui/dist` 的绝对路径。

使用 Docker 时，前端和 API 在同一个镜像里。先执行 `docker compose up -d --build` 重新构建，再用 `docker compose logs screwllum` 检查启动错误。

### 页面看起来一直在用示例数据

可能构建了模拟模式前端。`pnpm --dir screwllum-ui build` 默认使用 MSW；供真实服务托管时改用 `pnpm --dir screwllum-ui build:live` 并重启服务。

### 端口被占用

```bash
lsof -nP -iTCP:3840 -sTCP:LISTEN
```

停止占用端口的进程，或改用其他端口，例如 `--port 3910`。同一数据目录不要同时启动两个 Screwllum 进程；需要并行尝试时请使用不同的 `--home`。

使用 Docker Compose 时，改宿主机端口：

```bash
SCREWLLUM_PORT=3910 docker compose up -d
```

### Docker 容器一直重启或显示 unhealthy

查看容器状态和启动日志：

```bash
docker compose ps
docker compose logs screwllum
```

常见原因是镜像构建时未完成前端构建、宿主端口冲突、数据卷不可写，或宿主 Docker 无法拉取基础镜像/构建依赖。首次构建需要访问 npm 和 Debian 软件源。健康检查访问的是容器内 `http://127.0.0.1:3840/api/setup/status`；如果容器日志显示 `ERR_MODULE_NOT_FOUND`，请确认使用的是本仓库构建出的镜像，而不是只复制了 `dist` 目录。

### 从其他电脑无法访问服务

这是有意的默认限制：服务没有登录鉴权，Compose 只把端口绑定到宿主机回环地址。不要通过修改 `ports` 解决；请使用 SSH 端口转发，然后在自己电脑打开 <http://127.0.0.1:3840>。

### 启动时报 Node/SQLite 相关错误

确认 Node.js 不低于 `22.19.0`，并确认使用的是项目要求的 Node 和 pnpm 版本。升级 Node 后需要重新安装依赖并重建。

### 获取模型列表失败

检查协议、接口地址和 Key。常见情况：

- 地址写成完整的 `.../models` 或只写到 `/v1` 时路径拼错；本版会在未以 `/models` 结尾的地址后追加 `/models`；
- 上游返回 401/403：Key 错误、过期或权限不足；
- 上游没有模型列表接口：在初始化页手动添加模型编号；
- 上游不可达或超时：确认服务端能访问该地址。错误提示会保留当前表单，不会保存未成功的结果。

### 初始化后仍显示引导页

刷新页面并重新读取状态。`GET /api/setup/status` 的 `needsSetup` 只有在当前分配中存在可用模型时才会变为 `false`。检查：

- 服务商至少有一个启用的模型；
- 模型分配使用的是可用的服务商/模型；
- 当前数据目录确实是启动参数中的 `--home`；
- 如果另一个浏览器或其他操作已经完成初始化，按提示回到设置或刷新，而不是重复提交。

### 会话没有回复或提示未配置模型

进入**系统设置**确认模型服务商存在、Key 已配置、模型已启用，并且分配有效。启动参数或 `SCREWLLUM_MODEL` 指定了不存在的模型时，去掉该覆盖后重启，让运行时使用设置中的分配。然后确认服务能够访问模型接口地址。

### 修改模型后旧对话仍然报错

设置保存后会同步到 Pi 运行时的模型配置，新发起的模型调用可以使用新配置；已有会话的历史内容不会被修改。如刚升级了代码，请重启服务；如果仍然失败，检查系统设置是否保存成功、模型编号是否被上游接受，以及上游服务是否在线。

### 服务重启后任务/对话状态

已完成的数据、设置和审批记录保存在数据目录中。正在进行的模型回复会被中断，页面刷新后可以继续查看历史；重启前请避免让重要任务和对话处于执行中。遇到问题时先保留数据目录和日志，不要直接删除数据库。

## 11. 停止与清理

- 停止前台进程：`Ctrl+C`；使用 systemd 时：`sudo systemctl stop screwllum`。
- 使用 Docker Compose 时，`docker compose stop` 停止容器，`docker compose down` 移除容器但保留数据卷；`docker compose down -v` 会同时删除数据卷，执行前务必确认已完成备份。
- 彻底删除前确认已经导出需要的报告和证据。数据目录一旦删除不可恢复。
- 卸载代码目录不会自动删除数据目录；`~/.screwllum` 或你指定的 `--home` 需要单独处理。
- 删除 Docker 镜像不会删除数据卷：`docker image rm screwllum:0.1.2` 只移除本地镜像。
- 清理旧凭据时，先在模型服务商处吊销它；仅删除本地文件并不等于凭据失效。
