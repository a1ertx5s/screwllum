import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { QueryObserver } from '@tanstack/react-query'
import { setupServer } from 'msw/node'
import { handlers, resetMocks } from '../src/mocks/handlers'
import { closeStreams } from '../src/mocks/events'
import { advanceReplies, interruptReply } from '../src/mocks/turns'
import { db, base, initialCursor } from '../src/mocks/store'
import { mainId } from '../src/mocks/fixtures'
import { api, cache, unwrap, type S } from '../src/api/client'
import { applyChatEvent, readTurn } from '../src/api/turnEvents'
import { EventCursor, parseFrame, subscribeEvents } from '../src/api/events'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  closeStreams()
  resetMocks()
  cache.clear()
})
afterAll(() => server.close())

const header = (id: string) => ({ 'Idempotency-Key': id })
const sessionId = 'nebula'
function send(id = 'send-1', taskId: string | null = mainId, room = sessionId) {
  return unwrap(
    api.POST('/sessions/{sessionId}/messages', {
      params: { path: { sessionId: room }, header: header(id) },
      body: { taskId, text: '汇总进度', citations: [], attachmentIds: [] },
    }),
  )
}
const stop = (turnId: string, id = 'stop-1') =>
  unwrap(
    api.POST('/sessions/{sessionId}/turns/{turnId}/stop', {
      params: { path: { sessionId, turnId }, header: header(id) },
    }),
  )
const retry = (turnId: string, id = 'retry-1') =>
  unwrap(
    api.POST('/sessions/{sessionId}/turns/{turnId}/retry', {
      params: { path: { sessionId, turnId }, header: header(id) },
    }),
  )
function advance(ms: number) {
  for (const job of db.generations) job.started -= ms
  advanceReplies()
}

describe('mock turns', () => {
  it('accepts one question once and permits simultaneous work in separate sessions only', async () => {
    const first = await send()
    expect(first.status).toBe('queued')
    expect(await send()).toEqual(first)
    await expect(send('send-1', null)).rejects.toMatchObject({
      status: 409,
      problem: { code: 'IDEMPOTENCY_CONFLICT' },
    })
    await expect(send('send-2', 'TSK-2026-045')).rejects.toMatchObject({
      status: 409,
      problem: { code: 'TURN_BUSY', activeTurnId: first.turnId },
    })
    const second = await send('send-3', null, 'docs')
    expect(db.generations).toHaveLength(2)
    await expect(readTurn('docs', first.turnId)).rejects.toMatchObject({ status: 404 })
    const room = await unwrap(api.GET('/sessions/{sessionId}', { params: { path: { sessionId } } }))
    expect(room.activeTurn).toEqual(first)
    advance(950)
    expect((await readTurn(sessionId, first.turnId)).status).toBe('streaming')
    await stop(first.turnId)
    advance(8000)
    expect((await readTurn('docs', second.turnId)).status).toBe('completed')
    expect(db.events.filter((e) => e.sessionId === sessionId && e.type === 'user.message')).toHaveLength(
      1,
    )
  })
  it('preserves partial text and retries the original question without duplicating it or changing the task', async () => {
    const original = structuredClone(db.tasks[0])
    const first = await send()
    advance(1120)
    const partial = structuredClone(db.messages.at(-1)!)
    expect(partial.text.length).toBeGreaterThan(1)
    expect((await stop(first.turnId)).status).toBe('stopped')
    expect(await stop(first.turnId)).toMatchObject({ status: 'stopped' })
    const next = await retry(first.turnId)
    expect(await retry(first.turnId)).toEqual(next)
    expect(next.turnId).not.toBe(first.turnId)
    expect(next).toMatchObject({ attempt: 2, taskId: mainId, userMessageId: first.userMessageId })
    expect(next.assistantMessageId).not.toBe(first.assistantMessageId)
    expect(db.messages.at(-2)).toMatchObject({
      state: 'stopped',
      text: partial.text,
      lastIndex: partial.lastIndex,
    })
    advance(1150)
    interruptReply(sessionId, next.turnId)
    expect(db.messages.at(-1)?.state).toBe('interrupted')
    const last = await retry(next.turnId, 'retry-2')
    advance(9000)
    expect((await stop(last.turnId, 'stop-complete')).status).toBe('completed')
    expect((await readTurn(sessionId, last.turnId)).attempt).toBe(3)
    expect(db.messages.at(-1)?.links[0].type).toBe('approval')
    expect(db.tasks[0]).toEqual(original)
  })
})

