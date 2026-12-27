import type { InfiniteData } from '@tanstack/react-query'
import { cache, type Live } from './client'
import { pending, patch } from './eventCache'
import { budgetChanged, nodeChanged, recordChanged } from './liveExecution'

type Turn = Live['Turn']
type Messages = InfiniteData<Live['MessagePage']>
type Records = InfiniteData<Live['NodeRecordPage']>
type Frame = Live['EventEnvelope']
export type Step = Live['ToolStartedEventData'] & { success?: boolean }
export const isRunning = (turn?: Turn | null) =>
  turn?.status === 'queued' || turn?.status === 'streaming'
export const turnKey = (room: string, id: string) => ['turn', room, id] as const
export const roomKey = (room: string) => ['session', room] as const
export const autoContinueKey = (room: string) => ['auto-continue', room] as const
export const messageKey = (room: string) => ['live-messages', room] as const

export function rememberTurn(turn: Turn) {
  const key = turnKey(turn.sessionId, turn.turnId)
  const last = cache.getQueryData<Turn>(key)
  if (last && last.version > turn.version) return
  cache.setQueryData(key, turn)
  cache.setQueryData<Live['SessionDetail']>(roomKey(turn.sessionId), (room) => {
    if (!room) return
    const active = room.activeTurn
    if (active && (active.turnId !== turn.turnId || active.version > turn.version)) return room
    return { ...room, activeTurn: isRunning(turn) ? turn : null }
  })
}
export function refreshRoom(room: string) {
  return Promise.all(
    [roomKey(room), messageKey(room)].map((queryKey) => cache.invalidateQueries({ queryKey })),
  )
}
export function refreshTask(taskId: string, sessionId: string) {
  return Promise.all(
    [
      ['task', taskId],
      ['execution', taskId],
      roomKey(sessionId),
      ['tasks'],
      ['dashboard'],
      ['reports'],
      ['taskRecords', taskId, 'issues'],
      ['taskRecords', taskId, 'library'],
      ['evidence-list'],
      ['finding-list'],
      ['evidence-options', taskId],
    ].map((queryKey) => cache.invalidateQueries({ queryKey })),
  )
}
export function refreshReviews() {
  return Promise.all(
    ['approvals', 'notifications', 'todos', 'dashboard', 'task', 'session', 'tasks', 'execution'].map(
      (kind) => cache.invalidateQueries({ queryKey: [kind] }),
    ),
  )
}

type MessageEvent = Extract<Frame, { type: 'assistant.message' | 'user.message' | 'assistant.delta' }>
export function mergeMessage(data: Messages, event: MessageEvent): Messages | null {
  const { messageId } = event.payload
  const page = data.pages.find((p) => p.items.some((m) => m.messageId === messageId))
  const old = page?.items.find((m) => m.messageId === messageId)
  if (
    old &&
    (old.sessionId !== event.sessionId || old.taskId !== event.taskId || old.turnId !== event.turnId)
  )
    return null
  let next: Live['Message']
  if (event.type === 'assistant.delta') {
    if (!old) return null
    if (old.state !== 'streaming' || event.payload.index <= old.lastIndex) return data
    if (old.lastIndex + 1 !== event.payload.index) return null
    next = { ...old, lastIndex: event.payload.index, text: old.text + event.payload.text }
  } else {
    next = event.payload
    if (
      next.sessionId !== event.sessionId ||
      next.taskId !== event.taskId ||
      next.turnId !== event.turnId
    )
      return null
    if (
      old &&
      (old.version > next.version || (old.version === next.version && old.state !== 'streaming'))
    )
      return data
  }
  const pages = data.pages.map((p) => {
    if (p === page) return { ...p, items: p.items.map((m) => (m.messageId === messageId ? next : m)) }
    if (!old && p === data.pages[0])
      return {
        ...p,
        total: p.total + 1,
        items: [...p.items, next].sort((a, b) => a.sequence - b.sequence),
      }
    return p
  })
  return { ...data, pages }
}

async function applyMessage(event: MessageEvent) {
  const queries = cache.getQueriesData<Messages>({ queryKey: messageKey(event.sessionId) })
  for (const [key, data] of queries) {
    const [, , scope, target] = key
    if ((scope === 'session' && event.taskId !== null) || (scope === 'task' && event.taskId !== target))
      continue
    const merged = data && mergeMessage(data, event)
    if (!merged) await cache.invalidateQueries({ queryKey: key, exact: true })
    else if (merged !== data) cache.setQueryData(key, merged)
  }
}

