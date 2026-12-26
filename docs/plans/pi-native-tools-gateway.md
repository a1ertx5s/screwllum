# Pi 原生工具接入 ToolGateway 开发计划

状态：核心实现完成（2026-12-25）：39 个测试通过；真实 Baby Python 靶场通过 Pi 原生 Bash
经 gateway 取得 Flag。范围/argv 级 Bash 控制、完整审批现场流程等仍见下文/README 限制。  
日期：2026-12-25  
前提：Worker 开放 Pi 自带工具（Bash、文件读写等），但所有工具调用仍要经过宿主的
ToolGateway / 控制层。不是直接开启 `noTools` 后放任执行。

## 1. 要解决的问题

### 1.1 当前状态

- [worker.ts](../../packages/plugin-pi/src/worker.ts) 创建 Pi 会话时设置了
  `noTools: 'builtin'`，并只允许 `request.tools` 里的 custom tools；
- Worker 当前只有 `record_fact` 和自研的 `http_probe`；
- `http_probe` 只有 URL 参数，固定 GET，不能 POST、Cookie、自定义 header；
- ToolGateway 目前几乎就是 `http_probe` 的专用包装：规范化 URL → 策略 → 审批 →
  toolCalls 预算 → executor → Evidence；
- 因此遇到 Baby Python 的 POST `/upload` + 会话 Cookie 流程时，Agent 只能说“能力不足”。

### 1.2 与 ARTEX 的对应关系

ARTEX 没有叫 ToolGateway 的单一函数，但有同一职责的组件组合：

- `agent.ToolSet` / `toolcatalog.go`：工具注册与目录；
- `guard`：把拦截决策挂到工具的 hook 链；
- `intercept`：`PreToolUse` 审批闸门，包含规则、target gate、风险评分；
- `egress` / `PinnedDialer` / `RedirectCheck`：连接层的出口与目标复核；
- recording proxy + evidence store：工具调用结果的取证。

ARTEX 的 Worker 可以使用 Shell 等通用工具，但这些调用会经过 hook 链，而不是绕开控制层。
我们要学的是这一点。

## 2. 目标

1. Worker 获得 Pi 自带工具（至少 `bash`、`read`、`write`、`edit`、`grep`、`find`、`ls`；
   以锁定版本 Pi 1.11.0 实际可用目录为准）；
2. 每个 Pi 原生工具调用在**执行前**回到宿主：范围/策略判断、必要审批、预算预留；
3. 工具结果回到宿主，可保存为 Evidence 并写 Activity；
4. Worker 仍可调用 `record_fact`；Fact 的观察型证据规则继续成立；
5. Planner 与 wrap-up Planner 不获得原生工具，继续只做规划/总结；
6. 后续增加 Pi 没有的工具时，仍通过同一 ToolGateway 注册和调用链扩展，不破坏权限模型。

### 非目标

- 不是无条件信任 Bash；不把 `noTools: 'builtin'` 一删就结束；
- 不在本工作包实现完整 ARTEX 级 shell argv Judge 和所有自动审批规则；
- 不实现多 Worker/daemon/租约崩溃恢复（另一个工作包）；
- 不默认开放 Pi 的 extension/skill/MCP 自动发现；只注入我们自己的首方 `tool_call` hook；
- 不立即删除 `http_probe`（可作为兼容的结构化只读能力保留）。

## 3. 架构方案

### 3.1 两条工具执行路径，一套控制层

#### 路径 A：Pi 原生工具（Worker 内执行，宿主前置/后置拦截）

```text
Pi model 发出 tool call
  → 我们的 Pi extension `tool_call` hook
  → RPC: tool.gate.request
  → 宿主 ToolGateway（策略 / 审批 / 预算）
  → decision allow/block
  → hook 放行或 block，Pi 内置工具在 worker 子进程执行
  → 我们的 Pi extension `tool_result` hook
  → RPC: 保存 Evidence + Activity，可能追加 evidenceRef
  → 工具结果返回模型
```

