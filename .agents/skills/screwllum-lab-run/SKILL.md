---
name: screwllum-lab-run
description: 使用 Screwllum CLI 对明确授权的 CTF 或实验靶场完成一次可审计的测试：准备隔离 lab、创建授权 Engagement、启动 Task、以默认 3 路并行 Worker 运行、观察并行与预算、审批、追加预算续跑、验证 Finding 并生成报告。适用于运行 Screwllum、操作其 CLI、复测题或整理 Finding/报告。
---

# Screwllum 授权靶场运行方法

本 skill 固化已经验证过的实际工作流。目标是用最少的往返拿到真实结果，同时保持
授权、证据、预算和 Finding 状态可审计。

## 执行主体（先读）

使用本 skill 的 Agent 负责实际执行，而不是把步骤交回给用户逐条手打：

- 用户给出明确授权目标、预算范围和自动批准策略后，Agent 应自行创建 Engagement/Task、
  启动运行、观察运行状态、在已授权预算内 top-up/resume、整理 Finding 并生成报告，
  不要因为 `task run` 返回 `paused` 就默认流程结束或要求用户接手。
- `task run` 的 `paused` 是**控制流状态**，不是“必须人工调度”的信号。Agent 按 §6 的
  停止条件和用户给定的预算上限决定是否继续；无需每一步都向用户请示。
- 需要暂停并询问用户的只有：目标/授权不明确；`allowedRisks` 未允许该动作；
  出现需要人工批准的审批且用户没有预先批准该动作；要继续追加的预算超过用户允许的上限；
  连续两轮没有新事实/Finding；或 Finding 证据不足以判断 verified/rejected。
- 审批挂起和预算耗尽不同：Agent 不应在未经用户明确授权的情况下
  自己调用 `approvals approve` 来绕过人工审批；无人值守 CTF 必须在创建 Engagement 时就
  配置明确的 `autoApproveRisks`。
- `operator` 是语义上的验证权限，不是必须由人手工敲命令。Agent 可以在用户授权下以
  delegated operator 身份调用 `finding verify/reject`，但必须基于已存 Evidence，并如实使用
  `--by agent` 或用户指定的名字，不冒用人类身份。

## 0. 硬性边界

- 只在用户明确授权的 CTF / 本地实验靶场使用；目标 host、协议和端口必须来自用户指令。
- `autoApproveRisks: [passive, active]` 仅用于明确授权的无人值守靶场。真实项目应保留
  `active` 人工审批；Bash 第一版没有按域名/argv 自动过滤。
- 不要把模型生成但未验证的 `candidate` 说成 verified；不要让 Worker 自己批准 Finding。
- 保留 `$SCREWLLUM_HOME` 的数据库、Evidence、checkpoint 和报告；不要重启新 Task 来“接着跑”，
  应 top-up / resume 同一个 Task。
- 不引入 AI verifier；验证仍是显式的 CLI 动作。使用本 skill 的 Agent 可按上一节作为
  delegated operator 验证 Finding，但 Worker 不能自行把候选标为 verified。

## 1. 准备隔离 lab

每个靶场使用独立目录：

```bash
REPO="$(git rev-parse --show-toplevel)"
CLI="$REPO/apps/cli/dist/src/index.js"
LAB="/tmp/screwllum-<shortname>-lab"

mkdir -p "$LAB"
export SCREWLLUM_HOME="$LAB"
export SCREWLLUM_MODEL="<provider>/<model-id>"
node "$CLI" --version
node "$CLI" doctor --json
```

- 代码改动后先 `cd "$REPO" && pnpm build`。
- 模型配置放在 `$LAB/pi/models.json`。`SCREWLLUM_MODEL` 必须与其中一个 provider/model 对应。
- 可复用已有 lab 的 `pi/` 目录，但让新任务使用新的数据库和 Evidence 目录。
- `doctor --json` 必须显示 runtime available；没有模型凭据时不要开始运行。

`$LAB/pi/models.json` 的核心结构（OpenAI-compatible 网关已实测）：

