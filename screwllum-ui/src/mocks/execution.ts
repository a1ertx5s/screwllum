import type { S, Task } from '../api/client'
import { asOf, sampleTime, counts, mainId, config, type Workspace } from './fixtures'

export function records(t: Task, db: Workspace) {
  const { taskId } = t
  const effective = db.configs[taskId] ?? config
  const waitingNode = db.approvals.find((a) => a.taskId === taskId && a.status === 'pending')?.nodeId
  const size = counts[taskId] ?? 0
  const phase = taskId === mainId ? 4 : size ? 3 : 1
  const demo = t.phase.startsWith('本地演示 · ')
  // A lower concurrency limit queues work. It cannot erase assigned nodes and history.
  const assigned = db.activity.filter((a) => a.taskId === taskId && a.kind === 'intent').length
  const count =
    (size ? 3 : assigned) ||
    Math.max(Math.min(3, effective.budget.workers), Number(waitingNode?.slice(1) ?? 0))
  const workers = size
    ? ['响应头基线核对', '会话配置复核', '审计摘要整理']
    : Array.from({ length: count }, (_, i) =>
        i === count - 1 ? '整理复核摘要' : i === 0 ? '核对授权范围' : '整理资料清单',
      )
  const nodes: S['Node'][] = ['Pi Engine', 'Planner', 'Worker 01', 'Worker 02', 'Worker 03']
    .slice(0, 2 + count)
    .map((label, i) => {
      const waiting = 'w' + (i - 1) === waitingNode
      function status(): S['Node']['status'] {
        if (t.status === 'cancelled' || t.status === 'failed') return t.status
        if (t.status === 'completed') return 'completed'
        if (t.status === 'draft') return 'idle'
        if (waiting || (demo && i === 0 && t.pendingApprovals && t.status === 'active')) return 'waiting'
        if (demo && i > 1 && t.progress >= 72) return 'completed'
        if (demo && i === 1 && t.progress >= 90) return 'completed'
        if (t.status === 'paused') return 'paused'
        if (demo && i === 1 && t.progress === 72 && !waitingNode) return 'running'
        if (i === 1 && (size || (demo && t.progress >= 45))) return 'waiting'
        if (i > 1 && i - 1 > effective.budget.workers) return 'queued'
        if (demo && i > 1 && t.progress < 45) return 'queued'
        return 'running'
      }
      return {
        label,
        taskId,
        nodeId: ['pi', 'planner', 'w1', 'w2', 'w3'][i],
        round: phase,
        role: i === 0 ? 'pi' : i === 1 ? 'planner' : 'worker',
        modelId: effective.models[i === 0 ? 'pi' : i === 1 ? 'planner' : 'worker'],
        assignment: ['任务调度', '任务规划', ...workers][i],
        status: status(),
        approvalId: waiting ? t.pendingApprovalIds[0] : null,
        waitReason: waiting ? '等待写入审批' : null,
        version: t.version,
        updatedAt: t.updatedAt,
      }
    })
  const base = { taskId, round: phase, links: [], version: 1, updatedAt: asOf }
  const intents: S['Intent'][] = Array.from({ length: size ? 12 : 0 }, (_, i) => ({
    ...base,
    version:
      1 +
      Number(i === 10 && taskId === mainId && !t.pendingApprovals) +
      Number(i >= 8 && t.status === 'cancelled'),
    intentId: 'INT-' + String(i + 1).padStart(3, '0'),
    nodeId: i === 11 ? 'planner' : 'w' + (((i >= 8 ? i - 8 : i) % 3) + 1),
    links:
      i >= 8 && i < 11
        ? [
            {
              type: 'fact',
              id: 'FACT-00' + (i - 7),
              label: ['响应头基线核对', '归档版本确认', '资料有效期比对'][i - 8],
            },
          ]
        : [],
    title: [
      '材料范围确认',
      '清单版本复查',
      '基线文档核对',
      '事件时间校准',
      '整理资料目录',
      '文档完整性检查',
      '归档记录比对',
      '审批历史核对',
      ...workers,
      '汇总复核报告',
    ][i],
    summary: '对照已有资料整理本步骤的复核结果，记录来源与版本。',
    status:
      t.status === 'completed' || i < 8
        ? 'done'
        : t.status === 'cancelled'
          ? 'cancelled'
          : i === 10 && t.pendingApprovals
            ? 'blocked'
            : i < 11
              ? 'running'
              : 'pending',
    reason: i === 10 && t.pendingApprovals ? '等待写入审批' : null,
    dependsOn: [],
  }))
  const facts: S['Fact'][] = Array.from({ length: Math.floor(size / 2) }, (_, i) => ({
    ...base,
    updatedAt: sampleTime(Object.keys(counts).indexOf(taskId), i),
    factId: 'FACT-' + String(i + 1).padStart(3, '0'),
    nodeId: 'w' + ((i % 3) + 1),
    title: ['响应头基线核对', '归档版本确认', '资料有效期比对', '时间记录确认'][i % 4],
    summary: '已对照资料清单和版本记录完成核对。',
    source: 'operator_input',
    confidence: 'observed',
    evidenceIds: [
      ['EV-', 'API-', 'DOC-'][Object.keys(counts).indexOf(taskId)] + String(size - i).padStart(3, '0'),
    ],
  }))
  // Local walkthroughs build up a real, navigable list as each assignment returns.
  if (demo && t.progress >= 45) {
    const approval = db.approvals.find((a) => a.taskId === taskId)
    const source = db.collected.findLast((r) => r.item.taskId === taskId)?.item
    const assignedAt = db.activity.find(
      (a) => a.taskId === taskId && a.summary === '已分配 Worker 核对示例资料',
    )?.occurredAt
    for (const [i, node] of nodes.slice(2).entries()) {
      const reviewed = approval?.nodeId === node.nodeId
      const returned =
        t.progress >= 72 && (!reviewed || !['pending', 'cancelled'].includes(approval.status))
      const receivedAt =
        (reviewed ? approval.result?.decidedAt : approval?.createdAt) ??
        db.activity.find((a) => a.taskId === taskId && a.summary === '正在整理本轮结果')?.occurredAt
      const factId = 'FACT-00' + (i + 1)
      const title = node.assignment
      const summary =
        reviewed && approval.result ? approval.result.effect : title + '，已返回本轮复核记录。'
      intents.push({
        ...base,
        title,
        nodeId: node.nodeId,
        intentId: 'INT-00' + (i + 1),
        updatedAt:
          (returned
            ? receivedAt
            : node.approvalId
              ? approval?.createdAt
              : t.status === 'cancelled'
                ? t.updatedAt
                : assignedAt) ?? t.updatedAt,
        version: 1 + Number(reviewed) + Number(returned || t.status === 'cancelled'),
        summary: returned ? summary : '根据本轮任务目标' + title + '。',
        status: returned
          ? 'done'
          : t.status === 'cancelled'
            ? 'cancelled'
            : node.approvalId
              ? 'blocked'
              : 'running',
        reason: node.waitReason,
        dependsOn: [],
        links: returned ? [{ type: 'fact', id: factId, label: title }] : [],
      })
      if (returned)
        facts.push({
          ...base,
          title,
          summary,
          nodeId: node.nodeId,
          factId,
          updatedAt: receivedAt ?? t.updatedAt,
          source: 'operator_input',
          confidence: 'observed',
          evidenceIds: source?.nodeId === node.nodeId ? [source.evidenceId] : [],
        })
    }
  }
  const activity: S['Activity'][] = [...db.activity.filter((x) => x.taskId === taskId)]
  if (size) {
    const feed = [
      [
        taskId === mainId ? 'Worker 03' : 'Planner',
        taskId === mainId ? '请求审批：写入审计摘要' : '已归档复核结果',
      ],
      ['Worker 02', '已采集证据：会话配置快照'],
      ['Worker 01', '记录事实：响应头基线核对'],
      ['Planner', '分配本轮复核意图'],
      ['Pi Engine', '同步任务进度'],
    ]
    feed.forEach(([actor, summary], i) =>
      activity.push({
        taskId,
        actor,
        summary,
        kind: 'node',
        eventId: 'evt-' + i,
        occurredAt: asOf.replace('32:18', ['32:18', '32:14', '32:08', '31:43', '31:24'][i]),
        links: i === 2 ? [{ type: 'fact', id: 'FACT-001', label: '响应头基线核对' }] : [],
      }),
    )
  }
  const step = !demo ? 0 : [15, 45, 72, 90, 100].filter((n) => t.progress >= n).length
  const execution: S['Execution'] = {
    task: t,
    nodes,
    edges: nodes.slice(1).map((n) => ({
      from: n.role === 'planner' ? 'pi' : 'planner',
      to: n.nodeId,
      label: n.assignment,
    })),
    budget: {
      limits: effective.budget,
      usedTurns: size ? 12 : Math.min(step, effective.budget.turns),
      usedCalls: size
        ? 38
        : Math.min(intents.length + facts.length + Number(step >= 4), effective.budget.calls),
      activeWorkers: nodes.filter((n) => n.role === 'worker' && n.status === 'running').length,
      version: t.version,
    },
    intents: intents.length,
    facts: facts.length,
    evidence: size + db.collected.filter((r) => r.item.taskId === taskId).length,
    findings: db.findings.filter((f) => f.taskId === taskId).length,
    activity: activity.length,
    version: t.version,
  }
  return { execution, intents, facts, activity }
}
