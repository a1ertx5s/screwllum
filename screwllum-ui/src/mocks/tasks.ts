import { collectSample } from './archive'
import { beginExecution } from './executionEvents'
import { defaults, models as modelOptions } from './settings'
import { availableGrants } from './engagements'
import { http } from 'msw'
import type { S } from '../api/client'
import { options, session, makeTask, actions, message } from './fixtures'
import {
  db,
  base,
  now,
  save,
  page,
  json,
  fail,
  matches,
  conflict,
  getTask,
  paramsOf,
  getSession,
  taskCounts,
  detail,
  touch,
} from './store'
import { records } from './execution'
import { nodeHistory } from './nodeHistory'
import { requestReview, finish, approvePending } from './approvals'

function resolve(overrides?: S['ConfigOverrides']): S['ResolvedConfig'] | null {
  const config = defaults()
  const models = { ...config.models, ...overrides?.models }
  const budget = { ...config.budget, ...overrides?.budget }
  for (const k of Object.keys(budget) as (keyof S['Budget'])[]) {
    if (
      !Number.isInteger(budget[k]) ||
      budget[k] < options.bounds.min[k] ||
      budget[k] > options.bounds.max[k]
    )
      return null
  }
  const modelSnapshots: S['ModelSnapshot'][] = []
  for (const modelId of new Set(Object.values(models))) {
    const m = modelOptions().find((o) => o.modelId === modelId && o.available)
    if (!m) return null
    modelSnapshots.push({
      modelId,
      modelName: m.label,
      providerId: m.providerId,
      providerName: db.settings.providers.find((p) => p.providerId === m.providerId)!.name,
    })
  }
  return {
    ...config,
    source: overrides ? 'custom' : 'inherited',
    parameters: overrides?.parameters ?? config.parameters,
    models,
    budget,
    modelSnapshots,
  }
}
const stale = () => fail(409, '授权或默认值已变化，请重新核对。', 'STALE_OPTIONS')
const invalid = () => fail(422, '请核对模型选择和预算范围。', 'VALIDATION_FAILED')
const badRef = () => fail(422, '消息或附件不属于该会话，请重新选择。', 'REFERENCE_INVALID')
const timeout = () => fail(503, '未收到创建回执，请核对结果。', 'UNAVAILABLE')