describe('SSE transport', () => {
  it('serves named UTF-8 frames after Last-Event-ID in preference to the query cursor', async () => {
    const t = await send()
    const cursor = db.events.at(-1)!.eventId
    advance(1100)
    await stop(t.turnId)
    const response = await fetch(base + '/events?after=' + initialCursor, {
      headers: { 'Last-Event-ID': cursor },
    })
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    closeStreams()
    const frames = (await response.text())
      .trim()
      .split('\n\n')
      .filter((x) => x.startsWith('id:'))
    expect(frames).toHaveLength(4)
    expect(frames[0]).toContain('event: tool.finished')
    expect(frames[1]).toContain('event: assistant.delta')
    expect(frames[2]).toContain('stopped')
    expect(frames[3]).toContain('event: turn.finished')
    const unknown = await fetch(base + '/events?after=missing')
    expect(await unknown.text()).toContain('event: stream.reset')
  })
  it('validates headers, deduplicates events and acknowledges only after a successful merge', async () => {
    await send()
    const frame = db.events[0]
    const cursor = new EventCursor(initialCursor)
    const message = new MessageEvent(frame.type, { lastEventId: 'bad', data: JSON.stringify(frame) })
    expect(() => parseFrame(message)).toThrow()
    const remove = subscribeEvents(() => {
      throw new Error('consumer offline')
    })
    try {
      await expect(cursor.accept(frame)).rejects.toThrow('consumer offline')
    } finally {
      remove()
    }
    expect(cursor.after).toBe(initialCursor)
    expect(await cursor.accept(frame)).toBe(true)
    expect(await cursor.accept(frame)).toBe(false)
    expect(cursor.after).toBe(frame.eventId)
  })
  it('scopes deltas to one message, ignores older indices and never reopens a completed reply', async () => {
    const t = await send()
    const reply = structuredClone(db.messages.at(-1)!)
    const key = ['messages', sessionId, 'all']
    const page = () => cache.getQueryData<S['MessagePage']>(key)!.items[0]
    cache.setQueryData(key, { items: [reply], total: 1, nextCursor: null })
    advance(1050)
    const delta = db.events.at(-1) as S['AssistantDeltaEvent']
    await applyChatEvent({ ...delta, taskId: 'TSK-2026-045' })
    await applyChatEvent({ ...delta, turnId: 'other' })
    expect(page().text).toBe('')
    await applyChatEvent(delta)
    await applyChatEvent({ ...delta, eventId: 'duplicate' })
    expect(page().text).toBe(delta.payload.text)
    advance(9000)
    const final = db.events.at(-2) as S['AssistantMessageEvent']
    await applyChatEvent(final)
    await applyChatEvent({ ...delta, payload: { ...delta.payload, index: final.payload.lastIndex + 1 } })
    expect(page()).toEqual(final.payload)
    expect(page().turnId).toBe(t.turnId)
  })
  it('recovers missing chunks with the turn and message snapshots', async () => {
    await send()
    const queryKey = ['messages', sessionId, 'all']
    const observer = new QueryObserver(cache, {
      queryKey,
      queryFn: () =>
        unwrap(
          api.GET('/sessions/{sessionId}/messages', {
            params: { path: { sessionId }, query: { scope: 'all' } },
          }),
        ),
    })
    const unsubscribe = observer.subscribe(() => {})
    try {
      await observer.refetch()
      advance(900)
      advance(200)
      const later = db.events.at(-1) as S['AssistantDeltaEvent']
      expect(later.payload.index).toBe(2)
      await applyChatEvent(later)
      const history = observer.getCurrentResult().data!
      expect(history.items.at(-1)).toEqual(db.messages.at(-1))
      expect(history.items.at(-1)!.text.length).toBeGreaterThan(later.payload.text.length)
    } finally {
      unsubscribe()
    }
  })
})
