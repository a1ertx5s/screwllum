import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import type { InfiniteData } from '@tanstack/react-query'
import { api, cache, changeTask, unwrap, type S } from '../src/api/client'
import { EventCursor } from '../src/api/events'
import { applyExecutionEvent } from '../src/api/executionEvents'
import { handlers, resetMocks } from '../src/mocks/handlers'
import { db, getTask, initialCursor } from '../src/mocks/store'
import { advanceWalkthrough } from '../src/mocks/tasks'
import { finish } from '../src/mocks/approvals'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  resetMocks()
  cache.clear()
})
afterAll(() => server.close())

const sessionId = 'nebula'
type History = InfiniteData<S['NodeRecordPage']>
const execution = (id: string) => cache.getQueryData<S['Execution']>(['execution', id])!
const history = (id: string, node: string) => cache.getQueryData<History>(['node', id, node])!
const step = (id: string) => advanceWalkthrough(id, getTask(id)!.version)

async function draft(name: string, readOnly = false) {
  const detail = await unwrap(
    api.POST('/tasks', {
      headers: { 'X-Demo-Walkthrough': '1' },
      body: {
        name,
        objective: name + '的目标',
        sessionId,
        clientRequestId: crypto.randomUUID(),
        attachmentIds: [],
        kind: 'general',
        engagementId: readOnly ? 'AUTH-039' : 'AUTH-048',
        engagementVersion: readOnly ? 2 : 3,
        defaultsVersion: 1,
      },
    }),
  )
  const { taskId } = detail.task
  const params = { path: { taskId } }
  cache.setQueryData(['task', taskId], detail)
  const data = await unwrap(api.GET('/tasks/{taskId}/execution', { params }))
  cache.setQueryData(['execution', taskId], data)
  for (const key of ['intents', 'facts', 'activity'])
    cache.setQueryData([key, taskId], { items: [], total: 0, nextCursor: null })
  for (const node of data.nodes)
    cache.setQueryData(['node', taskId, node.nodeId], {
      pages: [{ items: [], total: 0, nextCursor: null }],
      pageParams: [undefined],
    })
  return detail.task
}

function consume() {
  const cursor = new EventCursor(initialCursor)
  let index = 0
  return async () => {
    while (index < db.events.length) await cursor.accept(db.events[index++])
  }
}

