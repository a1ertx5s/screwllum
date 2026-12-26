import { publish } from './events'
import { activeTurn, beginTurn, busy, turnHandlers } from './turns'
import { citation } from './knowledge'
import { http } from 'msw'
import type { S } from '../api/client'
import { session, message, type StoredFile } from './fixtures'
import {
  base,
  db,
  save,
  touch,
  getSession,
  getTask,
  paramsOf,
  json,
  fail,
  page,
  now,
  matches,
  conflict,
  openSessions,
  writeOnce,
} from './store'

const archived = () => fail(409, '会话已归档，请先恢复。', 'STATE_CHANGED')
const reference = () => fail(422, '只能选择当前会话的任务、消息与附件。', 'REFERENCE_INVALID')
function metadata({ preview, ...record }: StoredFile) {
  return record
}
function findFile(id: unknown, fileId: unknown) {
  return db.files.find((f) => f.sessionId === id && f.attachmentId === fileId)
}
export function simulateFocus(sessionId: string, taskId: string | null) {
  const room = getSession(sessionId)
  if (room?.state === 'open' && (!taskId || room.taskIds.includes(taskId))) {
    room.activeTaskId = taskId
    touch(room)
    publish({
      type: 'session.focus_changed',
      sessionId,
      taskId: null,
      turnId: null,
      nodeId: null,
      payload: { activeTaskId: taskId, version: room.version },
    })
    save()
  }
}
export const sessionHandlers = [
  ...turnHandlers,
  http.get(base + '/sessions', ({ request }) => {
    const params = paramsOf(request)
    const state = params.get('state') ?? 'open'
    const q = params.get('query')?.trim().toLowerCase() ?? ''
    const rooms = [...openSessions(), ...db.sessions.filter((r) => r.state === 'archived')]
    return json(
      page(
        rooms.filter(
          (r) =>
            (state === 'all' || r.state === state) &&
            [
              r.title,
              r.sessionId,
              ...r.taskIds,
              ...r.taskIds.map((id) => getTask(id)?.name),
              ...db.files.filter((f) => f.sessionId === r.sessionId).map((f) => f.file.name),
            ]
              .join(' ')
              .toLowerCase()
              .includes(q),
        ),
      ),
    )
  }),
  http.post(base + '/sessions', async ({ request }) => {
    const input = (await request.json()) as S['NewSession']
    const room = session(crypto.randomUUID(), input.title?.trim() || '新会话')
    if (room.title.length > 60) return fail(422, '会话名称过长', 'VALIDATION_FAILED')
    room.lastActivityAt = now()
    db.sessions.unshift(room)
    save()
    return json(room, 201)
  }),
  http.patch(base + '/sessions/:id', async ({ params, request }) => {
    const patch = (await request.json()) as S['EditSession']
    const room = getSession(params.id)
    if (!room) return fail()
    if (!matches(room.version, request)) return conflict(room.version)
    if (patch.title !== undefined) {
      if (!patch.title.trim() || patch.title.length > 60)
        return fail(422, '请填写 1 到 60 个字符。', 'VALIDATION_FAILED')
      room.title = patch.title.trim()
    }
    if (patch.state) room.state = patch.state
    if (typeof patch.pinned === 'boolean') room.pinned = patch.pinned
    touch(room)
    save()
    return json(room)
  }),
  http.get(base + '/sessions/:id', ({ params }) => {
    const room = getSession(params.id)
    return room
      ? json({
          session: room,
          tasks: db.tasks.filter((t) => t.sessionId === room.sessionId),
          activeTurn: activeTurn(room.sessionId),
          attachmentCount: db.files.filter((f) => f.sessionId === params.id).length,
        } satisfies S['SessionDetail'])
      : fail()
  }),
  http.get(base + '/sessions/:id/attachments', ({ params, request }) => {
    if (!getSession(params.id)) return fail()
    const q = paramsOf(request),
      taskId = q.get('taskId')
    return json(
      page(
        db.files
          .filter(
            (f) =>
              f.sessionId === params.id &&
              (!taskId || f.taskIds.includes(taskId)) &&
              f.file.name.toLowerCase().includes(q.get('query')?.toLowerCase() ?? ''),
          )
          .map(metadata),
      ),
    )
  }),
  http.post(base + '/sessions/:id/attachments', async ({ params, request }) => {
    const body = await request.formData()
    const file = body.get('file')
    if (!file || typeof file === 'string' || !file.size || file.name.length > 255)
      return fail(422, '请选择非空文件，文件名不超过 255 字符。', 'VALIDATION_FAILED')
    if (file.size > 20 * 1024 * 1024) return fail(413, '单个文件不能超过 20 MiB。', 'FILE_TOO_LARGE')
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    const sha256 = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
    const textLike = file.type.startsWith('text/') || /\.(txt|md|csv|log|json)$/i.test(file.name)
    const text = textLike ? await file.slice(0, 16384).text() : ''
    const room = getSession(params.id)
    if (!room) return fail()
    if (room.state === 'archived') return archived()
    const item: StoredFile = {
      attachmentId: crypto.randomUUID(),
      sessionId: room.sessionId,
      version: 1,
      createdAt: now(),
      taskIds: [],
      file: {
        name: file.name,
        bytes: file.size,
        mediaType: file.type || 'application/octet-stream',
        sha256,
      },
      preview: textLike
        ? {
            state: 'ready',
            text: text.slice(0, 4000),
            truncated: file.size > 16384 || text.length > 4000,
            reason: null,
          }
        : {
            state: 'unsupported',
            text: null,
            truncated: false,
            reason: '该格式仅保留文件信息，可绑定任务。',
          },
    }
    db.files.unshift(item)
    touch(room)
    save()
    return json(metadata(item), 201)
  }),
  http.get(base + '/sessions/:id/attachments/:file/preview', ({ params }) => {
    const item = findFile(params.id, params.file)
    return item ? json(item.preview) : fail()
  }),
  http.put(base + '/sessions/:id/attachments/:file/tasks', async ({ params, request }) => {
    const { taskIds } = (await request.json()) as S['TaskBindings']
    const room = getSession(params.id)
    const item = findFile(params.id, params.file)
    if (!room || !item) return fail()
    if (room.state === 'archived') return archived()
    if (!matches(item.version, request)) return conflict(item.version)
    if (new Set(taskIds).size !== taskIds.length || taskIds.some((id) => !room.taskIds.includes(id)))
      return reference()
    item.taskIds = taskIds
    item.version++
    touch(room)
    save()
    return json(metadata(item))
  }),
  http.get(base + '/sessions/:id/messages', ({ params, request }) => {
    const q = paramsOf(request),
      scope = q.get('scope')
    const room = getSession(params.id)
    if (!room) return fail()
    if (scope === 'task' && !room.taskIds.includes(q.get('taskId') ?? '')) return reference()
    return json(
      page(
        db.messages
          .filter(
            (m) =>
              m.sessionId === params.id &&
              (scope === 'task' ? m.taskId === q.get('taskId') : scope === 'session' ? !m.taskId : true),
          )
          .map((m) => ({
            ...m,
            citations: m.citations.map(
              (c) => citation(c) ?? { ...c, available: false, reason: '文档不可用' },
            ),
          })),
      ),
    )
  }),
  http.post(base + '/sessions/:id/messages', async ({ params, request }) => {
    const input = (await request.json()) as S['SendMessage']
    return writeOnce(request, input, (commit) => {
      const room = getSession(params.id)
      if (!room) return fail()
      if (room.state === 'archived') return archived()
      const active = activeTurn(room.sessionId)
      if (active) return busy(active)
      const task = getTask(input.taskId)
      if (input.taskId !== null && task?.sessionId !== room.sessionId) return reference()
      if (
        input.replyTo &&
        !db.messages.some(
          (m) =>
            m.sessionId === room.sessionId && m.taskId === input.taskId && m.messageId === input.replyTo,
        )
      )
        return reference()
      if (input.attachmentIds?.some((id) => !findFile(room.sessionId, id))) return reference()
      if (!input.text.trim() || input.text.length > 1800)
        return fail(422, '请输入 1 到 1800 个字符', 'VALIDATION_FAILED')
      const count = db.messages.filter((m) => m.sessionId === room.sessionId).length
      const turnId = crypto.randomUUID()
      const question = message(room.sessionId, input.taskId, 'user', input.text, count + 1, turnId)
      for (const inputRef of input.citations ?? []) {
        const item = citation(inputRef)
        if (!item || !item.available || item.revision !== item.latestRevision)
          return fail(422, '引用的知识已变化或归档，请重新选择。', 'REFERENCE_INVALID')
        question.citations.push(item)
      }
      if (input.taskId)
        for (const ref of question.citations) {
          const doc = db.documents.find((d) => d.documentId === ref.documentId)!
          if (!doc.referencedBy.includes(input.taskId)) doc.referencedBy.push(input.taskId)
        }
      question.replyTo = input.replyTo ?? null
      question.attachmentIds = input.attachmentIds ?? []
      return commit(beginTurn(question), 202)
    })
  }),
]
