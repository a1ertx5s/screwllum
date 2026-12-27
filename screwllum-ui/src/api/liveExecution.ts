import type { Query } from '@tanstack/react-query'
import { cache, type Live } from './client'
import { patch, pending } from './eventCache'

type Execution = Live['Execution']
type RecordEvent = Extract<
  Live['EventEnvelope'],
  { type: 'intent.updated' | 'fact.created' | 'activity.created' }
>
type Recent<T> = { items: T[]; total: number; nextCursor: null }
export const recentLimit = 100

// Events arrive as separate browser tasks. A short, fixed window also batches
// frames replayed across multiple turns of the event loop without delaying the cursor.
const scheduled = new WeakSet<object>()
function refreshExecution(taskId: string) {
  refreshPages('execution', taskId)
}
// Never splice frames into a filtered or paged response. Preserve server sort,
// totals and cursors by reconciling only observed pages after a burst.
function refreshPages(...prefix: string[]) {
  for (const query of cache.getQueryCache().findAll({ queryKey: prefix })) schedule(query)
}
function schedule(query: Query) {
  const { queryKey } = query
  if (!query.isActive()) {
    query.invalidate()
    return
  }
  if (scheduled.has(query)) return
  scheduled.add(query)
  setTimeout(async () => {
    // Do not cancel a snapshot repeatedly during a burst. One trailing read
    // includes any changes made while an older snapshot was in flight.
    if (query.state.fetchStatus === 'fetching') await query.promise?.catch(() => undefined)
    scheduled.delete(query)
    if (cache.getQueryCache().find({ queryKey, exact: true }) !== query) return
    void cache.invalidateQueries({ queryKey, exact: true, refetchType: 'active' })
  }, 100)
}

export async function budgetChanged(event: Live['BudgetUpdatedEvent']) {
  const { taskId, payload: budget } = event
  if (!taskId || event.nodeId !== null) return
  const key = ['execution', taskId]
  await pending(...key)
  const current = cache.getQueryData<Execution>(key)
  if (!current?.budget) return refreshExecution(taskId)
  if (current.task && current.task.sessionId !== event.sessionId) return
  if (budget.version <= current.budget.version) return
  if (budget.version !== current.budget.version + 1) return refreshExecution(taskId)
  patch(key, { ...current, budget })
}

export async function nodeChanged(node: Live['Node']) {
  const key = ['execution', node.taskId]
  await pending(...key)
  const view = cache.getQueryData<Execution>(key)
  const old = view?.nodes.find((n) => n.nodeId === node.nodeId && n.round === node.round)
  if (!view || !old) return refreshExecution(node.taskId)
  if (old.version >= node.version) return
  const nodes = view.nodes.map((n) => (n === old ? node : n))
  const activeWorkers = nodes.filter((n) => n.role === 'worker' && n.status === 'running').length
  patch(key, { ...view, nodes, budget: { ...view.budget, activeWorkers } })
}

function prepend<T>(key: string[], item: T, previous: T[]) {
  const items = [item, ...previous.slice(0, recentLimit - 1)]
  cache.setQueryData<Recent<T>>(key, { items, total: items.length, nextCursor: null })
}

export function recordChanged(event: RecordEvent) {
  const { taskId } = event
  if (!taskId || taskId !== event.payload.taskId) return
  const execution = cache.getQueryData<Execution>(['execution', taskId])
  if (execution?.task && execution.task.sessionId !== event.sessionId) return
  if (event.type === 'activity.created') {
    const row = event.payload
    if (event.nodeId !== null || row.eventId !== event.eventId) return
    const key = ['activity', taskId]
    const items = cache.getQueryData<Recent<Live['Activity']>>(key)?.items ?? []
    if (items.some((item) => item.eventId === row.eventId)) return
    prepend(key, row, items)
    refreshPages('taskRecords', taskId, 'activity')
    if (row.kind === 'evidence' || row.kind === 'finding') {
      refreshPages('taskRecords', taskId, row.kind === 'evidence' ? 'library' : 'issues')
      refreshPages(row.kind + '-list')
      refreshPages('evidence-options', taskId)
      if (row.kind === 'evidence') {
        for (const query of cache.getQueryCache().findAll({ queryKey: ['evidence'] })) {
          if ((query.state.data as Live['Evidence'] | undefined)?.taskId === taskId) schedule(query)
        }
      }
      refreshPages('dashboard')
      refreshPages('todos')
      if (row.kind === 'evidence') refreshPages('trend')
      refreshExecution(taskId)
    }
    if (['evidence', 'finding', 'report', 'approval'].includes(row.kind)) refreshPages('reports')
    return
  }
  if (!event.nodeId || event.nodeId !== event.payload.nodeId) return
  if (event.type === 'fact.created') {
    const row = event.payload
    const key = ['facts', taskId]
    const items = cache.getQueryData<Recent<Live['Fact']>>(key)?.items ?? []
    if (items.some((item) => item.factId === row.factId)) return
    if (row.version === 1) prepend(key, row, items)
    refreshPages('taskRecords', taskId, 'facts')
    refreshPages('trend')
  } else {
    const row = event.payload
    const key = ['intents', taskId]
    const items = cache.getQueryData<Recent<Live['Intent']>>(key)?.items ?? []
    const previous = items.find((item) => item.intentId === row.intentId)
    if (previous && previous.version >= row.version) return
    refreshPages('taskRecords', taskId, 'intents')
    if (row.version === (previous?.version ?? 0) + 1)
      prepend(
        key,
        row,
        items.filter((item) => item !== previous),
      )
  }
  // The bounded window cannot establish global totals, even on a contiguous stream.
  refreshExecution(taskId)
}

// Drop the SSE deduplication window. Active result pages reload through normal invalidation.
export function clearRecentRecords() {
  for (const kind of ['intents', 'facts', 'activity'])
    cache.setQueriesData({ queryKey: [kind] }, { items: [], total: 0, nextCursor: null })
}