export const taskHandlers = [
  http.get(base + '/tasks', () => json({ ...page(db.tasks), counts: taskCounts() })),
  http.get(base + '/tasks/create-options', () =>
    json({ ...options, defaults: defaults(), models: modelOptions(), engagements: availableGrants() }),
  ),
  http.get(base + '/task-requests/:requestId', ({ params }) => {
    const clientRequestId = String(params.requestId)
    const result = db.receipts[clientRequestId] ?? null
    return json({
      clientRequestId,
      status: result ? 'created' : 'not_created',
      result,
      retryAfterMs: null,
    } satisfies S['CreationStatus'])
  }),
  http.post(base + '/tasks', async ({ request }) => {
    const input = (await request.json()) as S['NewTask']
    const { clientRequestId: id, sessionId, sourceMessageId, attachmentIds } = input
    if (
      !id ||
      !input.name.trim() ||
      input.name.length > 60 ||
      !input.objective.trim() ||
      input.objective.length > 500 ||
      !options.kinds.includes(input.kind)
    )
      return fail(422, '请检查名称、分类与目标。', 'VALIDATION_FAILED')
    const encoded = JSON.stringify(input)
    if (Object.hasOwn(db.receipts, id)) {
      if (db.payloads[id] !== encoded)
        return fail(409, '同一个创建编号不能用于不同的内容。', 'IDEMPOTENCY_CONFLICT')
      return json(db.receipts[id], 201)
    }
    const scenario = request.headers.get('X-Demo-Result')
    const auth = availableGrants().find(
      (e) => e.snapshot.engagementId === input.engagementId && e.usable,
    )?.snapshot
    if (
      !auth ||
      auth.version !== input.engagementVersion ||
      input.defaultsVersion !== db.settings.defaultsVersion ||
      scenario === 'stale'
    )
      return stale()
    const effective = resolve(input.overrides)
    if (!effective) return invalid()
    const room = sessionId === null ? session(crypto.randomUUID(), input.name) : getSession(sessionId)
    if (!room || room.state !== 'open')
      return fail(409, '会话已归档或不存在，请重新选择。', 'STATE_CHANGED')
    if (
      sourceMessageId &&
      !db.messages.some(
        (m) => m.messageId === sourceMessageId && m.sessionId === sessionId && m.role === 'user',
      )
    )
      return badRef()
    const selected = db.files.filter(
      (f) => f.sessionId === sessionId && attachmentIds.includes(f.attachmentId),
    )
    if (selected.length !== attachmentIds.length || scenario === 'invalid') return badRef()
    if (scenario === 'miss') return timeout()
    const taskId = 'TSK-2026-' + String(db.tasks.length + 46).padStart(3, '0')
    const task = makeTask(taskId, room.sessionId, input.name, auth, 'draft')
    task.kind = input.kind
    if (request.headers.get('X-Demo-Walkthrough') === '1') {
      task.phase = '本地演示 · 待开始'
      task.progressBasis = '本地演示执行阶段'
    }
    if (sessionId === null) db.sessions.unshift(room)
    room.taskIds.push(taskId)
    touch(room)
    task.updatedAt = db.created[taskId] = now()
    db.tasks.unshift(task)
    db.snapshots[taskId] = structuredClone(auth)
    db.objectives[taskId] = input.objective
    db.configs[taskId] = effective
    if (sourceMessageId) db.sources[taskId] = sourceMessageId
    for (const f of selected) {
      f.taskIds.push(taskId)
      f.version++
    }
    db.requests[id] = taskId
    db.payloads[id] = encoded
    db.receipts[id] = structuredClone(detail(task))
    save()
    return scenario === 'lost' ? timeout() : json(db.receipts[id], 201)
  }),
  http.get(base + '/tasks/:id', ({ params }) => {
    const t = getTask(params.id)
    return t ? json(detail(t)) : fail()
  }),
  http.put(base + '/tasks/:id/config', async ({ params, request }) => {
    const patch = (await request.json()) as S['TaskConfigChange']
    const t = getTask(params.id)
    if (!t) return fail()
    if (!matches(t.version, request)) return conflict(t.version)
    if (!t.actions.includes('configure')) return fail(409, '请先暂停任务。', 'STATE_CHANGED')
    if (patch.defaultsVersion !== db.settings.defaultsVersion) return stale()
    if ((patch.mode === 'custom') !== Boolean(patch.overrides)) return invalid()
    const next = resolve(patch.overrides)
    if (!next) return invalid()
    const used = records(t, db).execution.budget
    if (next.budget.turns < used.usedTurns || next.budget.calls < used.usedCalls)
      return fail(422, '限额不能低于已用预算。', 'VALIDATION_FAILED')
    const commit = beginExecution(t)
    db.configs[t.taskId] = next
    commit(patch.mode === 'inherit' ? '已恢复继承' : '已更新任务配置')
    return json(detail(t))
  }),
  http.post(base + '/tasks/:id/:action', ({ params, request }) => {
    const t = getTask(params.id)
    if (!t) return fail()
    if (!matches(t.version, request)) return conflict(t.version)
    const action = params.action
    if (action !== 'pause' && action !== 'resume' && action !== 'start' && action !== 'end')
      return fail()
    if (!t.actions.includes(action)) return fail(409, '任务状态已改变', 'STATE_CHANGED')
    if ((action === 'resume' || action === 'start') && detail(t).config.unavailableModelIds.length)
      return fail(409, '任务模型已不可用，请先调整任务配置。', 'STATE_CHANGED')
    if (action === 'end')
      for (const a of db.approvals.filter((a) => a.taskId === t.taskId)) finish(a, 'cancelled')
    const commit = beginExecution(t)
    t.status = action === 'pause' ? 'paused' : action === 'end' ? 'cancelled' : 'active'
    t.actions = actions(t.status)
    const demo = t.phase.startsWith('本地演示 · ')
    const label = {
      start: '任务已开始',
      resume: '已继续任务',
      pause: '已暂停任务',
      end: '任务已提前结束',
    }[action]
    if (!demo) t.phase = label
    if (action === 'start') {
      const room = getSession(t.sessionId)!
      room.activeTaskId = t.taskId
      if (demo) {
        walkthroughStep(t, commit, 15, 'Planner', '核对任务目标和预算')
        return json(t)
      }
      if (detail(t).engagement.policy === 'confirm_write') requestReview(t)
      else touch(room)
    }
    commit(label)
    if (action === 'start') approvePending()
    return json(t, action === 'end' ? 202 : 200)
  }),
  http.get(base + '/tasks/:id/nodes/:node/events', ({ params, request }) => {
    const t = getTask(params.id)
    if (!t) return fail()
    const { execution } = records(t, db)
    const node = execution.nodes.find((n) => n.nodeId === params.node)
    return node ? json(nodeHistory(execution, node, paramsOf(request))) : fail()
  }),
  http.get(base + '/tasks/:id/:resource', ({ params }) => {
    const t = getTask(params.id)
    if (!t) return fail()
    const data = records(t, db)
    switch (params.resource) {
      case 'execution':
        return json(data.execution)
      case 'facts':
        return json(page(data.facts))
      case 'intents':
        return json(page(data.intents))
      case 'activity':
        return json(page(data.activity))
      default:
        return fail()
    }
  }),
]

// Only the task center walkthrough uses timed local steps. The approval demo remains immediate.
function walkthroughStep(
  task: S['Task'],
  commit: ReturnType<typeof beginExecution>,
  progress: number,
  actor: string,
  text: string,
) {
  task.progress = progress
  task.phase = '本地演示 · ' + text
  const room = getSession(task.sessionId)!
  const msg = message(
    task.sessionId,
    task.taskId,
    'assistant',
    actor + ' · ' + text,
    db.messages.filter((m) => m.sessionId === task.sessionId).length + 1,
    crypto.randomUUID(),
  )
  msg.createdAt = now()
  db.messages.push(msg)
  touch(room)
  commit(text, actor)
}
export async function advanceWalkthrough(id: string, version: number) {
  const t = getTask(id)
  if (
    !t ||
    t.version !== version ||
    !t.phase.startsWith('本地演示 · ') ||
    t.status !== 'active' ||
    t.pendingApprovals
  )
    return false
  if (t.progress === 45 && !(await collectSample(id))) return false
  const commit = beginExecution(t)
  if (t.progress === 15) walkthroughStep(t, commit, 45, 'Planner', '已分配 Worker 核对示例资料')
  else if (t.progress === 45 && detail(t).engagement.policy === 'confirm_write') {
    requestReview(t)
    t.progress = 72
    t.phase = '本地演示 · 等待审批'
    commit('等待写入审批', db.approvals[0].initiator)
    approvePending()
  } else if (t.progress === 45 || t.progress === 72)
    walkthroughStep(t, commit, 90, 'Pi Engine', '正在整理本轮结果')
  else if (t.progress === 90) {
    t.status = 'completed'
    t.actions = actions(t.status)
    walkthroughStep(t, commit, 100, 'Pi Engine', '已完成，可回看执行记录')
  } else return false
  return true
}
