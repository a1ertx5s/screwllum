import { patch, pending } from './eventCache'
import type { InfiniteData } from '@tanstack/react-query'
import { cache, type S, type Task } from './client'

type Execution = S['Execution']
type History = InfiniteData<S['NodeRecordPage']>
type RecordEvent = S['IntentUpdatedEvent'] | S['FactCreatedEvent'] | S['ActivityCreatedEvent']
const invalidate = (...queryKey: string[]) => cache.invalidateQueries({ queryKey })

export async function refreshExecution(taskId: string) {
  await Promise.all(
    ['task', 'execution', 'node', 'intents', 'facts', 'activity'].map((k) => invalidate(k, taskId)),
  )
}

export async function updateTask(task: Task) {
  const { taskId, sessionId, version } = task
  await Promise.all([
    pending('tasks'),
    pending('task', taskId),
    pending('session', sessionId),
    pending('execution', taskId),
  ])
  const inRoom = (item: Task) => item.taskId === taskId && item.sessionId === sessionId
  const newer = (item: Task) => inRoom(item) && version > item.version
  const replace = (item: Task) => (newer(item) ? task : item)
  const current =
    cache.getQueryData<S['TaskDetail']>(['task', taskId])?.task ??
    cache.getQueryData<Execution>(['execution', taskId])?.task ??
    cache.getQueryData<S['TaskPage']>(['tasks'])?.items.find(inRoom) ??
    cache.getQueryData<S['SessionDetail']>(['session', sessionId])?.tasks.find(inRoom)
  if (current && !inRoom(current)) return
  patch<S['TaskDetail']>(['task', taskId], (d) => {
    if (!d || !newer(d.task)) return
    const ended = ['completed', 'cancelled', 'failed'].includes(task.status)
    return { ...d, task, endedAt: ended ? task.updatedAt : d.endedAt }
  })
  patch<Execution>(['execution', taskId], (e) =>
    e && newer(e.task) ? { ...e, task, version: Math.max(e.version, version) } : undefined,
  )
  patch<S['SessionDetail']>(['session', sessionId], (room) =>
    room && room.tasks.some(newer) ? { ...room, tasks: room.tasks.map(replace) } : undefined,
  )
  patch<S['TaskPage']>(['tasks'], (page) => {
    const old = page?.items.find(newer)
    if (!page || !old) return
    const counts = { ...page.counts }
    counts[old.status]--
    counts[task.status]++
    counts.pendingApproval += Number(!!task.pendingApprovals) - Number(!!old.pendingApprovals)
    return { ...page, counts, items: page.items.map(replace) }
  })
  if (current && !newer(current)) return
  // Report eligibility and freshness depend on the task's first activity and updatedAt.
  const updates = [invalidate('reports')]
  const gap = current && version > current.version + 1
  if (gap) updates.push(refreshExecution(taskId))
  else if (['cancelled', 'failed'].includes(task.status)) updates.push(invalidate('task', taskId))

  const closed = current?.pendingApprovalIds.filter((id) => !task.pendingApprovalIds.includes(id)) ?? []
  if (closed.length && !gap) updates.push(invalidate('node', taskId))
  // Approval queues and notification preferences are handled by their own frames.
  if (!current || current.pendingApprovals === task.pendingApprovals)
    updates.push(invalidate('dashboard'))
  await Promise.all(updates)
}

function mergeHistory(history: History, record: S['NodeRecord']): History {
  if (history.pages.some((page) => page.items.some((r) => r.eventId === record.eventId))) return history
  // Pages run newest to oldest, but rows within each page are chronological.
  const pageIndex = history.pages.findIndex(
    (page) => !page.items.length || page.items[0].sequence <= record.sequence,
  )
  const target = pageIndex < 0 ? history.pages.length - 1 : pageIndex
  return {
    ...history,
    pages: history.pages.map((page, i) => ({
      ...page,
      total: page.total + 1,
      items: i === target ? [...page.items, record].sort((a, b) => a.sequence - b.sequence) : page.items,
    })),
  }
}

async function appendMessage(event: S['ExecutionMessageEvent'], nodes: Execution['nodes']) {
  const { taskId, payload: record } = event
  if (record.eventId !== event.eventId) return
  // A handoff is a single event in the stream, visible at both ends.
  for (const node of nodes) {
    if (
      node.round !== record.round ||
      (node.nodeId !== record.nodeId &&
        node.label !== record.receiver &&
        node.label !== record.sender &&
        record.receiver !== '全部节点')
    )
      continue
    const key = ['node', taskId, node.nodeId]
    await pending(...key)
    patch<History>(
      key,
      (history) => history && mergeHistory(history, { ...record, nodeId: node.nodeId }),
    )
  }
}

