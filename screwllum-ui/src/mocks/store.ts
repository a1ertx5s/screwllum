import { HttpResponse } from 'msw'
import type { S, Task } from '../api/client'
import { config, engagements, initialData, asOf, type Workspace } from './fixtures'
export const initialCursor = 'evt-108'
const onboarding =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('setup') === '1'
const key = onboarding ? 'screwllum-ui.mock.setup.v1' : 'screwllum-ui.mock.v1'
function seedWorkspace() {
  const data = initialData()
  if (onboarding) {
    data.settings.providers = []
    data.settings.allocation.assignment = { shared: '', pi: '', planner: '', worker: '' }
    data.settings.defaults = { workers: 3, turns: 15, calls: 70 }
  }
  return data
}
function restore(): Workspace {
  try {
    const value = sessionStorage.getItem(key)
    if (value) {
      const data = JSON.parse(value)
      if (data.settings) return { events: [], generations: [], collected: [], autoContinue: {}, ...data }
      // Preserve phase 3 records in already-open tabs.
      const defaults = initialData()
      if (data.approvals) return { ...defaults, ...data }
      return {
        ...defaults,
        ...data,
        approvals: [data.approval, ...defaults.approvals.slice(1)],
        readIds: data.read ? ['APR-012'] : [],
      }
    }
  } catch {
    /* Browser storage may be disabled or absent in tests. */
  }
  return seedWorkspace()
}
let db = restore()
export function resetMocks() {
  db = seedWorkspace()
  save()
}
function save() {
  try {
    sessionStorage.setItem(key, JSON.stringify(db))
  } catch {
    /* Keep changes in memory. */
  }
}
function json<T>(value: T, status = 200) {
  return new HttpResponse(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'X-Request-Id': crypto.randomUUID(),
      'X-Synced-At': now(),
      'X-Event-Cursor': db.events.at(-1)?.eventId ?? initialCursor,
    },
  })
}
function fail(
  status = 404,
  message = '找不到这条记录',
  code = 'NOT_FOUND',
  extra: Partial<S['Problem']> = {},
) {
  const requestId = crypto.randomUUID()
  return HttpResponse.json(
    { code, message, requestId, retryable: status >= 500, ...extra } satisfies S['Problem'],
    { status, headers: { 'X-Request-Id': requestId } },
  )
}
function page<T>(items: T[]) {
  return { items, total: items.length, nextCursor: null }
}
function taskCounts() {
  const tally: S['TaskCounts'] = {
    draft: 0,
    active: 0,
    paused: 0,
    completed: 0,
    failed: 0,
    closing: 0,
    cancelled: 0,
    all: db.tasks.length,
    pendingApproval: 0,
  }
  for (const t of db.tasks) {
    tally[t.status]++
    if (t.pendingApprovals) tally.pendingApproval++
  }
  return tally
}
function detail(task: Task): S['TaskDetail'] {
  const stored = db.configs[task.taskId] ?? config
  const unavailableModelIds = Array.from(new Set(Object.values(stored.models))).filter(
    (id) =>
      !db.settings.providers.some(
        (p) => p.enabled && p.models.some((m) => m.enabled && m.modelId === id),
      ),
  )
  return {
    task,
    clientRequestId:
      Object.keys(db.requests).find((k) => db.requests[k] === task.taskId) ?? 'seed-' + task.taskId,
    objective: db.objectives[task.taskId] ?? '核对已归档的材料与配置基线，汇总复核结果。',
    engagement:
      db.snapshots[task.taskId] ?? engagements.find((e) => e.engagementId === task.engagementId)!,
    config: { ...stored, unavailableModelIds },
    attachmentIds: db.files.filter((f) => f.taskIds.includes(task.taskId)).map((f) => f.attachmentId),
    sourceMessageId: db.sources[task.taskId] ?? null,
    createdAt: db.created[task.taskId] ?? '2026-12-26T14:07:41+08:00',
    endedAt: ['completed', 'cancelled'].includes(task.status) ? task.updatedAt : null,
    endReason: task.status === 'cancelled' ? '主动结束' : null,
  }
}
function log(t: Task, summary: string, actor = '操作员') {
  t.lastActivity = summary
  t.updatedAt = now()
  t.version++
  db.activity.unshift({
    eventId: crypto.randomUUID(),
    actor,
    taskId: t.taskId,
    summary,
    occurredAt: t.updatedAt,
    kind: 'task',
    links: [],
  })
}
// Keep new records on the same UTC+8 simulation clock as the fixtures.
export function localIso(ms: number) {
  return new Date(ms + 8 * 3600_000).toISOString().replace('Z', '+08:00')
}
function now() {
  return localIso(Date.parse(asOf) + Date.now() - db.clockOrigin)
}
const getTask = (id: unknown) => db.tasks.find((t) => t.taskId === id)
const getSession = (id: unknown) => db.sessions.find((s) => s.sessionId === id)
const paramsOf = (req: Request) => new URL(req.url).searchParams
const matches = (version: number, req: Request) => req.headers.get('If-Match') === '"' + version + '"'
const conflict = (version: number) =>
  fail(412, '记录已改变，请刷新后重试', 'VERSION_CONFLICT', { currentVersion: version })

const base = (typeof window === 'undefined' ? 'http://localhost' : window.location.origin) + '/api'

export {
  base,
  db,
  save,
  now,
  json,
  fail,
  log,
  taskCounts,
  detail,
  conflict,
  matches,
  paramsOf,
  getTask,
  getSession,
  page,
}
export function openSessions() {
  return db.sessions
    .filter((r) => r.state === 'open')
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt),
    )
}
export function touch(room: S['Session']) {
  room.version++
  room.lastActivityAt = now()
}
// Cache successful writes so a retried operation cannot produce a second revision.
export function writeOnce(
  request: Request,
  body: unknown,
  run: (commit: (result: unknown, status?: number) => Response) => Response,
) {
  const key = request.headers.get('Idempotency-Key')
  if (!key) return fail(422, '缺少请求编号', 'VALIDATION_FAILED')
  const id = [request.method, request.url, key].join(' ')
  const payload = JSON.stringify(body)
  const stored = db.receiptsByKey[id]
  if (stored)
    return payload === stored.payload
      ? json(stored.result, stored.status)
      : fail(409, '请求编号已用于其他内容', 'IDEMPOTENCY_CONFLICT')
  return run((result, status = 200) => {
    db.receiptsByKey[id] = { payload, result: structuredClone(result), status }
    save()
    return json(result, status)
  })
}
export function inRange(q: URLSearchParams, from: string, to = from) {
  if (q.get('from') && q.get('to') && q.get('from')! > q.get('to')!) return false
  return (
    (!q.get('from') || to.slice(0, 10) >= q.get('from')!) &&
    (!q.get('to') || from.slice(0, 10) <= q.get('to')!)
  )
}
export function includesSearch(q: URLSearchParams, ...parts: (string | undefined)[]) {
  return parts
    .join(' ')
    .toLowerCase()
    .includes((q.get('query') ?? '').trim().toLowerCase())
}
