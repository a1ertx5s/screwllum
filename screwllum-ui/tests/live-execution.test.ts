import { QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cache, type Live } from '../src/api/client'
import { applyLiveEvent, autoContinueKey, roomKey } from '../src/api/liveEvents'
import { recentLimit, clearRecentRecords } from '../src/api/liveExecution'

const at = '2026-12-27T03:00:00Z'
const sessionId = 'room-1',
  taskId = 'task-1'
const frame = { sessionId, taskId, turnId: null, nodeId: null, eventId: 'ev-1', occurredAt: at }
const budget: Live['BudgetUsage'] = {
  limits: { workers: 3, turns: 15, calls: 70 },
  activeWorkers: 0,
  usedTurns: 2,
  usedCalls: 3,
  version: 10,
  allocatedTurns: 15,
  allocatedToolCalls: 70,
  reservedTurns: 1,
  reservedCalls: 1,
  topups: 0,
}
const worker: Live['Node'] = {
  taskId,
  nodeId: 'worker',
  role: 'worker',
  round: 1,
  modelId: 'demo',
  version: 2,
  status: 'idle',
  updatedAt: at,
  label: 'Worker 01',
  assignment: '核对资料',
  waitReason: null,
  approvalId: null,
}
const key = ['execution', taskId]
const view = {
  task: { taskId, sessionId, version: 15 },
  version: 40,
  nodes: [worker],
  budget,
  intents: 30,
  facts: 5,
}
const read = () => cache.getQueryData<typeof view>(key)!
const items = (kind: string) => cache.getQueryData<{ items: unknown[] }>([kind, taskId])?.items
const record = {
  taskId,
  nodeId: 'planner',
  round: 1,
  title: '归档任务',
  summary: '核对清单',
  links: [],
  updatedAt: at,
}
const intent = (version: number, nodeId = 'planner'): Live['IntentUpdatedEvent'] => ({
  ...frame,
  type: 'intent.updated',
  nodeId,
  payload: {
    ...record,
    nodeId,
    intentId: 'i',
    version,
    status: version === 1 ? 'ready' : 'running',
    reason: null,
    dependsOn: [],
  },
})
const fact: Live['FactCreatedEvent'] = {
  ...frame,
  type: 'fact.created',
  nodeId: record.nodeId,
  payload: {
    ...record,
    version: 1,
    factId: 'f',
    source: 'inference',
    confidence: 'inferred',
    evidenceIds: ['doc'],
  },
}
const updateBudget = (version: number) =>
  applyLiveEvent({ ...frame, type: 'budget.updated', payload: { ...budget, version, usedTurns: 3 } })
const focus = (version: number): Live['SessionFocusChangedEvent'] => ({
  ...frame,
  taskId: null,
  type: 'session.focus_changed',
  payload: { activeTaskId: taskId, version },
})

