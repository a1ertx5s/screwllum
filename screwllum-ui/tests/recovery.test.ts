import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { QueryObserver } from '@tanstack/react-query'
import { setupServer } from 'msw/node'
import { api, cache, mutationHeaders, unwrap, type S } from '../src/api/client'
import { EventCursor } from '../src/api/events'
import { applyChatEvent, stepKey, turnKey } from '../src/api/turnEvents'
import { applyBusinessEvent, markNotificationsRead, useBusinessFeed } from '../src/api/businessEvents'
import { applyExecutionEvent } from '../src/api/executionEvents'
import { handlers, resetMocks } from '../src/mocks/handlers'
import { db, base } from '../src/mocks/store'
import { mainId as taskId } from '../src/mocks/fixtures'
import { closeStreams, publish } from '../src/mocks/events'
import { advanceReplies } from '../src/mocks/turns'
import { finish } from '../src/mocks/approvals'
import { collectSample } from '../src/mocks/archive'
import { advanceReports } from '../src/mocks/reports'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  closeStreams()
  cache.clear()
  resetMocks()
  useBusinessFeed.setState({ items: [] })
})
afterAll(() => server.close())

const sessionId = 'nebula'
const history = ['messages', sessionId, 'all']
const messages = () =>
  unwrap(
    api.GET('/sessions/{sessionId}/messages', {
      params: { path: { sessionId }, query: { scope: 'all' } },
    }),
  )
async function send() {
  return unwrap(
    api.POST('/sessions/{sessionId}/messages', {
      params: { path: { sessionId }, header: mutationHeaders() },
      body: { taskId, text: '恢复会话', citations: [], attachmentIds: [] },
    }),
  )
}

it('deduplicates a repeated reconnect boundary and requests a reset beyond the retained window', async () => {
  await send()
  const [first, second] = db.events
  const cursor = new EventCursor(first.eventId)
  expect(await cursor.accept(second)).toBe(true)
  expect(await cursor.accept(first)).toBe(false)
  expect(cursor.after).toBe(second.eventId)
  for (let i = 0; i < 257; i++)
    publish({
      type: 'notification.read',
      sessionId: null,
      taskId: null,
      nodeId: null,
      turnId: null,
      payload: { notificationIds: ['old-' + i], unreadCount: 0 },
    })
  expect(db.events).toHaveLength(256)
  const res = await fetch(base + '/events?after=' + cursor.after)
  const body = await res.text()
  expect(body).toContain('event: stream.reset')
  expect(body).not.toContain('event: notification.read')
  const snapshot = await api.GET('/dashboard')
  const next = snapshot.response.headers.get('X-Event-Cursor')
  expect(next).toBe(db.events.at(-1)!.eventId)
  const resume = await fetch(base + '/events?after=' + next)
  closeStreams()
  expect(await resume.text()).toBe(': connected\n\n')
})

it('waits for a slow history snapshot, then recovers a missing final bubble and ignores late steps', async () => {
  const turn = await send()
  const initial = await messages()
  let release!: (page: S['MessagePage']) => void
  const slow = new Promise<S['MessagePage']>((resolve) => {
    release = resolve
  })
  let calls = 0
  const observer = new QueryObserver(cache, {
    queryKey: history,
    queryFn: () => (++calls === 1 ? slow : messages()),
  })
  const unsubscribe = observer.subscribe(() => {})
  try {
    db.generations[0].started -= 1000
    advanceReplies()
    const delta = db.events.find((e) => e.type === 'assistant.delta')!
    const receiving = applyChatEvent(delta)
    release(initial)
    await receiving
    const last = () => observer.getCurrentResult().data!.items.at(-1)
    expect(last()?.text).toBe(delta.payload.text)
    const step = stepKey(sessionId, turn.turnId)
    const start = db.events.find((e) => e.type === 'tool.started')!
    await applyChatEvent(db.events.find((e) => e.type === 'tool.finished')!)
    await applyChatEvent(start)
    expect(cache.getQueryData(step)).toMatchObject({ success: true })
    db.generations[0].started -= 9000
    advanceReplies()
    await applyChatEvent(db.events.find((e) => e.type === 'turn.finished')!)
    await applyChatEvent(start)
    await applyChatEvent(db.events.find((e) => e.type === 'turn.started')!)
    await applyChatEvent(delta)
    expect(cache.getQueryData(step)).toBeUndefined()
    expect(cache.getQueryData(turnKey(sessionId, turn.turnId))).toMatchObject({ status: 'completed' })
    expect(last()).toEqual(db.messages.at(-1))
    expect(calls).toBe(2)
  } finally {
    unsubscribe()
  }
})

