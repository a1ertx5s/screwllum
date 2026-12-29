import { applyLiveEvent } from './liveEvents'
import { clearRecentRecords } from './liveExecution'
import { applyBusinessEvent, useBusinessFeed } from './businessEvents'
import { create } from 'zustand'
import { web, mockMode, localApi, apiBase, cache, ApiError, type S, type Live } from './client'
import { applyChatEvent } from './turnEvents'
import { applyExecutionEvent } from './executionEvents'

type Frame = S['EventEnvelope']
type Status = 'connecting' | 'online' | 'reconnecting' | 'resetting' | 'offline' | 'paused'
export const useStream = create<{
  status: Status
  lastSync: number | null
  retryIn: number
  received: number
  lastRecovery: 'cursor' | 'snapshot' | null
}>()(() => ({
  status: 'connecting',
  lastSync: null,
  retryIn: 0,
  received: 0,
  lastRecovery: null,
}))

// EventSource requires explicit listeners for named events, including future page consumers.
const names = [
  'turn.started',
  'user.message',
  'assistant.delta',
  'assistant.message',
  'tool.started',
  'tool.finished',
  'turn.finished',
  'loop.finished',
  'session.updated',
  'session.task_bound',
  'session.focus_changed',
  'attachment.updated',
  'task.updated',
  'execution.node_updated',
  'execution.message',
  'intent.updated',
  'fact.created',
  'budget.updated',
  'activity.created',
  'approval.requested',
  'approval.decided',
  'evidence.created',
  'finding.updated',
  'report.updated',
  'notification.created',
  'notification.read',
  'engagement.updated',
  'knowledge.updated',
  'settings.updated',
  'stream.reset',
] satisfies Frame['type'][]

const consumers = new Set<(event: Frame) => void | Promise<void>>(
  mockMode
    ? [applyChatEvent, applyExecutionEvent, applyBusinessEvent]
    : [(frame) => applyLiveEvent(frame as Live['EventEnvelope'])],
)
export function subscribeEvents(consume: (event: Frame) => void | Promise<void>) {
  consumers.add(consume)
  return () => {
    consumers.delete(consume)
  }
}

export function parseFrame(message: MessageEvent<string>): Frame {
  const frame = JSON.parse(message.data) as Frame
  if (
    typeof frame?.eventId !== 'string' ||
    !frame.eventId ||
    frame.eventId !== message.lastEventId ||
    frame.type !== message.type ||
    !frame.payload ||
    !frame.occurredAt
  )
    throw new Error('事件内容与帧头不一致')
  if (
    frame.type === 'assistant.delta' &&
    (!frame.sessionId ||
      !frame.turnId ||
      !frame.payload.messageId ||
      !Number.isSafeInteger(frame.payload.index) ||
      frame.payload.index < 1 ||
      typeof frame.payload.text !== 'string')
  )
    throw new Error('无效的消息增量')
  return frame
}

// Advance the opaque cursor only after every consumer has applied the frame.
// A bounded window also absorbs duplicate frames straddling reconnects.
export class EventCursor {
  private seen = new Set<string>()
  constructor(public after: string) {
    // Some transports include the boundary frame again after reconnecting.
    this.seen.add(after)
  }
  async accept(frame: Frame) {
    if (this.after === frame.eventId || this.seen.has(frame.eventId)) return false
    for (const consume of consumers) await consume(frame)
    this.seen.add(frame.eventId)
    if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!)
    this.after = frame.eventId
    return true
  }
}

let source: EventSource | undefined
let retryTimer: number | undefined
let failures = 0
let cursor: EventCursor | undefined
let generation = 0
let paused = false
let needsSnapshot = false
let failedAfter: string | undefined
// A manually reopened connection must also wait for the previous in-flight merge.
let processing = Promise.resolve()

function close() {
  generation++
  source?.close()
  source = undefined
  window.clearTimeout(retryTimer)
}

function unavailable() {
  if (!paused && (localApi || navigator.onLine)) return false
  useStream.setState({ status: paused ? 'paused' : 'offline', retryIn: 0 })
  return true
}

function retry() {
  close()
  if (unavailable()) return
  const retryIn = Math.min(30, 2 ** failures++)
  useStream.setState({ status: navigator.onLine ? 'reconnecting' : 'offline', retryIn })
  retryTimer = window.setTimeout(() => void connect(), retryIn * 1000)
}

