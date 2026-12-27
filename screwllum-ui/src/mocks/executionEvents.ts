import { publishApproval } from './business'
import type { S, Task } from '../api/client'
import { publish } from './events'
import { triggerContinuation } from './turns'
import { records } from './execution'
import { timeline } from './nodeHistory'
import { db, getSession, log, save } from './store'

// Take the same pre-change view as the HTTP history endpoint. This also works
// immediately after a reload, even if old messages have left the replay buffer.
export function beginExecution(task: Task) {
  const { taskId, sessionId } = task
  const session = getSession(sessionId)!
  const sessionVersion = session.version
  const previousStatus = task.status
  const approvals = new Map(
    db.approvals.filter((a) => a.taskId === taskId).map((a) => [a.approvalId, a.version]),
  )
  const before = records(task, db)
  const seen = new Set(timeline(before.execution).map((r) => r.eventId))
  const messages = new Map(
    db.messages.filter((m) => m.taskId === taskId).map((m) => [m.messageId, m.version]),
  )
  const scope = { taskId, sessionId, turnId: null, nodeId: null }
  return (summary: string, actor?: string) => {
    log(task, summary, actor)
    const changedApprovals = db.approvals.filter(
      (a) => a.taskId === taskId && approvals.get(a.approvalId) !== a.version,
    )
    if (changedApprovals.length) {
      db.activity[0].kind = 'approval'
      db.activity[0].links = changedApprovals.map((a) => ({
        type: 'approval',
        id: a.approvalId,
        label: a.title,
      }))
    }
    const { execution, intents, facts, activity } = records(task, db)
    const changes = [activity[0]]
    function nodeActivity(nodeId: string, text: string, link: S['ResourceRef']) {
      const node = execution.nodes.find((n) => n.nodeId === nodeId)!
      const item: S['Activity'] = {
        taskId,
        actor: node.label,
        eventId: crypto.randomUUID(),
        kind: link.type === 'intent' ? 'intent' : 'node',
        occurredAt: task.updatedAt,
        summary: text,
        links: [link],
      }
      db.activity.unshift(item)
      changes.push(item)
    }
    publish({ ...scope, type: 'task.updated', payload: task })
    for (const node of execution.nodes) {
      publish({ ...scope, nodeId: node.nodeId, type: 'execution.node_updated', payload: node })
    }
    for (const intent of intents) {
      const old = before.intents.find((i) => i.intentId === intent.intentId)
      if (!old)
        nodeActivity(intent.nodeId, '接收任务 · ' + intent.title, {
          type: 'intent',
          id: intent.intentId,
          label: intent.title,
        })
      if (!old || old.status !== intent.status || old.reason !== intent.reason)
        publish({ ...scope, nodeId: intent.nodeId, type: 'intent.updated', payload: intent })
    }
    for (const fact of facts) {
      if (!before.facts.some((f) => f.factId === fact.factId)) {
        nodeActivity(fact.nodeId, '返回记录 · ' + fact.title, {
          type: 'fact',
          id: fact.factId,
          label: fact.title,
        })
        publish({ ...scope, nodeId: fact.nodeId, type: 'fact.created', payload: fact })
      }
    }
    publish({ ...scope, type: 'budget.updated', payload: execution.budget })
    for (const payload of changes) publish({ ...scope, type: 'activity.created', payload })
    for (const record of timeline(execution)) {
      if (!seen.has(record.eventId))
        publish({ ...scope, nodeId: record.nodeId, type: 'execution.message', payload: record })
    }
    for (const m of db.messages) {
      if (m.taskId === taskId && m.role === 'assistant' && messages.get(m.messageId) !== m.version)
        publish({ ...scope, turnId: m.turnId, type: 'assistant.message', payload: m })
    }
    if (session.version !== sessionVersion)
      publish({ ...scope, taskId: null, type: 'session.updated', payload: session })
    for (const a of changedApprovals) publishApproval(a)
    if (previousStatus !== task.status && ['completed', 'failed', 'cancelled'].includes(task.status))
      triggerContinuation(sessionId)
    save()
  }
}