it('keeps a partial inactive history stale when later records arrive', async () => {
  await send()
  cache.setQueryData(history, await messages())
  db.generations[0].started -= 850
  advanceReplies()
  db.generations[0].started -= 350
  advanceReplies()
  const delta = db.events.filter((e) => e.type === 'assistant.delta').at(-1)!
  expect(delta.payload.index).toBe(2)
  await applyChatEvent(delta)
  const row = db.events.find((e) => e.type === 'user.message')!
  await applyChatEvent({ ...row, payload: { ...row.payload, version: row.payload.version + 1 } })
  expect(cache.getQueryState(history)?.isInvalidated).toBe(true)
  expect(cache.getQueryData<S['MessagePage']>(history)?.items.at(-1)?.lastIndex).toBe(0)
})

it('keeps task recovery pending through later partial node and budget updates', async () => {
  const key = ['execution', taskId]
  const execution = await unwrap(api.GET('/tasks/{taskId}/execution', { params: { path: { taskId } } }))
  cache.setQueryData(key, execution)
  const node = execution.nodes[2]
  const frame: S['ExecutionNodeUpdatedEvent'] = {
    type: 'execution.node_updated',
    taskId,
    sessionId,
    turnId: null,
    nodeId: node.nodeId,
    eventId: 'missing',
    occurredAt: node.updatedAt,
    payload: { ...node, version: node.version + 2 },
  }
  await applyExecutionEvent(frame)
  await applyExecutionEvent({
    ...frame,
    eventId: 'previous',
    payload: { ...node, version: node.version + 1 },
  })
  await applyExecutionEvent({
    ...frame,
    type: 'budget.updated',
    nodeId: null,
    eventId: 'budget',
    payload: { ...execution.budget, version: execution.budget.version + 1 },
  })
  expect(cache.getQueryState(key)?.isInvalidated).toBe(true)
})

it('protects a fresh approval from delayed read replies and ignores a closed finding reminder', async () => {
  const key = ['notifications']
  const before = await unwrap(api.GET('/notifications'))
  cache.setQueryData(key, before)
  const read = await unwrap(
    api.POST('/notifications/read', {
      params: { header: mutationHeaders() },
      body: { notificationIds: ['APR-012'] },
    }),
  )
  const receipt = db.events[0]
  finish(db.approvals[0], 'approved')
  await applyBusinessEvent(db.events.find((e) => e.type === 'notification.created')!)
  markNotificationsRead(read, new Map(before.items.map((n) => [n.notificationId, n.version])))
  expect(cache.getQueryData(key)).toEqual(await unwrap(api.GET('/notifications')))
  await applyBusinessEvent(receipt)
  expect(cache.getQueryData(key)).toEqual(await unwrap(api.GET('/notifications')))
  await collectSample(taskId)
  const old = db.events.filter((e) => e.type === 'notification.created').at(-1)!
  cache.setQueryData(['finding', old.payload.target.id], {
    ...db.findings[0],
    status: 'verified',
    version: 2,
  })
  await applyBusinessEvent(old)
  expect(
    cache
      .getQueryData<S['NotificationPage']>(key)
      ?.items.some((n) => n.notificationId === old.payload.notificationId),
  ).toBe(false)
})

it('does not let a late result from a different job replace the latest report in the feed', async () => {
  for (let i = 0; i < 2; i++) {
    await unwrap(
      api.POST('/tasks/{taskId}/reports', { params: { path: { taskId }, header: mutationHeaders() } }),
    )
    db.jobs[0].started -= 1000
    await advanceReports()
  }
  const [old, next] = db.events
    .filter((e) => e.type === 'report.updated')
    .filter((e) => e.payload.status === 'succeeded')
  await applyBusinessEvent({ ...next, occurredAt: '2026-12-26T15:01:00+08:00' })
  await applyBusinessEvent({ ...old, occurredAt: '2026-12-26T15:00:00+08:00' })
  expect(useBusinessFeed.getState().items).toMatchObject([{ href: '/reports/' + taskId + '?version=3' }])
  expect(db.reports[taskId]).toHaveLength(2)
})