async function focusChanged(event: Live['SessionFocusChangedEvent']) {
  const { sessionId, payload } = event
  if (!sessionId || event.taskId !== null || event.nodeId !== null) return
  const key = ['session', sessionId]
  await pending(...key)
  const detail = cache.getQueryData<Live['SessionDetail']>(key)
  if (detail && detail.session.version >= payload.version) return
  if (detail && payload.version === detail.session.version + 1) {
    // Pi focus is independent of the route, composer recipient and active turn.
    patch(key, {
      ...detail,
      session: {
        ...detail.session,
        activeTaskId: payload.activeTaskId,
        version: payload.version,
      },
    })
  } else {
    await cache.invalidateQueries({ queryKey: key, exact: true })
  }
  await cache.invalidateQueries({ queryKey: ['rooms'] })
}

function recordAdded(record: Live['NodeRecord']) {
  const key = ['live-node', record.taskId, record.nodeId]
  for (const [queryKey, data] of cache.getQueriesData<Records>({ queryKey: key })) {
    const [, , , round, search] = queryKey
    if (round && round !== record.round) continue
    if (!data || search || data.pages.at(-1)?.nextCursor) {
      void cache.invalidateQueries({ queryKey, exact: true })
      continue
    }
    if (data.pages.some((p) => p.items.some((r) => r.eventId === record.eventId))) continue
    const pages = data.pages.map((page, i) =>
      i === data.pages.length - 1
        ? {
            ...page,
            total: page.total + 1,
            items: [...page.items, record].sort((a, b) => a.sequence - b.sequence),
          }
        : page,
    )
    cache.setQueryData(queryKey, { ...data, pages })
  }
}

export async function applyLiveEvent(event: Frame) {
  switch (event.type) {
    case 'turn.started':
    case 'turn.finished':
      rememberTurn(event.payload)
      if (event.type === 'turn.finished')
        cache.removeQueries({
          queryKey: ['turnStep', event.sessionId, event.turnId],
          type: 'inactive',
        })
      await refreshRoom(event.sessionId)
      return
    case 'user.message':
    case 'assistant.message':
    case 'assistant.delta':
      await applyMessage(event)
      return
    case 'tool.started':
    case 'tool.finished':
      cache.setQueryData<Step>(['turnStep', event.sessionId, event.turnId], event.payload)
      return
    case 'execution.node_updated':
      if (event.taskId === event.payload.taskId && event.nodeId === event.payload.nodeId)
        await nodeChanged(event.payload)
      return
    case 'execution.message':
      if (
        event.taskId === event.payload.taskId &&
        event.nodeId === event.payload.nodeId &&
        event.eventId === event.payload.eventId
      )
        recordAdded(event.payload)
      return
    case 'session.focus_changed':
      return focusChanged(event)
    case 'session.updated': {
      if (event.sessionId !== event.payload.sessionId) return
      // This setting is absent from Session, even when the room version is already current.
      void cache.invalidateQueries({ queryKey: autoContinueKey(event.sessionId) })
      const key = roomKey(event.sessionId)
      const current = cache.getQueryData<Live['SessionDetail']>(key)
      // A bind emits focus_changed and session.updated at the same version.
      // The separate session.task_bound event refreshes membership and attachments.
      if (current && current.session.version >= event.payload.version) return
      await Promise.all([
        cache.invalidateQueries({ queryKey: key, exact: true }),
        ...['rooms', 'dashboard', 'notifications', 'settings', 'todos'].map((kind) =>
          cache.invalidateQueries({ queryKey: [kind] }),
        ),
      ])
      return
    }
    case 'budget.updated':
      return budgetChanged(event)
    case 'intent.updated':
    case 'fact.created':
    case 'activity.created':
      return recordChanged(event)
    case 'task.updated':
      cache.setQueryData<Live['TaskDetail']>(['task', event.taskId], (d) =>
        d && d.task.version < event.payload.version ? { ...d, task: event.payload } : d,
      )
      await refreshTask(event.payload.taskId, event.payload.sessionId)
      return
    case 'approval.requested':
    case 'approval.decided':
      cache.setQueryData<Live['Approval']>(['approval', event.payload.approvalId], (a) =>
        a && a.version >= event.payload.version ? a : event.payload,
      )
      await refreshReviews()
      return
    default: {
      const scoped = ['session.task_bound', 'attachment.updated'].includes(event.type)
      await cache.invalidateQueries({
        predicate: ({ queryKey: [kind, id] }) => {
          if (
            ['preview', 'turnStep', 'live-node', 'turn', 'live-messages', 'auto-continue'].includes(
              String(kind),
            )
          )
            return false
          if (['session', 'attachments'].includes(String(kind)))
            return id === event.sessionId || !event.sessionId
          if (!scoped) return true
          return (
            event.type !== 'attachment.updated' && ['rooms', 'dashboard', 'tasks'].includes(String(kind))
          )
        },
      })
    }
  }
}
