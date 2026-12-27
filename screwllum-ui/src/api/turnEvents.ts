import { patch, pending } from './eventCache'
import { autoContinueKey, refreshRoom, rememberTurn as rememberLive } from './liveEvents'
import { web, mockMode, cache, unwrap, type S } from './client'

type Message = S['Message']
type Turn = S['Turn']
type Frame = S['EventEnvelope']
type Page = S['MessagePage']
export const turnKey = (sessionId: string, turnId: string) => ['turn', sessionId, turnId]
export const stepKey = (sessionId: string, turnId: string) => ['turnStep', sessionId, turnId]
export type Step = S['ToolStartedEventData'] & { success?: boolean }

export function readTurn(sessionId: string, turnId: string) {
  return unwrap(
    web.GET('/sessions/{sessionId}/turns/{turnId}', { params: { path: { sessionId, turnId } } }),
  )
}

export function rememberTurn(turn: Turn) {
  if (!mockMode) return rememberLive(turn)
  const { sessionId, turnId } = turn
  const key = turnKey(sessionId, turnId)
  const old = cache.getQueryData<Turn>(key)
  if (old && old.version >= turn.version) return
  cache.setQueryData(key, turn)
  const running = turn.status === 'queued' || turn.status === 'streaming'
  patch<S['SessionDetail']>(['session', sessionId], (room) => {
    if (!room) return
    if (room.activeTurn && room.activeTurn.turnId !== turnId) return room
    if (room.activeTurn && room.activeTurn.version > turn.version) return room
    return { ...room, activeTurn: running ? turn : null }
  })
}

export async function refreshChat(sessionId: string) {
  if (!mockMode) return refreshRoom(sessionId).then(() => undefined)
  await Promise.all(
    ['session', 'messages'].map((key) => cache.invalidateQueries({ queryKey: [key, sessionId] })),
  )
}

function sameScope(event: Frame, row: Turn | Message) {
  return row.sessionId === event.sessionId && row.taskId === event.taskId && row.turnId === event.turnId
}

function mergeMessage(page: Page, next: Message) {
  const previous = page.items.find((m) => m.messageId === next.messageId)
  if (
    previous &&
    (previous.version > next.version ||
      (previous.state !== 'streaming' && previous.version === next.version))
  )
    return page
  return {
    ...page,
    total: page.total + Number(!previous),
    items: previous
      ? page.items.map((m) => (m === previous ? next : m))
      : [...page.items, next].sort((a, b) => a.sequence - b.sequence),
  }
}

// The same message can be cached by a task and by its containing session.
// Never append to the task that happens to be open unless all four keys match.
export async function applyChatEvent(event: Frame) {
  const { sessionId, taskId, turnId } = event
  if (!sessionId) return
  if (event.type === 'session.updated' || event.type === 'session.focus_changed') {
    if (event.type === 'session.updated' && event.payload.sessionId !== sessionId) return
    if (event.type === 'session.updated')
      void cache.invalidateQueries({ queryKey: autoContinueKey(sessionId) })
    await pending('session', sessionId)
    const detail = cache.getQueryData<S['SessionDetail']>(['session', sessionId])
    if (detail && detail.session.version >= event.payload.version) return
    if (
      event.type === 'session.updated' &&
      detail &&
      event.payload.version === detail.session.version + 1 &&
      event.payload.taskIds.length === detail.session.taskIds.length &&
      event.payload.taskIds.every((id, i) => detail.session.taskIds[i] === id)
    ) {
      patch(['session', sessionId], { ...detail, session: event.payload })
      await cache.invalidateQueries({ queryKey: ['rooms'] })
      return
    }
    await Promise.all([
      cache.invalidateQueries({ queryKey: ['session', sessionId] }),
      cache.invalidateQueries({ queryKey: ['rooms'] }),
    ])
    return
  }
  if (!turnId) return
  const key = turnKey(sessionId, turnId)
  switch (event.type) {
    case 'turn.started':
    case 'turn.finished': {
      if (!sameScope(event, event.payload)) throw new Error('轮次范围不一致')
      await Promise.all([pending(...key), pending('session', sessionId)])
      const old = cache.getQueryData<Turn>(key)
      if (old && old.version > event.payload.version) return
      rememberTurn(event.payload)
      if (event.type === 'turn.started') {
        // Only the history endpoint has the reserved bubble's sequence and timestamp.
        await refreshChat(sessionId)
      } else {
        cache.removeQueries({ queryKey: stepKey(sessionId, turnId), type: 'inactive' })
        // A lost final message must not leave a terminal turn with a streaming bubble.
        const unfinished = cache
          .getQueriesData<Page>({ queryKey: ['messages', sessionId] })
          .some(([, page]) =>
            page?.items.some(
              (m) => m.messageId === event.payload.assistantMessageId && m.state === 'streaming',
            ),
          )
        if (unfinished) await refreshChat(sessionId)
        else await cache.invalidateQueries({ queryKey: ['session', sessionId] })
      }
      return
    }
    case 'tool.started':
    case 'tool.finished': {
      const turn = cache.getQueryData<Turn>(key)
      if (turn && (!sameScope(event, turn) || !['queued', 'streaming'].includes(turn.status))) return
      const step = stepKey(sessionId, turnId)
      const current = cache.getQueryData<Step>(step)
      if (current?.stepId === event.payload.stepId && current.success !== undefined) return
      if (event.type === 'tool.started' || !current || current.stepId === event.payload.stepId)
        cache.setQueryData(step, event.payload)
      return
    }
    case 'user.message':
    case 'assistant.message':
    case 'assistant.delta': {
      if (event.type !== 'assistant.delta' && !sameScope(event, event.payload))
        throw new Error('消息范围不一致')
      const scopes = taskId ? ['all', taskId] : ['all']
      let gap = false
      for (const scope of scopes) {
        const history = ['messages', sessionId, scope]
        await pending(...history)
        const page = cache.getQueryData<Page>(history)
        if (!page) continue
        if (event.type !== 'assistant.delta') {
          const incoming = event.payload
          const previous = page.items.find((m) => m.messageId === incoming.messageId)
          if (previous && !sameScope(event, previous)) continue
          patch(history, mergeMessage(page, incoming))
          continue
        }
        const { index, text, messageId } = event.payload
        const msg = page.items.find((m) => m.messageId === messageId)
        if (msg && !sameScope(event, msg)) continue
        if (!msg || (msg.state === 'streaming' && index > msg.lastIndex + 1)) {
          // Inactive histories were invalidated at turn.started and will load on remount.
          const query = cache.getQueryCache().find({ queryKey: history })
          if (query?.isActive()) gap = true
          else query?.invalidate()
          continue
        }
        if (msg.role !== 'assistant' || msg.state !== 'streaming' || index <= msg.lastIndex) continue
        patch(history, mergeMessage(page, { ...msg, text: msg.text + text, lastIndex: index }))
      }
      if (gap) {
        const current = await readTurn(sessionId, turnId)
        rememberTurn(current)
        await refreshChat(sessionId)
      }
      return
    }
  }
}