async function updateRecords(event: RecordEvent) {
  const { taskId } = event
  const kind =
    event.type === 'intent.updated' ? 'intents' : event.type === 'fact.created' ? 'facts' : 'activity'
  const key = [kind, taskId]
  await pending(...key)
  type Item = RecordEvent['payload']
  const id = (item: Item) =>
    'intentId' in item ? item.intentId : 'factId' in item ? item.factId : item.eventId
  const next = event.payload
  const page = cache.getQueryData<{ items: Item[]; total: number }>(key)
  if (!page) {
    // A session card only subscribes to the summary. The next task visit
    // will get counts from its snapshot, without guessing which rows are new.
    void cache.invalidateQueries({ queryKey: ['execution', taskId], refetchType: 'none' })
    return
  }
  const old = page.items.find((row) => id(row) === id(next))
  if (old && (!('version' in old) || !('version' in next) || old.version >= next.version)) return
  if (old && 'version' in old && 'version' in next && next.version > old.version + 1)
    return invalidate(...key)
  const items = old
    ? page.items.map((row) => (row === old ? next : row))
    : kind === 'activity'
      ? [next, ...page.items].sort(
          (a, b) =>
            Date.parse((b as S['Activity']).occurredAt) - Date.parse((a as S['Activity']).occurredAt),
        )
      : [...page.items, next]
  const total = page.total + Number(!old)
  patch(key, { ...page, items, total })
  patch<Execution>(['execution', taskId], (e) => e && { ...e, [kind]: total })
}

export async function applyExecutionEvent(event: S['EventEnvelope']) {
  switch (event.type) {
    case 'loop.finished':
      if (event.taskId) await refreshExecution(event.taskId)
      return
    case 'task.updated':
      if (event.taskId === event.payload.taskId && event.sessionId === event.payload.sessionId)
        await updateTask(event.payload)
      return
    case 'execution.node_updated':
    case 'execution.message':
    case 'budget.updated':
    case 'activity.created':
    case 'intent.updated':
    case 'fact.created':
      break
    default:
      return
  }
  const { taskId, nodeId, payload } = event
  if ('taskId' in payload && taskId !== payload.taskId) return
  if ('nodeId' in payload && nodeId !== payload.nodeId) return
  const key = ['execution', taskId]
  await pending(...key)
  const execution = cache.getQueryData<Execution>(key)
  if (!execution) {
    // Unopened tasks have no topology yet. Mark any residual records stale once
    // so an old thread never masks a new snapshot when the task is reopened.
    if (event.type === 'execution.message') await invalidate('node', taskId)
    if (event.type === 'intent.updated') await invalidate('intents', taskId)
    if (event.type === 'fact.created') await invalidate('facts', taskId)
    if (event.type === 'activity.created') await invalidate('activity', taskId)
    return
  }
  if (execution.task.sessionId !== event.sessionId) return
  if (nodeId) {
    const node = execution.nodes.find((n) => n.nodeId === nodeId)
    if (!node) return refreshExecution(taskId)
    if ('round' in payload && node.round !== payload.round) {
      if (node.round < payload.round) await refreshExecution(taskId)
      return
    }
    if (event.type === 'execution.node_updated') {
      const next = event.payload
      if (node.version >= next.version) return
      if (next.version > node.version + 1) return refreshExecution(taskId)
      patch<Execution>(
        key,
        (e) => e && { ...e, nodes: e.nodes.map((n) => (n.nodeId === nodeId ? next : n)) },
      )
      return
    }
    if (event.type === 'execution.message') return appendMessage(event, execution.nodes)
  }
  if (event.type === 'budget.updated') {
    const next = event.payload
    const old = execution.budget
    if (old.version >= next.version) return
    if (next.version > old.version + 1 || old.limits.workers !== next.limits.workers)
      return refreshExecution(taskId)
    patch<Execution>(key, { ...execution, budget: next })
  }
  if (
    event.type === 'activity.created' ||
    event.type === 'intent.updated' ||
    event.type === 'fact.created'
  )
    await updateRecords(event)
}