#### 路径 B：宿主的 custom tool（宿主执行）

```text
Pi model 发出 tool call
  → customTool handler
  → RPC: tool.call
  → 宿主 ToolGateway（策略 / 审批 / 预算）
  → 宿主 executor
  → Evidence + Activity
  → 有限结果回到模型
```

两条路径共享同一个网关语义和审批/预算/证据记录；差别只在“工具在哪里执行”。

### 3.2 Pi hook 的注入方式

Pi SDK 提供扩展机制：

- `tool_call` hook 可以在工具执行前抽查输入，返回 `block` + `reason`，也可以修改 `event.input`；
- `tool_result` hook 可以拿到工具输入、输出、`isError`、usage，并可以替换结果内容；
- `ResourceLoader` 的 `getExtensions()` 可以返回我们构造的首方 extension。

当前 `makeResourceLoader` 返回空的 extensions。新的做法是：

- 仍然禁用 Pi 自动 discovery / 第三方 extension；
- 由 `plugin-pi` 在 worker 子进程内构造一个**首方、只读的 gateway extension**；
- 它仅注册 `tool_call` / `tool_result` hook，不提供额外技能；
- hook 通过新的 Worker↔Host JSONL RPC 请求宿主，超时或宿主不可达时 fail closed（block）。

需要新增的 RPC（示意）：

```ts
type WorkerToParentBuiltinGate =
  | { type: 'tool.gate.request'; requestId: string; toolCallId: string;
      toolName: string; input: JsonObject; parentToolCallId?: string }
  | { type: 'tool.result.notify'; requestId: string; toolCallId: string;
      toolName: string; input: JsonObject; result: { content...; isError: boolean; ... } };

type ParentToWorkerGate =
  | { type: 'tool.gate.decision'; requestId: string;
      decision: 'allow' | 'block'; reason?: string }
  | { type: 'tool.result.recorded'; requestId: string; evidenceId?: string };
```

`tool_call` hook 先向宿主发 gate request 并等待 decision；`tool_result` hook 在本地工具结束后把结果
交给宿主落 Evidence，再把宿主的确认/evidence id 返回给 Pi。工具调用失败、宿主超时、RPC 断开
都必须视为 block，不能默认放行。

### 3.3 角色边界

| 角色 | 可用工具 |
|---|---|
| Planner | 仅 `screw_add_intents`（无原生工具） |
| Worker | Pi 原生工具 + `record_fact` + 未来注册的 custom tool |
| Wrap-up Planner | 仅 `screw_record_checkpoint` |

`AgentRunRequest` 需要增加明确的 tool profile / builtin-tools 标志；不要让“当前是否 Worker”
靠 prompt 字符串判断。

### 3.4 原生工具的策略适配器

不要写一个“看到 Bash 就直接放行”的通用分支。每个内置工具都需要一个显式的
`BuiltinToolPolicyAdapter`：

```ts
interface BuiltinToolPolicyAdapter {
  toolName: string;
  risk: RiskLevel;                       // 默认至少 passive，Bash 至少 active
  describe(input): string;               // approval summary
  toActions(input): ToolActionDescriptor[];
  authorize?(input, task, engagement): ...;
  evidence?(input, result): ...;
}
```

第一版建议：

- **read / grep / find / ls**：只能访问本次 Worker 的 scratch 工作目录；越界路径拒绝；
  `passive`，可在授权范围内自动允许。
- **write / edit**：只允许写 scratch 目录；不触碰宿主项目目录/配置/凭据；默认 `active` 或审批。
- **bash**：主动能力，默认 `needs_approval`。审批摘要必须显示完整 command、cwd；
  第一版不做 shell 语法推断出的 URL 自动授权，不能因为命令里出现允许域名就放行整条 Bash。
  后续可在有规则的前提下加“允许某个 argv prefix”的自动审批。
- **powershell**（若该平台/版本暴露）：与 bash 同等处理。
- **未知 builtin**：fail closed，直到为它添加 adapter；不能因为 Pi 升级多了一个工具就自动可用。

