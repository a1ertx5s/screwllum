import type { S } from '../api/client'
import { asOf, counts, mainId } from './fixtures'
import { db, detail, includesSearch, localIso } from './store'

type NodeMessage = S['NodeRecord']
type Ref = S['ResourceRef']
const sources: Ref[] = [
  { type: 'evidence', id: 'EV-030', label: '版本变更摘录' },
  { type: 'finding', id: 'F-003', label: '会话有效期超出基线' },
  { type: 'evidence', id: 'EV-034', label: '脱敏审计日志' },
]
const approvalStatus = {
  approved: '已批准',
  denied: '已拒绝',
  expired: '已过期',
  cancelled: '已撤回',
  pending: '待审批',
}

// Build one task timeline before taking a node's perspective. The same handoff
// has the same event ID, clock and sequence at both ends.
export function timeline({ task, nodes }: S['Execution']) {
  if (task.status === 'draft') return []
  const { taskId } = task
  const journal = db.activity.filter((a) => a.taskId === taskId).reverse()
  const seeded = !!counts[taskId]
  const main = taskId === mainId
  const demo = task.phase.startsWith('本地演示 · ')
  const approval = db.approvals.find(
    (a) => a.taskId === taskId && (!seeded || a.approvalId === 'APR-012'),
  )
  const [pi, planner, ...workers] = nodes.map((n) => n.label)
  const events: NodeMessage[] = []
  const at = (summary: string) =>
    journal.find((a) => a.summary === summary)?.occurredAt ?? task.updatedAt
  // Seed task times match the task activity feed. New tasks use their own journal.
  const before = (seconds: number) => localIso(Date.parse(main ? asOf : task.updatedAt) - seconds * 1000)
  const start = seeded
    ? before(54)
    : demo
      ? at('核对任务目标和预算')
      : (approval?.createdAt ?? at('任务已开始'))
  const dispatch = seeded ? before(35) : demo ? at('已分配 Worker 核对示例资料') : start
  const send = (
    id: string,
    occurredAt: string,
    sender: string,
    receiver: string,
    kind: NodeMessage['kind'],
    summary: string,
    ...links: Ref[]
  ) => {
    events.push({
      eventId: taskId + '-' + id,
      taskId,
      nodeId: nodes.find((n) => n.label === sender)?.nodeId ?? nodes[0].nodeId,
      round: nodes[0].round,
      sequence: 0,
      occurredAt,
      sender,
      receiver,
      kind,
      summary,
      links,
    })
  }

  send(
    'goal',
    start,
    pi,
    planner,
    'assignment',
    main
      ? '第 4 轮先复核会话配置，把需要人工确认的操作单独列出来。'
      : '请按任务目标安排本轮复核。\n' + detail(task).objective,
  )
  const report: Ref[] = seeded ? [{ type: 'intent', id: 'INT-012', label: '汇总复核报告' }] : []
  send(
    'plan',
    seeded ? dispatch : start,
    planner,
    pi,
    'feedback',
    seeded
      ? '前 8 项意图已完成。本轮分配 ' + workers.length + ' 项，等结果返回后再汇总报告。'
      : '收到。我会先核对授权和预算，本轮最多可分配 ' + workers.length + ' 个 Worker。',
    ...report,
  )

  if (!demo || task.progress >= 45) {
    if (!seeded)
      send(
        'dispatch',
        dispatch,
        planner,
        pi,
        'progress',
        '本轮已分配 ' + workers.length + ' 项工作，分别由 ' + workers.join('、') + ' 负责。',
      )
    // Emit all assignments before any results. Results can appear later when a
    // demo crosses the approval threshold; appending them here keeps already
    // published sequence numbers stable across incremental SSE updates.
    for (const [i, worker] of workers.entries()) {
      const assignment = nodes[i + 2].assignment
      const direction = [
        '请对照本轮快照检查响应头基线，记录已核对的事实。',
        '请复核会话有效期，保留配置快照和基线差异。',
        '请将归档的审计记录整理成草稿，写入前先申请审批。',
      ][i]
      const refs: Ref[] = seeded
        ? [{ type: 'intent', id: 'INT-' + String(i + 9).padStart(3, '0'), label: assignment }]
        : demo
          ? [{ type: 'intent', id: 'INT-00' + (i + 1), label: assignment }]
          : []
      send(
        'assign-' + i,
        dispatch,
        planner,
        worker,
        'assignment',
        seeded ? direction : '请负责「' + assignment + '」，完成后返回核对记录。',
        ...refs,
      )
      const progress = [
        '已收到核对任务，正在比对本轮快照与基线。',
        '已定位到上轮配置差异，正在比对最新快照。',
        '已整理归档条目，摘要中只保留脱敏信息和记录编号。',
      ][i]
      send(
        'progress-' + i,
        dispatch,
        worker,
        worker,
        'progress',
        seeded ? progress : '已收到任务，正在' + assignment + '。',
        ...(main ? [sources[i]] : []),
      )
    }
    for (const [i, worker] of workers.entries()) {
      const assignment = nodes[i + 2].assignment
      if (approval?.initiator === worker || (demo && task.progress < 72)) continue
      const returned = seeded
        ? before([10, 4, 2][i])
        : (approval?.createdAt ?? (demo ? at('正在整理本轮结果') : dispatch))
      if (main && i === 0)
        send(
          'result-0',
          returned,
          worker,
          planner,
          'feedback',
          '已记录响应头核对结果，正在整理本轮记录。',
          { type: 'fact', id: 'FACT-001', label: '响应头基线核对' },
        )
      else if (main && i === 1)
        send(
          'result-1',
          returned,
          worker,
          planner,
          'feedback',
          '已核对会话配置快照。空闲有效期为 60 分钟，项目基线为 30 分钟。',
          { type: 'evidence', id: 'EV-036', label: '会话配置快照' },
        )
      else
        send(
          'result-' + i,
          returned,
          worker,
          planner,
          'result',
          assignment + '已完成，核对记录已返回。',
          ...(demo ? [{ type: 'fact' as const, id: 'FACT-00' + (i + 1), label: assignment }] : []),
        )
    }
  }

  if (approval) {
    const { approvalId, createdAt, initiator, result, status, title } = approval
    const ref: Ref = { type: 'approval', id: approvalId, label: title + ' · ' + approvalStatus[status] }
    send(
      'request',
      createdAt,
      initiator,
      planner,
      'approval',
      '审计摘要已准备好。写入 audit-summary.md 需要审批，我已提交申请。',
      ref,
    )
    send(
      'notify',
      createdAt,
      planner,
      pi,
      'approval',
      initiator + ' 已提交写入申请，其他核对可以继续。',
      ref,
    )
    if (result) {
      const outcome = '写入申请' + approvalStatus[status] + '。' + result.effect + '。'
      send('decision', result.decidedAt, planner, initiator, 'result', outcome)
      send('decision-notify', result.decidedAt, planner, pi, 'result', outcome)
    }
  }
  if (demo && task.progress >= 90)
    send('collect', at('正在整理本轮结果'), pi, pi, 'progress', '已收到各节点的反馈，正在整理本轮结果。')
  if (task.status === 'completed')
    send('complete', task.updatedAt, pi, planner, 'result', '本轮复核已完成，执行记录已归档。')
  for (const a of journal) {
    if (a.actor === '操作员' && ['已暂停任务', '已继续任务', '任务已提前结束'].includes(a.summary))
      send(a.eventId, a.occurredAt, '系统', '全部节点', 'progress', a.summary)
  }
  return events
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
    .map((r, i) => ({ ...r, sequence: i + 1 }))
}

export function nodeHistory(
  execution: S['Execution'],
  node: S['Node'],
  q: URLSearchParams,
): S['NodeRecordPage'] {
  const all = timeline(execution)
    .filter((r) => r.nodeId === node.nodeId || r.receiver === node.label || r.receiver === '全部节点')
    .map((r) => ({ ...r, nodeId: node.nodeId }))
    .filter(
      (r) =>
        (!q.has('round') || r.round === Number(q.get('round'))) &&
        includesSearch(
          q,
          r.eventId,
          r.sender,
          r.receiver,
          r.summary,
          ...r.links.map((l) => l.id + ' ' + l.label),
        ),
    )
  const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 20))
  const end = q.has('cursor')
    ? Math.max(
        0,
        all.findIndex((r) => r.eventId === q.get('cursor')),
      )
    : all.length
  const start = Math.max(0, end - limit)
  return {
    items: all.slice(start, end),
    total: all.length,
    nextCursor: start ? all[start].eventId : null,
  }
}