```json
{
  "providers": {
    "local-gateway": {
      "baseUrl": "http://127.0.0.1:3425/v1",
      "api": "openai-completions",
      "apiKey": "local-lab-gateway",
      "models": [
        {
          "id": "auto/deepseek-v4.1-flash",
          "name": "DeepSeek V4.1 Flash via local gateway",
          "reasoning": false,
          "input": ["text"],
          "contextWindow": 1048576,
          "maxTokens": 8192
        }
      ]
    }
  }
}
```

`SCREWLLUM_MODEL` 是 `<provider-key>/<models[].id>`，上例为
`local-gateway/auto/deepseek-v4.1-flash`。Worker 使用最小环境变量，不要把宿主 shell 的
`OPENAI_API_KEY` 当作可用配置；把 key 写入 provider 的 `apiKey`（或配置 Pi 的
`$LAB/pi/auth.json`），并保持 `auth.json`/含 key 配置不可公开。模型配置在新启动的
Worker 会话中读取；如需换模型，重新运行 `task run`。

如果需要确认 CLI 可用参数：

```bash
node "$CLI" --help
```

## 2. 创建 Engagement

从用户给的 URL 提取 host 和 port（https 默认 443），填写：

`$LAB/engagement.yaml`

```yaml
name: CTF lab - <shortname>
authorizationRef: CTF-USER-PROVIDED
allow:
  - kind: host
    value: <target-host>
ports: [443]

# 使用 Bash/write/edit 必须包含 active
allowedRisks: [passive, active]

# 无人值守授权 CTF 可以同时自动批准：
autoApproveRisks: [passive, active]
# 需要人工审批 Bash 时改为：[passive]

allowedCapabilities: [http_probe]
notBefore: "<开始 UTC 时间，如 2026-12-25T00:00:00Z>"
notAfter: "<结束 UTC 时间，如 2026-12-26T23:59:59Z>"
budget:
  tokens: 200000
  turns: 15
  toolCalls: 70
  wallClockMs: 900000
```

创建：

```bash
node "$CLI" engagement create --file "$LAB/engagement.yaml" --json \
  | tee "$LAB/engagement.json"

ENG=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' < "$LAB/engagement.json")
```

`notBefore` / `notAfter` 必须覆盖当前 UTC 时间。默认并发 3 路时，一个执行轮至少需要
Planner 1 turn + Worker turns + wrap-up 预留 1 turn；初始 `turns: 15`、`toolCalls: 70`
适合中等大小 CTF，预算不足可以继续 top-up。

## 3. 创建并启动 Task

`$LAB/task.yaml`：

```yaml
title: <任务短标题>
description: >-
  Authorized challenge target: <完整 URL>.
  Explore the exposed application, inspect source and behavior where available,
  identify a reproducible way to reach the secret/flag, and retrieve it.
  Use the available Pi native tools through the ToolGateway and http_probe as
  appropriate. Record concrete evidence-backed facts. When a concrete exploit is
  reproduced, propose it with report_finding; it remains a candidate until the
  operator verifies it. Three Workers may run in parallel by default: choose
  distinct intents and avoid duplicating recorded facts or covered intents.
goals:
  - text: Inspect and understand the exposed application
  - text: Retrieve the secret flag and record supporting evidence
```

```bash
node "$CLI" task create --engagement "$ENG" --file "$LAB/task.yaml" --json \
  | tee "$LAB/task.json"

TASK=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["task"]["id"])' < "$LAB/task.json")

node "$CLI" task start "$TASK" --json
```

任务描述只写目标、授权范围和工具语义；不要让描述泄漏预期解法。

## 4. 运行，默认就是 3 个并行 Worker

不要在常规 CTF 里传 `--workers`；默认并发就是 3：

```bash
node "$CLI" task run "$TASK" --max-steps 12 --json \
  > "$LAB/run1.json" 2> "$LAB/run1.err"
```

长任务放进后台 terminal / managed job，避免阻塞其他观察。等待期间每 10–20 秒检查一次，
不要秒级忙轮询：

```bash
node "$CLI" task show "$TASK" --json > "$LAB/task-now.json"
node "$CLI" budget show "$TASK" --json
node "$CLI" finding list --task "$TASK" --json
```

默认调度语义：

- Planner 可以一次创建多个 Intent（当前通常最多 4 个），3 个 Worker 立即领取前 3 个，
  第 4 个保持 ready 等待补位；