现有 ScopePolicy 面向 `http_probe` 的 action target；需要为 builtin 增加通用的 action/风险描述
（至少 `kind: 'filesystem' | 'shell' | 'http'`），并明确哪些能自动允许、哪些必须审批。

### 3.5 预算

- 每次 Pi builtin 工具调用：在 `tool_call` 通过策略/审批后预留 `toolCalls: 1`，
  在 `tool_result` 返回后 settle；
- 被策略拒绝、未开始执行的调用不消耗预算；
- 审批等待期间遵守取消信号；
- **已知限制**：一次 Bash 可以在内部发很多 HTTP 请求，`toolCalls` 只算 1 次 Bash 调用，
  不能精确约束内部网络请求数量。若要精确实时控制，需要后续的出口沙箱或专用 HTTP 能力。
- `turns` 仍按原来的 Planner/Worker 运行计数；`tokens`/`wallClockMs` 另案。

### 3.6 Evidence 与 Fact

- `tool_result` hook 把 `toolName`、规范化输入摘要、原始输出（按上限截断）、`isError`
  交给宿主；
- 宿主保存 Evidence，返回 `evidenceId`；
- 扩展将 `evidenceId` 附加到返回给模型的结果文本里，Worker 的 `record_fact` 可以引用；
- 敏感值处理：响应中的 Cookie/Authorization 默认在模型显示层脱敏、证据原文仍受本地证据库控制；
  后续可引入宿主管理的 cookie jar，避免模型直接接触凭证；
- Fact 规则保持不变：`target_response`/`tool_output` 必须有同 Task Evidence，`inference`
  必须为 `inferred`。不允许因为 Bash 开放而放宽。

### 3.7 新增 Pi 没有的工具

可以，而且继续使用同一条 ToolGateway 路线。Pi 的 `customTools` 机制本来就是宿主增加工具的入口。
以后遇到 Pi 不存在的工具（例如 DNS lookup、专用扫描器、浏览器自动化、TLS 检查），按以下模板添加：

```ts
interface HostToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
  toAction(input): ToolActionDescriptor;   // 目标、风险、action digest
  executor: ToolExecutor;                  // 宿主执行，或调用外部适配器
  evidence: (input, result) => EvidenceInput;
}
```

注册后：

- 模型看到它和 Pi 原生工具一样，是 Worker 的 custom tool；
- 调用经 `tool.call` RPC 回到宿主 handler；
- 在宿主 ToolGateway 中执行策略、审批、预算、executor、Evidence，和原生工具共享控制层；
- 不需要为了它修改 Pi 或打开任意 shell。

**优先使用 Pi 已有的原生工具；只有 Pi 没有的能力才新增 custom tool。** 新工具必须显式注册
adapter，不能靠“shell 万能”自动绕过。

## 4. 实施工作包

### WG-0：清单、契约和验收样本（先做）

- 列出锁定版本 Pi 1.11.0 的 builtin 工具和输入 schema/结果格式；
- 定义 `ToolActionDescriptor`、`BuiltinToolPolicyAdapter`、tool gate RPC 类型；
- 定义两类工具的测试清单；
- 为 Baby Python 保留“Bash 发起 POST /upload + Cookie”验收场景（可在本地 mock 靶场复现）。

### WG-1：ToolGateway 通用化

- 把现有 `http_probe` 专用逻辑抽出成 capability adapter；
- ToolGateway 提供通用的 `authorize` / `reserve` / `settle` / `recordResult`；
- 为 builtin 定义动作描述和预算/审批接口；
- 保持 `http_probe` 与已有 custom tool 路径兼容。

### WG-2：Pi worker hook 桥接

- 在 worker 子进程构建首方 gateway extension（不启用自动 discovery）；
- 注册 `tool_call` / `tool_result`；
- 增加 JSONL RPC 类型、宿主 PiPlugin 处理、超时/断线 fail-closed；
- 为 Worker 打开 Pi 内置工具；Planner/wrap-up Planner 继续禁用 builtin；
- 测试：未授权 Bash 在 hook 层被 block，宿主 executor 没被影响，工具未实际运行。

