import { http } from 'msw'
import type { S } from '../api/client'
import { message } from './fixtures'
import { base, db, fail, getSession, getTask, json, save, touch, writeOnce } from './store'
import { publish } from './events'

type Turn = S['Turn']
type Message = S['Message']
export function activeTurn(sessionId: string) {
  return (
    db.turns.find(
      (t) => t.sessionId === sessionId && (t.status === 'queued' || t.status === 'streaming'),
    ) ?? null
  )
}
export function busy(t: Turn) {
  return fail(409, 'Pi 正在回复同一会话里的消息，草稿已保留。', 'TURN_BUSY', { activeTurnId: t.turnId })
}
function scope({ sessionId, taskId, turnId }: Turn) {
  return { sessionId, taskId, turnId, nodeId: null }
}
function step(turn: Turn) {
  return { stepId: turn.turnId + '-context', label: turn.taskId ? '读取任务进度' : '整理会话上下文' }
}

export function beginTurn(question: Message, retry = false) {
  const { sessionId, taskId } = question
  const room = getSession(sessionId)!
  const task = getTask(taskId)
  const turnId = retry ? crypto.randomUUID() : question.turnId
  touch(room)
  if (!retry) {
    question.createdAt = room.lastActivityAt
    db.messages.push(question)
  }
  const seq = db.messages.filter((m) => m.sessionId === sessionId).length + 1
  const reply = message(sessionId, taskId, 'assistant', '', seq, turnId)
  reply.state = 'streaming'
  reply.createdAt = room.lastActivityAt
  reply.replyTo = question.messageId
  const turn: Turn = {
    sessionId,
    taskId,
    turnId,
    userMessageId: question.messageId,
    assistantMessageId: reply.messageId,
    attempt:
      db.turns.filter((t) => t.sessionId === sessionId && t.userMessageId === question.messageId)
        .length + 1,
    status: 'queued',
    reason: null,
    retryable: false,
    version: 1,
  }
  const links: S['ResourceRef'][] = []
  let answer = ''
  if (task) {
    answer = '「' + task.name + '」当前进度为 ' + task.progress + '%，' + task.phase + '。'
    if (task.pendingApprovals) {
      answer += '还有一项审批待处理。你可以先查看申请内容，确认后再决定是否继续。'
      links.push({ type: 'approval', id: task.pendingApprovalIds[0], label: '查看待审批事项' })
    } else answer += '当前没有待审批事项。可以在任务详情中回看节点记录和本轮结果。'
  } else {
    answer =
      '当前会话关联 ' +
      room.taskIds.length +
      ' 个任务。' +
      (room.taskIds.length
        ? room.taskIds
            .map((id) => getTask(id))
            .filter((t) => !!t)
            .map((t) => '「' + t.name + '」' + t.progress + '%')
            .join('，') + '。切换收件任务可以单独查看进度。'
        : '可以先整理目标和范围，再从这条消息创建任务。')
  }
  if (question.citations.length || question.attachmentIds.length)
    answer +=
      '\n这次提问附有 ' +
      question.citations.length +
      ' 条知识引用、' +
      question.attachmentIds.length +
      ' 份附件。'
  db.messages.push(reply)
  db.turns.push(turn)
  db.generations.push({ turnId, answer, links, started: Date.now() })
  if (!retry) publish({ ...scope(turn), type: 'user.message', payload: question })
  publish({ ...scope(turn), type: 'turn.started', payload: turn })
  publish({
    ...scope(turn),
    type: 'tool.started',
    payload: { ...step(turn), summary: '正在核对本轮资料' },
  })
  return turn
}

function finish(
  turn: Turn,
  status: 'completed' | 'stopped' | 'interrupted' | 'failed',
  reason: string | null = null,
) {
  const generation = db.generations.find((g) => g.turnId === turn.turnId)
  if (!generation) return
  const reply = db.messages.find(
    (m) => m.messageId === turn.assistantMessageId && m.sessionId === turn.sessionId,
  )!
  if (turn.status === 'queued')
    publish({
      ...scope(turn),
      type: 'tool.finished',
      payload: { ...step(turn), summary: reason ?? '已完成', success: false },
    })
  reply.state = status === 'completed' ? 'complete' : status
  if (status === 'completed') {
    reply.text = generation.answer
    reply.links = generation.links
  }
  reply.version++
  turn.status = status
  turn.retryable = db.messages.some((m) => m.messageId === turn.userMessageId && m.role === 'user')
  turn.reason = reason
  turn.version++
  db.generations = db.generations.filter((g) => g !== generation)
  publish({ ...scope(turn), type: 'assistant.message', payload: reply })
  publish({ ...scope(turn), type: 'turn.finished', payload: turn })
  if (db.autoContinue[turn.sessionId] === 'pending') triggerContinuation(turn.sessionId)
}