afterEach(() => {
  cache.clear()
  vi.useRealTimers()
})
describe('M5 live projections', () => {
  it('patches only focus and version, ignoring stale focus and the same-version session update', async () => {
    const room = roomKey(sessionId)
    const session: Live['Session'] = {
      sessionId,
      version: 5,
      activeTaskId: null,
      title: '工作区',
      taskIds: [taskId],
      pinned: true,
      state: 'open',
      lastActivityAt: at,
      approvalMode: 'human',
      loopMode: 'single',
      maxLoopIterations: 8,
      budgetEnvelope: { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 },
    }
    const detail = {
      session,
      tasks: [view.task],
      activeTurn: { turnId: 'generating' },
      attachmentCount: 4,
    }
    cache.setQueryData(room, detail)
    const unrelated = [
      key,
      ['settings'],
      ['live-messages', sessionId],
      roomKey('other'),
      ['tasks'],
      ['notifications'],
    ]
    for (const k of unrelated) cache.setQueryData(k, {})
    cache.setQueryData(['rooms', 'all'], { items: [session] })
    await applyLiveEvent(focus(6))
    expect(cache.getQueryState(['rooms', 'all'])?.isInvalidated).toBe(true)
    const next = { ...session, ...focus(6).payload }
    cache.setQueryData(autoContinueKey(sessionId), false)
    cache.setQueryData(autoContinueKey('unrelated'), true)
    await applyLiveEvent({ ...focus(5), payload: { version: 5, activeTaskId: null } })
    await applyLiveEvent({ ...focus(6), type: 'session.updated', payload: next })
    expect(cache.getQueryState(autoContinueKey(sessionId))?.isInvalidated).toBe(true)
    expect(cache.getQueryState(autoContinueKey('unrelated'))?.isInvalidated).toBe(false)
    expect(cache.getQueryData(room)).toEqual({ ...detail, session: next })
    for (const k of [room, ...unrelated]) expect(cache.getQueryState(k)?.isInvalidated).toBe(false)
    await applyLiveEvent(focus(9))
    expect(cache.getQueryState(room)?.isInvalidated).toBe(true)
    expect(cache.getQueryData(room)).toEqual({ ...detail, session: next })
  })
  it('merges only consecutive budget versions and counts running workers independently', async () => {
    cache.setQueryData(key, view)
    await updateBudget(11)
    await updateBudget(10)
    await updateBudget(11)
    expect(read()).toEqual({ ...view, budget: { ...budget, version: 11, usedTurns: 3 } })
    await applyLiveEvent({
      ...frame,
      nodeId: 'worker',
      type: 'execution.node_updated',
      payload: { ...worker, version: 3, status: 'running' },
    })
    expect(read().budget).toMatchObject({ activeWorkers: 1, version: 11 })
    await updateBudget(14)
    expect(cache.getQueryState(key)?.isInvalidated).toBe(true)
    await applyLiveEvent({
      ...frame,
      nodeId: 'worker',
      type: 'execution.node_updated',
      payload: { ...worker, version: 4, status: 'completed' },
    })
    expect(read().budget).toMatchObject({ activeWorkers: 0, version: 11 })
    expect(cache.getQueryState(key)?.isInvalidated).toBe(true)
  })
  it('retains only confirmed intent revisions across reassignment, gaps and replay', async () => {
    cache.setQueryData(key, view)
    await applyLiveEvent({ ...intent(1), nodeId: 'wrong' })
    await applyLiveEvent({ ...intent(1), taskId: 'other' })
    expect(items('intents')).toBeUndefined()
    await applyLiveEvent(intent(1))
    await applyLiveEvent(intent(2, 'worker'))
    await applyLiveEvent(intent(2, 'worker'))
    await applyLiveEvent(intent(4, 'worker'))
    await applyLiveEvent(intent(1))
    expect(items('intents')).toEqual([intent(2, 'worker').payload])
    expect(read().intents).toBe(30)
    expect(cache.getQueryState(key)?.isInvalidated).toBe(true)
  })
  it('isolates task, node and session, deduplicates facts and clears event windows on reset', async () => {
    cache.setQueryData(key, view)
    await applyLiveEvent({ ...fact, sessionId: 'other' })
    await applyLiveEvent({ ...fact, nodeId: 'other' })
    await applyLiveEvent({ ...fact, taskId: 'other' })
    expect(items('facts')).toBeUndefined()
    await applyLiveEvent(fact)
    await applyLiveEvent({ ...fact, eventId: 'duplicate' })
    expect(items('facts')).toEqual([fact.payload])
    expect(read().facts).toBe(5)
    clearRecentRecords()
    expect(items('facts')).toEqual([])
  })
  it('keeps the newest 100 activity ids and ignores malformed or duplicate frames', async () => {
    cache.setQueryData(key, view)
    const activity = (eventId: string): Live['ActivityCreatedEvent'] => ({
      ...frame,
      eventId,
      type: 'activity.created',
      payload: {
        taskId,
        eventId,
        actor: 'engine',
        kind: 'note',
        summary: '复核',
        occurredAt: at,
        links: [],
      },
    })
    for (let n = 0; n <= recentLimit; n++) await applyLiveEvent(activity(String(n)))
    const rows = items('activity')!
    expect(rows).toHaveLength(100)
    expect(rows[0]).toEqual(activity('100').payload)
    expect(rows.at(-1)).toEqual(activity('1').payload)
    await applyLiveEvent(activity('42'))
    await applyLiveEvent({ ...activity('wrong'), eventId: 'different' })
    expect(items('activity')).toBe(rows)
    expect(cache.getQueryState(key)?.isInvalidated).toBe(false)
  })
  it('coalesces multiple tasks independently, refreshing only active execution snapshots', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn(async () => view)
    const watch = new QueryObserver(cache, { queryKey: key, queryFn: fetch, initialData: view })
    const release = watch.subscribe(() => {})
    const other = ['execution', 'other']
    cache.setQueryData(other, { ...view, task: { ...view.task, taskId: 'other' } })
    try {
      await applyLiveEvent(intent(1))
      await applyLiveEvent(fact)
      await applyLiveEvent({ ...fact, taskId: 'other', payload: { ...fact.payload, taskId: 'other' } })
      for (let n = 30; n < 120; n++) await updateBudget(n)
      expect(fetch).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(150)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(cache.getQueryState(other)?.isInvalidated).toBe(true)
      expect(cache.getQueryState(key)?.isInvalidated).toBe(false)
    } finally {
      release()
    }
  })
})