- Worker 正常完成或业务失败后，槽位释放并补位下一个 ready Intent；任一 Worker 预算耗尽时
  调度器停止派发新 Worker，等待在途 Worker 收尾后只执行一次 wrap-up；
- Planner 和 wrap-up 只在没有 active Worker 时运行（屏障）；
- 并发 Worker 不共享实时中间 Fact/Finding；它们只看到启动时快照。因此并行产生重复
  Finding 是预期现象，最终需要 operator 去重/verify。

要严格只跑一路或复现低资源环境时才使用：

```bash
node "$CLI" task run "$TASK" --workers 1 --max-steps 12
node "$CLI" task run "$TASK" --workers 4 --max-steps 12   # 范围 1..8
```

## 5. 需要人工审批时

如果 `autoApproveRisks` 未包含 `active`，Bash、`write`、`edit` 会挂起等待审批；`task run`
仍在运行，不要重复启动另一个 run。此时 Agent 应等待用户的明确决定：下面命令由用户执行，
或仅在用户已明确要求“由你批准这些挂起动作”时由 Agent 执行。

```bash
node "$CLI" approvals list --task "$TASK" --status pending --json
node "$CLI" approvals show <approval-id> --json
node "$CLI" approvals approve <approval-id> --note "authorized lab" --json
# 或
node "$CLI" approvals deny <approval-id> --note "not allowed" --json
```

批准后原来的 run 自动继续；拒绝则该工具不会执行。

## 6. 解读运行结果并续跑

`$LAB/run1.json` 的 `status/reason`：

| 结果 | 含义 | 下一步 |
|---|---|---|
| `paused / planner-no-new-intents` | 没有新方向 | 检查 Facts/Flag、Finding，进入验证与报告 |
| `paused / wrapup-complete` | 预算耗尽并完成 wrap-up/checkpoint | 若目标未达成，top-up + resume 同一 Task |
| `active / max-steps-reached` | 达到 `--max-steps`，预算未耗尽 | 直接再跑 `task run`，不用 resume |
| `active / aborted` | 运行取消 | 检查是否还有 active Worker/需重试；不要盲目 top-up |

查看当前进度：

```bash
node "$CLI" task show "$TASK" --json
```

重点看：

- `facts[]` 中是否已有 Flag / 明确阻塞结论；
- `intents[]` 中 `ready` / `running` / `done` / `exhausted`；
- `wrapup.phase` 与 `wrapup.reason`；
- `lastCheckpoint.summary` 是续跑的唯一摘要来源。

如果 `wrapup-complete` 且还没拿到 Flag，并且仍在用户批准的总预算上限内，Agent 直接执行
以下续跑（不需要中间再问一次）：

```bash
node "$CLI" budget top-up "$TASK" --turns 12 --tool-calls 80 --json
node "$CLI" task resume "$TASK" --json
node "$CLI" task run "$TASK" --max-steps 12 --json > "$LAB/run2.json"
```

- `budget top-up` 只允许用于 `paused` Task；保留 used/reserved，增加 limit，并重置
  wrapup phase。
- 不要创建新 Task；同 Task 的 Facts、Evidence、ready Intents 和 checkpoint 会延续。
- 预算追加有限度：如果连续两轮都没有新事实/新 Finding，或用完用户批准的预算上限，
  停止并报告未解决块，不要无限 top-up。
- `toolCalls` 耗尽不阻止 `record_fact` / `report_finding`；它们仍可在 wrap-up 中提交。
- `maxSteps` 消耗的是本轮已启动的 Planner/Worker 次数，不是墙钟时间。

## 7. 可选：核对并行是否真的发生

如果用户要求验证并发行为，读 Activity 日志中的 worker 事件：

```bash
TASK="$TASK" node --input-type=module - <<'JS'
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(`${process.env.SCREWLLUM_HOME}/screwllum.db`);
const rows = db.prepare(
  "SELECT occurred_at, kind, message FROM activity WHERE task_id = ? AND kind IN ('worker.started','worker.finished','wrapup.started','wrapup.finished') ORDER BY id"
).all(process.env.TASK);
for (const row of rows) console.log(row.occurred_at, row.kind, row.message);
db.close();
JS
```

正常表现：