// MSW only. A demo trigger produces one scripted reply and never sends a user prompt.
export function triggerContinuation(sessionId: string) {
  const room = getSession(sessionId)
  if (!db.autoContinue[sessionId] || room?.state !== 'open') return
  db.autoContinue[sessionId] = 'enabled'
  if (db.tasks.some((t) => t.sessionId === sessionId && ['active', 'closing'].includes(t.status))) return
  if (activeTurn(sessionId)) {
    db.autoContinue[sessionId] = 'pending'
    return
  }
  const seq = db.messages.filter((m) => m.sessionId === sessionId).length + 1
  beginTurn(message(sessionId, null, 'system', '[自动续跑] 查看任务进展', seq, crypto.randomUUID()))
}

function updateContinuation(room: S['Session'], enabled: boolean) {
  const { sessionId } = room
  if (!!db.autoContinue[sessionId] === enabled) return
  touch(room)
  if (enabled) {
    db.autoContinue[sessionId] = 'enabled'
    triggerContinuation(sessionId)
  } else {
    delete db.autoContinue[sessionId]
    const turn = activeTurn(sessionId)
    if (turn && db.messages.some((m) => m.messageId === turn.userMessageId && m.role === 'system'))
      finish(turn, 'stopped', '自动续跑已关闭')
  }
  publish({
    type: 'session.updated',
    sessionId,
    taskId: null,
    nodeId: null,
    turnId: null,
    payload: room,
  })
  save()
}

export function interruptReply(sessionId: string, turnId: string) {
  const turn = activeTurn(sessionId)
  if (turn?.turnId !== turnId) return
  finish(turn, 'interrupted', '模拟生成中断')
  save()
}

// Advance from wall time so background tabs and reloads retain the same attempt.
export function advanceReplies() {
  let changed = false
  for (const job of db.generations) {
    const turn = db.turns.find((t) => t.turnId === job.turnId)!
    const reply = db.messages.find(
      (m) => m.sessionId === turn.sessionId && m.messageId === turn.assistantMessageId,
    )!
    const elapsed = Date.now() - job.started
    if (elapsed < 400) continue
    if (turn.status === 'queued') {
      turn.status = 'streaming'
      turn.version++
      publish({
        ...scope(turn),
        type: 'tool.finished',
        payload: { ...step(turn), summary: '已核对', success: true },
      })
      changed = true
    }
    const chars = Array.from(job.answer)
    const count = Math.min(chars.length, Math.floor((elapsed - 400) / Math.min(55, 4500 / chars.length)))
    const text = chars.slice(Array.from(reply.text).length, count).join('')
    if (text) {
      reply.text += text
      reply.lastIndex++
      reply.version++
      publish({
        ...scope(turn),
        type: 'assistant.delta',
        payload: { messageId: reply.messageId, index: reply.lastIndex, text },
      })
      changed = true
    }
    if (count === chars.length) {
      finish(turn, 'completed')
      changed = true
    }
  }
  if (changed) save()
}

const path = base + '/sessions/:id/turns/:turn'
function find(params: { [key: string]: unknown }) {
  return db.turns.find((t) => t.sessionId === params.id && t.turnId === params.turn)
}
const setting = base + '/sessions/:id/auto-continue'
export const turnHandlers = [
  http.get(setting, ({ params }) => {
    const room = getSession(params.id)
    return room
      ? json({ sessionId: room.sessionId, enabled: !!db.autoContinue[room.sessionId] })
      : fail()
  }),
  http.put(setting, async ({ params, request }) => {
    const room = getSession(params.id)
    if (!room) return fail()
    if (room.state !== 'open') return fail(422, '会话已归档', 'REFERENCE_INVALID')
    const body = await request.json()
    if (
      !body ||
      typeof body !== 'object' ||
      !('enabled' in body) ||
      typeof body.enabled !== 'boolean' ||
      Object.keys(body).length !== 1
    )
      return fail(422, '请提供布尔开关', 'VALIDATION_FAILED')
    updateContinuation(room, body.enabled)
    return json({ sessionId: room.sessionId, enabled: body.enabled })
  }),
  http.get(path, ({ params }) => {
    const turn = find(params)
    return turn ? json(turn) : fail()
  }),
  http.post(path + '/stop', ({ params, request }) =>
    writeOnce(request, null, (commit) => {
      const turn = find(params)
      if (!turn) return fail()
      if (activeTurn(turn.sessionId) === turn) finish(turn, 'stopped', '已手动停止')
      return commit(turn)
    }),
  ),
  http.post(path + '/retry', ({ params, request }) =>
    writeOnce(request, null, (commit) => {
      const turn = find(params)
      if (!turn) return fail()
      if (getSession(turn.sessionId)?.state !== 'open')
        return fail(409, '请先恢复会话。', 'STATE_CHANGED')
      const active = activeTurn(turn.sessionId)
      if (active) return busy(active)
      if (!turn.retryable) return fail(409, '该回复暂时无法重试。', 'STATE_CHANGED')
      const question = db.messages.find(
        (m) => m.sessionId === turn.sessionId && m.messageId === turn.userMessageId,
      )
      if (!question) return fail()
      return commit(beginTurn(question, true), 202)
    }),
  ),
]