async function loadSnapshot(run: number) {
  const snapshot = await web.GET('/dashboard')
  if (run !== generation) return
  if (snapshot.error) throw new ApiError(snapshot.response.status, snapshot.error)
  const after = snapshot.response.headers.get('X-Event-Cursor')
  if (!after) throw new Error('缺少工作空间事件游标')
  if (needsSnapshot || failures) {
    // Discard inactive read models so later partial frames cannot revive stale pages.
    // Drafts live outside the query cache. No mutation is retried here.
    await cache.cancelQueries()
    if (run !== generation) return
    cache.removeQueries({ predicate: (q) => q.getObserversCount() === 0 })
    if (!mockMode) clearRecentRecords()
    useBusinessFeed.setState({ items: [] })
  }
  cache.setQueryData(['dashboard'], snapshot.data)
  if (needsSnapshot || failures) {
    await cache.invalidateQueries({
      predicate: (q) => q.queryKey[0] !== 'dashboard' && (mockMode || q.queryKey[0] !== 'preview'),
    })
    if (run !== generation) return
  }
  cursor = new EventCursor(after)
  failedAfter = undefined
}

async function connect() {
  close()
  if (unavailable()) return
  const run = generation
  useStream.setState({ status: needsSnapshot ? 'resetting' : 'connecting', retryIn: 0 })
  try {
    await processing
    if (run !== generation) return
    if (!cursor || needsSnapshot) await loadSnapshot(run)
    if (run !== generation || !cursor) return
    const checkpoint = cursor
    const restored = needsSnapshot
    needsSnapshot = false
    const url = new URL(apiBase.replace(/\/$/, '') + '/events', location.href)
    url.searchParams.set('after', checkpoint.after)
    const stream = (source = new EventSource(url))
    stream.onopen = () => {
      if (stream !== source) return
      if (!restored && useStream.getState().lastSync)
        void cache.invalidateQueries({ queryKey: ['auto-continue'] })
      useStream.setState((s) => ({
        status: 'online',
        retryIn: 0,
        lastSync: Date.now(),
        lastRecovery: restored ? 'snapshot' : s.lastSync ? 'cursor' : null,
      }))
    }
    const handle = (message: MessageEvent<string>) => {
      processing = processing
        .then(async () => {
          if (stream !== source) return
          const frame = parseFrame(message)
          if (frame.type === 'stream.reset') {
            needsSnapshot = true
            void connect()
            return
          }
          if (await checkpoint.accept(frame)) {
            failures = 0
            failedAfter = undefined
            useStream.setState((s) => ({ received: s.received + 1, lastSync: Date.now() }))
          }
        })
        .catch(() => {
          if (stream !== source) return
          // Retry from the acknowledged boundary once. A persistently invalid
          // frame must not trap all the other modules in a replay loop.
          if (failedAfter === checkpoint.after) needsSnapshot = true
          failedAfter = checkpoint.after
          retry()
        })
    }
    for (const type of names) stream.addEventListener(type, handle as EventListener)
    stream.onerror = () => {
      // EventSource advances Last-Event-ID before async consumers finish.
      stream.close()
      void processing.then(() => {
        if (stream === source) retry()
      })
    }
  } catch {
    if (run === generation) retry()
  }
}

export function pauseEvents() {
  paused = true
  close()
  unavailable()
}
export function reconnect() {
  paused = false
  failures = 0
  void connect()
}
function offline() {
  // Retry only the stream, never a write. Loopback can survive loss of internet.
  if (localApi) return retry()
  close()
  if (!paused) useStream.setState({ status: 'offline', retryIn: 0 })
}
function online() {
  if (!paused) reconnect()
}
export function startEvents() {
  window.addEventListener('offline', offline)
  window.addEventListener('online', online)
  window.addEventListener('pagehide', close)
  window.addEventListener('pageshow', restore)
  return connect()
}
function restore(event: PageTransitionEvent) {
  if (event.persisted) online()
}
import.meta.hot?.dispose(() => {
  close()
  window.removeEventListener('offline', offline)
  window.removeEventListener('online', online)
  window.removeEventListener('pagehide', close)
  window.removeEventListener('pageshow', restore)
})
