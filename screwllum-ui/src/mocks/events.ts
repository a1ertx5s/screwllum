import { http } from 'msw'
import type { S } from '../api/client'
import { base, db, initialCursor, now, paramsOf } from './store'

type Frame = S['EventEnvelope']
type Content<T> = T extends Frame ? Omit<T, 'eventId' | 'occurredAt'> : never
const limit = 256
const encoder = new TextEncoder()
type Listener = { write: (frame: Frame) => void; close: () => void }
const clients = new Set<Listener>()

export function publish(content: Content<Frame>) {
  // Freeze the payload before later changes to the corresponding mock object.
  const eventId = content.type === 'execution.message' ? content.payload.eventId : crypto.randomUUID()
  const frame: Frame = { ...structuredClone(content), eventId, occurredAt: now() }
  db.events.push(frame)
  if (db.events.length > limit) db.events.shift()
  for (const client of clients) client.write(frame)
}

function reset(reason: S['StreamResetEventData']['reason']): S['StreamResetEvent'] {
  return {
    type: 'stream.reset',
    eventId: crypto.randomUUID(),
    occurredAt: now(),
    sessionId: null,
    taskId: null,
    turnId: null,
    nodeId: null,
    payload: { reason },
  }
}

// Demo controls close the transport only. Running turns continue to produce events.
export function closeStreams(expired = false) {
  for (const client of clients) {
    if (expired) client.write(reset('expired'))
    client.close()
  }
}

export const streamHandler = http.get(base + '/events', ({ request }) => {
  const after = request.headers.get('Last-Event-ID') || paramsOf(request).get('after')
  let dispose: () => void
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const push = (text: string) => controller.enqueue(encoder.encode(text))
      const client: Listener = {
        write(frame) {
          push(
            'id: ' +
              frame.eventId +
              '\nevent: ' +
              frame.type +
              '\ndata: ' +
              JSON.stringify(frame) +
              '\n\n',
          )
        },
        close() {
          if (!clients.has(client)) return
          dispose()
          controller.close()
        },
      }
      const heartbeat = setInterval(() => push(': keepalive\n\n'), 15000)
      dispose = () => {
        clearInterval(heartbeat)
        clients.delete(client)
        request.signal.removeEventListener('abort', client.close)
      }
      clients.add(client)
      request.signal.addEventListener('abort', client.close, { once: true })
      push(': connected\n\n')
      if (!after) return
      const start =
        after === initialCursor && db.events.length < limit
          ? 0
          : db.events.findIndex((e) => e.eventId === after) + 1 || -1
      if (start < 0) {
        client.write(reset('unknown'))
        client.close()
      } else for (const event of db.events.slice(start)) client.write(event)
    },
    cancel() {
      dispose()
    },
  })
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Request-Id': crypto.randomUUID(),
    },
  })
})