- 首轮 planner 后 3 个 `worker.started` 在几毫秒内出现；
- 第 4 个 Intent 先保持 `ready`；
- 任一 Worker 完成后约几毫秒内同一个或多个 `worker-{slot}` 领取下一个 Intent；
- active Worker 数不超过 3（除非显式 `--workers`）；
- 所有 Worker 都 `finished` 后，才会出现下一轮 Planner 或 `wrapup.started`；
- 任务结果返回时没有遗漏的 in-flight Worker。

## 8. Finding 验证

Worker 的 `report_finding` 只会产生候选：

```bash
node "$CLI" finding list --task "$TASK" --json
node "$CLI" finding show <finding-id> --json
```

通常会有多个并行重复候选。选择一个证据最完整、复现描述最清晰的候选：

```bash
node "$CLI" finding verify <finding-id> \
  --note "Agent verified from persisted Evidence: <复现说明>" \
  --by agent --json

# 可附加新的复现证据
node "$CLI" finding verify <finding-id> \
  --note "Independent replay succeeded" \
  --evidence <ev-new-1>,<ev-new-2> --by agent --json
```

只有已存 Evidence 真正支持该结论时才 verify；若 JSON/工具结果不能证明，保留 candidate 并
在交付里说明缺少什么，而不是为了产生 report 强行 verified。若用户要求由人亲自确认，
则先展示候选和 Evidence，再等待用户执行 verify。

拒绝重复/不可复现候选：

```bash
node "$CLI" finding reject <duplicate-id> \
  --note "Duplicate of <verified-id>; same root cause" \
  --by agent --json
```

注意：Worker 自动生成的候选通常 `goalId: null`。verified 后 Goal 仍可能是 `open`。
如果要把目标标为 `achieved`，Agent 用证据创建一个绑定 Goal 的 consolidated Finding，
然后 verify 它：

```bash
node "$CLI" task show "$TASK" --json | tee "$LAB/task-final.json"
# 读取 goals[].id、facts[].id/evidenceRefs

node "$CLI" finding create --task "$TASK" \
  --title "<最终 Finding 标题>" --summary "<因果链和复现结论>" \
  --severity high --evidence <ev-1>,<ev-2> \
  --facts <fact-1>,<fact-2> --goal <goal-id> \
  --json > "$LAB/finding-final.json"

node "$CLI" finding verify <final-finding-id> \
  --note "Agent verified from the persisted Evidence and replay." \
  --by agent --json
```

不要把已验证的 Finding 再 `finding verify` 一次；状态机只允许 `candidate → verified/rejected`。

## 9. 生成报告并交付

报告输出到 lab 目录，不写入源码仓库：

```bash
node "$CLI" report "$TASK" --format markdown --output "$LAB/report.md"
node "$CLI" report "$TASK" --format json --output "$LAB/report.json"
node "$CLI" report "$TASK" --format markdown --verified-only \
  --output "$LAB/report-verified.md"
```

- 默认报告包含所有状态：Verified / Unverified Candidate / Rejected；
- 只有 Verified 才可作为确认漏洞；candidate 是线索；
- 报告包含 Goals、Finding 状态、verifier/note/时间、Evidence SHA-256 和 facts 数量；
- 若报告仍有 `candidate`，在交付中明确说明未验证部分。
- 需要结束任务时才执行：

```bash
node "$CLI" task close "$TASK" --result completed --json
```

## 10. 最短执行清单

```text
1. 新建独立 LAB，配置 pi/models.json + SCREWLLUM_HOME + SCREWLLUM_MODEL
2. 写 engagement.yaml：host/ports、allowedRisks [passive,active]、时间窗、预算
3. engagement create → ENG
4. 写 task.yaml：目标、授权、并行意图约束
5. task create → TASK；task start
6. Agent 执行 task run TASK --max-steps 12（默认 3 并发；不要传 --workers）
7. 后台等待，期间用 task show / budget show / finding list 观察
8. wrapup-complete 且未达成目标且仍在用户批准预算内 → Agent 直接 top-up/resume/run 同 Task
9. Agent 基于 Evidence 选出最完整的 Finding → verify；重复项 reject；证据不足则保留 candidate
10. Agent 生成 report markdown/json 到 LAB；保留 DB、Evidence、checkpoint 和报告
```
