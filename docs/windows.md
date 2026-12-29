# Windows 本机部署指南

[Screwllum v0.1.2](https://github.com/a1ertx5s/screwllum/releases/tag/v0.1.2) · [Windows 源码包](https://github.com/a1ertx5s/screwllum/releases/download/v0.1.2/screwllum-0.1.2-windows-source.zip) · [通用部署指南](deployment.md)

在 Windows 上运行 Web 工作区只需一个服务窗口。网页和 Web API 共用 <http://127.0.0.1:3840>。第一次启动会下载依赖并编译源码，之后用同一个脚本启动。无需 Docker 或 WSL。

[Windows 验证记录](https://github.com/a1ertx5s/screwllum/actions/runs/52441620458)覆盖 Windows Server 2025、Node.js 22.19.0、pnpm 10.32.1 和 Edge，包含启动、配置文件占用、三模型保存及重启恢复。

已有工作区请先阅读[备份与升级](#upgrade)，继续使用原数据目录。

## 1. 安装 Node.js 和 pnpm

安装 [Node.js](https://nodejs.org/en/download) 22.19.0 或更新版本，保留随附的 npm。重新打开 PowerShell，检查环境并安装项目指定的 pnpm。已装好对应版本可跳过安装命令。

```powershell
node --version
npm.cmd --version
npm.cmd install --global pnpm@10.32.1
pnpm.cmd --version
```

若找不到命令，请关闭并重新打开终端，再执行 `where.exe node` 和 `where.exe pnpm`。在 PowerShell 中使用 `npm.cmd`、`pnpm.cmd`，无需修改脚本执行策略。

## 2. 解压并启动

1. 下载本页顶部的 Windows 源码包，右键选择“全部解压”，放到当前用户有写入权限的本地目录。打开同时包含 `start-windows.cmd` 和 `package.json` 的文件夹。
2. 双击 [start-windows.cmd](../start-windows.cmd)。也可在该文件夹打开 PowerShell，运行 `.\start-windows.cmd`。脚本检查端口，首次按锁文件安装依赖，然后构建后端和真实接口前端。
3. 等窗口显示 `Screwllum Web API listening`，打开 <http://127.0.0.1:3840>。**请保持窗口打开**。关闭网页不会停止服务。需要停止时在服务窗口按 Ctrl+C。

如果需要校验压缩包，可在下载目录运行以下命令，将结果与同一版本发布页的 `SHA256SUMS.txt` 比对。

```powershell
Get-FileHash .\screwllum-0.1.2-windows-source.zip -Algorithm SHA256
```

### 更换端口或指定数据目录

默认数据保存在 `%USERPROFILE%\.screwllum`。以下示例将服务切换到 <http://127.0.0.1:3910>，数据目录保持不变。

```powershell
$env:SCREWLLUM_PORT = '3910'
.\start-windows.cmd
```

需要指定数据目录时，在启动前设置 `$env:SCREWLLUM_HOME`。例如在同一个 PowerShell 窗口中执行以下命令。

```powershell
$env:SCREWLLUM_HOME = Join-Path $HOME 'Screwllum 数据'
.\start-windows.cmd
```

环境变量只在当前终端和它启动的进程中生效。另开窗口或双击脚本时要注意实际使用的目录。指向空目录会出现首次引导。请勿让两个服务同时写同一工作区。

## 3. 首次配置三个模型

1. **配置模型服务商**。填写名称、协议、可信的服务地址和 API Key。点击“获取模型列表”，勾选三个模型并添加。如果服务商不提供列表，可手动添加模型编号。无需认证的本地模型服务可以留空密钥。
2. **分配任务模型**。选择“按模块分配”，分别设置 Pi Engine、Planner 和 Worker。仅有一个模型时可选“统一模型”。确认预算后点击“完成初始化”。
3. 进入工作台后，在系统设置中核对服务商和三个角色的分配。保存配置和实际调用模型是两个步骤。要检查模型能否回复，可以在 AI 会话里发送一条简短消息。

服务只监听本机回环地址，未内置登录鉴权。请勿将端口直接暴露给局域网或公网。密钥以明文保存在工作区的 `pi\models.json`。请限制数据目录和备份的访问权限，避免共享或同步到公共目录。

## 4. 保存时出现 Failed to fetch

**先保留当前页面。** 在另一个 PowerShell 窗口确认服务是否仍在运行。修改过端口时请同步替换下面的 3840。

```powershell
$base = 'http://127.0.0.1:3840'
Invoke-RestMethod "$base/api/setup/status" |
  Select-Object needsSetup, availableModelCount, settingsVersion
```

| 看到的结果 | 接下来的操作 |
| --- | --- |
| 连接被拒绝、超时 | 检查原服务窗口。若已退出，使用原数据目录和端口重新启动，回到原网页点击“重新检查”。 |
| `needsSetup` 为 `False` | 初始化已完成。进入工作区核对三个角色的分配，无需重新填写密钥。 |
| `needsSetup` 为 `True` | 工作区仍待初始化。连接恢复后核对保留的表单，再点击“完成初始化”。 |
| `MODEL_CONFIG_BUSY` | 关闭正在占用 `pi\models.json` 的编辑器或同步程序，确认当前用户有权限写入该目录，再重试。 |
| `MODEL_CONFIG_IO` | 备份现有配置，检查 JSON 格式、磁盘空间和目录权限。请勿直接删除原配置。 |
| 页面提示 JSON 无效或代理错误 | 使用启动窗口显示的本机地址。若使用开发端口 5174，另行确认后端地址。演示端口 5173 使用模拟数据。 |

“重新检查”只读取状态，不重发 API Key。反馈问题时可提供错误码、端口、Node.js 版本和脱敏后的报错时间。不要提供请求体、密钥、完整配置文件或工作区备份。

<a id="upgrade"></a>

## 5. 备份、升级和回退

从 v0.1.1 升级到 v0.1.2 沿用数据库 v20。从 v0.1.0 直接升级时，服务首次启动会将数据库从 v19 升至 v20。

等任务、回复和报告作业结束，按 Ctrl+C 停止旧服务。将整个工作区复制到私有位置。以下命令使用当前 PowerShell 窗口的配置，**请先核对源目录**。如旧服务通过 `--home` 指定路径，请将 `$dataDir` 改为该路径。

```powershell
$dataDir = if ($env:SCREWLLUM_HOME) { $env:SCREWLLUM_HOME } else { Join-Path $HOME '.screwllum' }
$dataDir
```

确认路径正确后执行备份。

```powershell
$backup = Join-Path $HOME ("Screwllum-backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
if (!(Test-Path -LiteralPath (Join-Path $dataDir 'screwllum.db'))) { throw '未找到原工作区数据库' }
if (Test-Path -LiteralPath $backup) { throw '备份目录已存在' }
Copy-Item -LiteralPath $dataDir -Destination $backup -Recurse -Force -ErrorAction Stop
Get-Item -LiteralPath (Join-Path $backup 'screwllum.db')
```

**升级时**，将新版解压到单独文件夹，保留旧版和备份。在新目录中设置 `$env:SCREWLLUM_HOME = $dataDir`，运行 `.\start-windows.cmd`。确认能打开原会话和系统设置。

**回退时**，先停止新版。将备份复制到另一个空目录，让旧版从该副本启动，保留原始备份。

## 6. 可选的本机验证

完成构建后，在源码根目录执行。测试会创建临时工作区和随机端口，验证中文路径、三角色分配、断线恢复和重启后的持久化。浏览器测试默认使用 Edge，可事先设置 `$env:PW_CHANNEL = 'chrome'`。测试使用虚构凭据，不请求远端模型。

```powershell
node --test packages/host/dist/test/model-config-file.test.js packages/web-api/dist/test/onboarding.test.js
node --test screwllum-ui/tests/native-setup.mjs
```