### WG-3：内置工具策略、审批和预算

- 实现 builtin adapter：
  - 文件工具限制在 scratch 目录；
  - Bash 需要审批，审批里显示完整 command；
  - 未知 builtin fail closed；
- 把批准/拒绝接入现有 `screwApprovals`，CLI `approvals list/approve/deny` 复用；
- 实现 builtin 工具调用的 `toolCalls` 预留/结算；
- 测试：授信后才执行；拒绝/超时/断开都不执行；预算为 0 不执行且不消耗。

### WG-4：结果 Evidence 与 Fact 衔接

- `tool_result` → 宿主 Evidence，返回 evidenceId 给模型；
- Evidence metadata 记 toolName、actionDigest、input 摘要、isError；
- Worker 可用 evidenceId 通过 `record_fact` 写 `tool_output`；
- 大输出/敏感 header 的截断与脱敏规则；
- 测试：Bash 输出产生的观察 Fact 有 evidenceRefs，无 Evidence 的 target_response 仍被拒。

### WG-5：custom tool 兼容与新工具注册

- 保留 `record_fact`、`screw_add_intents`、`screw_record_checkpoint`；
- 给 host 定义统一的 custom tool 注册 API 和 adapter 示例；
- 新增一个 Pi 没有的测试工具（例如 `dns_lookup`）验证走同一 gateway；
- 既有 http_probe 仍可通过 gateway 执行并保留原测试。

### WG-6：真实靶场与回归

- 在 Baby Python 靶场使用真实 Pi + mock/本地模型或本地网关，让 Worker 用 Bash+curl：
  1. GET 首页；
  2. 出现审批 → 操作员批准；
  3. Bash 中 POST multipart 到 `/upload`；
  4. 处理会话 Cookie；
  5. 记录事实/证据并继续规划。
- 如果靶场或模型限制暂时无法走完整链路，至少验收“Bash 可被调用且必须审批/记录”的流程。
- 重跑全部 35+ 测试，确保 Planner 隔离、wrap-up、预算、approval 等不回归。

## 5. 验收标准

1. Worker 的 Pi 工具列表中能看到原生工具，但 Planner 和 wrap-up Planner 看不到；
2. 任何 Bash 调用在执行前产生宿主授权结果；未批准/拒绝/超时/断开时实际命令不执行；
3. 已批准的 Bash 调用消耗一个 `toolCalls`，结果保存为 Evidence，并可在 Fact 中引用；
4. 文件工具不能访问 scratch 目录之外的宿主文件；
5. 新增一个 Pi 没有的 custom tool 时，不需要改 Pi 本身，仍通过同一策略/审批/预算/Evidence 路径；
6. 现有 `http_probe`/其他测试不回归；
7. 文档明确说明：Bash 的 `toolCalls` 只计调用次数，不等于精确的网络请求数；
8. 至少一个真实或本地模拟靶场场景证明“Bash 经审批后执行 → Evidence → Fact”闭环。

## 6. 默认决定与待确认

默认建议：

- 第一版所有 Bash 默认 `needs_approval`，不做 URL/域名自动推断授权；
- 文件工具只访问 per-run scratch 目录；
- Planner 不给 builtin；只给 Worker；
- `http_probe` 暂时保留，逐步改为可选 capability；
- `toolCalls` 按 tool call 计数；一次 Bash 内多次请求不细扣；
- 不启用 Pi 自动发现的 extension/skills/MCP，只注入首方 gateway extension。

待确认：

1. 是否允许操作员用 `autoApproveRisks: [active]` 自动批准 Bash，还是 Bash 始终人工确认？
2. `read` 是否需要开放只读访问宿主项目目录（我建议不允许，只给 scratch 和显式授权目录）；
3. 是否要把 `http_probe` 保留为结构化只读能力，还是最终完全移除。