describe('execution events', () => {
  it('keeps concurrent tasks, node IDs and counters separate in one session', async () => {
    const a = await draft('甲'),
      b = await draft('乙', true)
    const id = a.taskId,
      other = b.taskId
    cache.setQueryData(['tasks'], await unwrap(api.GET('/tasks')))
    cache.setQueryData(
      ['session', sessionId],
      await unwrap(api.GET('/sessions/{sessionId}', { params: { path: { sessionId } } })),
    )
    const sync = consume()
    await changeTask(a, 'start')
    await changeTask(b, 'start')
    expect(await step(id)).toBe(true)
    await sync()
    expect(execution(id).budget).toMatchObject({ activeWorkers: 3, usedTurns: 2, usedCalls: 3 })
    expect(execution(other).budget.activeWorkers).toBe(0)
    expect(history(id, 'w1').pages[0].items).toHaveLength(2)
    expect(history(other, 'w1').pages[0].items).toHaveLength(0)
    expect(history(id, 'planner').pages[0].items[0].summary).toContain('甲的目标')
    expect(history(other, 'planner').pages[0].items[0].summary).toContain('乙的目标')
    expect(await step(id)).toBe(true)
    expect(await step(id)).toBe(false)
    for (let i = 0; i < 3; i++) expect(await step(other)).toBe(true)
    await sync()
    const page = cache.getQueryData<S['TaskPage']>(['tasks'])!
    expect(page.counts).toEqual((await unwrap(api.GET('/tasks'))).counts)
    expect(
      cache.getQueryData<S['SessionDetail']>(['session', sessionId])!.tasks.find((t) => t.taskId === id)
        ?.progress,
    ).toBe(72)
    expect(execution(other).task.status).toBe('completed')
    expect(execution(id)).toMatchObject({ intents: 3, facts: 2, task: { pendingApprovals: 1 } })
    expect(execution(id).nodes.at(-1)?.status).toBe('waiting')
    expect(history(other, 'w3').pages[0].items.some((m) => m.kind === 'approval')).toBe(false)
    finish(db.approvals[0], 'approved')
    await sync()
    expect(await step(id)).toBe(true)
    expect(await step(id)).toBe(true)
    await sync()
    for (const taskId of [id, other]) {
      const params = { path: { taskId } }
      expect(execution(taskId)).toEqual(await unwrap(api.GET('/tasks/{taskId}/execution', { params })))
      expect(cache.getQueryData(['activity', taskId])).toEqual(
        await unwrap(api.GET('/tasks/{taskId}/activity', { params })),
      )
      expect(cache.getQueryData(['intents', taskId])).toEqual(
        await unwrap(api.GET('/tasks/{taskId}/intents', { params })),
      )
      expect(cache.getQueryData(['facts', taskId])).toEqual(
        await unwrap(api.GET('/tasks/{taskId}/facts', { params })),
      )
      for (const nodeId of ['w1', 'w2', 'pi', 'planner']) {
        const snapshot = await unwrap(
          api.GET('/tasks/{taskId}/nodes/{nodeId}/events', { params: { path: { taskId, nodeId } } }),
        )
        expect(history(taskId, nodeId).pages[0].items.map((m) => m.eventId)).toEqual(
          snapshot.items.map((m) => m.eventId),
        )
      }
    }
    expect(new Set(db.events.map((e) => e.eventId)).size).toBe(db.events.length)
  })

  it('merges both perspectives once across history pages, ignoring foreign scopes and older rounds', async () => {
    const task = await draft('甲'),
      id = task.taskId
    await changeTask(task, 'start')
    await step(id)
    const frames = db.events.filter((e) => e.type === 'execution.message')
    expect(frames.every((e) => e.eventId === e.payload.eventId)).toBe(true)
    const handoff = frames.find((e) => e.payload.receiver === 'Worker 01')!
    const [goal, plan, dispatch] = frames
    cache.setQueryData<History>(['node', id, 'planner'], {
      pages: [
        { items: [dispatch.payload], total: 2, nextCursor: dispatch.eventId },
        { items: [{ ...goal.payload, nodeId: 'planner' }], total: 2, nextCursor: null },
      ],
      pageParams: [undefined, dispatch.eventId],
    })
    for (const event of [handoff, plan, goal, handoff]) await applyExecutionEvent(event)
    expect(history(id, 'planner').pages.map((p) => p.items.map((x) => x.sequence))).toEqual([
      [3, 4],
      [1, 2],
    ])
    expect(history(id, 'planner').pageParams).toEqual([undefined, dispatch.eventId])
    expect(history(id, 'w1').pages[0].items).toEqual([{ ...handoff.payload, nodeId: 'w1' }])
    expect(history(id, 'w2').pages[0].items).toEqual([])
    await applyExecutionEvent({ ...dispatch, sessionId: 'docs' })
    await applyExecutionEvent({ ...dispatch, nodeId: 'w2' })
    await applyExecutionEvent({ ...dispatch, payload: { ...dispatch.payload, round: 0 } })
    await applyExecutionEvent({ ...dispatch, eventId: 'wrong-id' })
    expect(history(id, 'pi').pages[0].items.map((m) => m.eventId)).toEqual([goal.eventId, plan.eventId])
  })

  it('keeps monotonic versions and targets recovery to the affected task', async () => {
    const task = await draft('甲'),
      other = await draft('乙')
    const id = task.taskId
    await changeTask(task, 'start')
    await step(id)
    const events = db.events
      .filter((e) => e.type === 'execution.node_updated')
      .filter((e) => e.nodeId === 'w1')
    const [first, next] = events
    await applyExecutionEvent(first)
    await applyExecutionEvent(next)
    await applyExecutionEvent(first)
    expect(execution(id).nodes[2]).toEqual(next.payload)
    await applyExecutionEvent({
      ...next,
      payload: { ...next.payload, version: next.payload.version + 2, status: 'failed' },
    })
    expect(execution(id).nodes[2]).toEqual(next.payload)
    expect(cache.getQueryState(['execution', id])?.isInvalidated).toBe(true)
    expect(cache.getQueryState(['node', id, 'w1'])?.isInvalidated).toBe(true)
    expect(cache.getQueryState(['execution', other.taskId])?.isInvalidated).toBe(false)
    await applyExecutionEvent({
      ...next,
      taskId: other.taskId,
      nodeId: 'new',
      payload: { ...next.payload, taskId: other.taskId, nodeId: 'new' },
    })
    expect(cache.getQueryState(['execution', other.taskId])?.isInvalidated).toBe(true)
  })

  it('does not advance stopped work or duplicate records when a step is retried', async () => {
    const task = await draft('甲'),
      id = task.taskId
    const sync = consume()
    const started = await changeTask(task, 'start')
    const paused = await changeTask(started, 'pause')
    expect(await step(id)).toBe(false)
    const resumed = await changeTask(paused, 'resume')
    expect(await step(id)).toBe(true)
    expect(await advanceWalkthrough(id, resumed.version)).toBe(false)
    await sync()
    const activity = db.events.find((e) => e.type === 'activity.created')!
    const total = execution(id).activity
    await applyExecutionEvent({ ...activity, eventId: 'same-payload' })
    expect(execution(id).activity).toBe(total)
    await changeTask(execution(id).task, 'end')
    await sync()
    expect(await step(id)).toBe(false)
    expect(execution(id).nodes.every((n) => n.status === 'cancelled')).toBe(true)
    expect(
      history(id, 'w2')
        .pages[0].items.filter((r) => r.sender === '系统')
        .map((r) => r.summary),
    ).toEqual(['已暂停任务', '已继续任务', '任务已提前结束'])
  })
})
