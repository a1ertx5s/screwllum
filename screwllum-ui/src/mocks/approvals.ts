import { beginExecution } from './executionEvents'
import { approvalLabels, notifications, publishRead } from './business'
import { http } from 'msw'
import type { S, Task } from '../api/client'
import { message } from './fixtures'
import {
  base,
  db,
  detail,
  save,
  localIso,
  now,
  json,
  fail,
  getTask,
  getSession,
  matches,
  conflict,
  page,
  paramsOf,
  touch,
} from './store'

export function requestReview(task: Task) {
  const room = getSession(task.sessionId)!
  const approvalId = 'APR-' + String(7 + db.approvals.length).padStart(3, '0')
  const createdAt = now()
  const n =
    db.activity.filter((a) => a.taskId === task.taskId && a.kind === 'intent').length ||
    Math.min(3, db.configs[task.taskId]?.budget.workers ?? 3)
  const a: S['Approval'] = {
    approvalId,
    taskId: task.taskId,
    sessionId: room.sessionId,
    nodeId: 'w' + n,
    engagementId: task.engagementId,
    engagementVersion: detail(task).engagement.version,
    version: 1,
    title: '写入审计摘要',
    initiator: 'Worker 0' + n,
    scope: '本次任务临时工作区 · audit-summary.md',
    preview: '申请将「' + task.name + '」的复核摘要保存至本次任务归档目录。',
    status: 'pending',
    createdAt,
    serverTime: createdAt,
    expiresAt: localIso(Date.parse(createdAt) + 1800000),
    result: null,
  }
  db.approvals.unshift(a)
  task.pendingApprovals = 1
  task.pendingApprovalIds = [approvalId]
  task.waitReason = '等待审批'
  const msg = message(
    room.sessionId,
    task.taskId,
    'assistant',
    '资料整理已就绪，请核对以下写入申请。',
    db.messages.filter((m) => m.sessionId === room.sessionId).length + 1,
    crypto.randomUUID(),
  )
  msg.createdAt = createdAt
  msg.links = [{ type: 'approval', id: approvalId, label: a.initiator + ' · ' + a.title }]
  db.messages.push(msg)
  touch(room)
}
export function finish(
  a: S['Approval'],
  status: Exclude<S['Approval']['status'], 'pending'>,
  actor: string | null = null,
  note?: string,
) {
  if (a.status !== 'pending') return
  const task = getTask(a.taskId)!
  const commit = beginExecution(task)
  a.status = status
  db.readIds = db.readIds.filter((id) => id !== a.approvalId)
  a.version++
  a.serverTime = now()
  const effect =
    status === 'approved'
      ? '已确认写入步骤'
      : status === 'cancelled'
        ? '任务已提前结束，撤回写入申请'
        : '已跳过本次写入，其他步骤可继续'
  a.result = {
    actor,
    note: note?.trim() || null,
    source: status === 'expired' ? 'timeout' : status === 'cancelled' ? 'withdrawn' : 'operator',
    effect,
    decidedAt: a.serverTime,
  }
  task.pendingApprovalIds = task.pendingApprovalIds.filter((id) => id !== a.approvalId)
  task.pendingApprovals = task.pendingApprovalIds.length
  if (!task.pendingApprovals) task.waitReason = null
  for (const m of db.messages) {
    const link = m.links.find((l) => l.type === 'approval' && l.id === a.approvalId)
    if (link) {
      link.label = a.title + ' · ' + approvalLabels[status]
      m.version++
    }
  }
  if (task.progress === 72 && task.phase.startsWith('本地演示 · ') && status !== 'cancelled') {
    task.phase = '本地演示 · ' + effect
  }
  commit(approvalLabels[status] + ' · ' + effect)
}
export function approvePending() {
  if (!db.autoApprove) return
  for (const item of db.approvals) {
    if (item.status === 'pending') finish(item, 'approved', 'settings-auto-approve', '全局自动审批')
  }
}
export function expireApprovals() {
  for (const a of db.approvals)
    if (a.status === 'pending' && Date.parse(a.expiresAt) <= Date.parse(now())) finish(a, 'expired')
}
function selected(request: Request) {
  const q = paramsOf(request),
    keyword = (q.get('query') ?? '').toLowerCase()
  return db.approvals
    .filter(
      (a) =>
        ['status', 'taskId', 'sessionId', 'nodeId', 'engagementId'].every(
          (k) => !q.has(k) || q.get(k) === a[k as keyof S['Approval']],
        ) &&
        (!q.get('from') || a.createdAt.slice(0, 10) >= q.get('from')!) &&
        (!q.get('to') || a.createdAt.slice(0, 10) <= q.get('to')!) &&
        [a.approvalId, a.title, a.taskId, a.initiator, a.scope, getTask(a.taskId)?.name]
          .join(' ')
          .toLowerCase()
          .includes(keyword),
    )
    .sort((a, b) =>
      a.status === 'pending' && b.status === 'pending'
        ? Date.parse(a.expiresAt) - Date.parse(b.expiresAt)
        : Number(b.status === 'pending') - Number(a.status === 'pending') ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )
    .map((a) => ({ ...a, serverTime: now() }))
}
const setting = base + '/settings/approval-mode'
export const approvalHandlers = [
  http.get(setting, () => json({ autoApprove: db.autoApprove ?? false })),
  http.put(setting, async ({ request }) => {
    const input = await request.json()
    if (
      !input ||
      typeof input !== 'object' ||
      !('autoApprove' in input) ||
      typeof input.autoApprove !== 'boolean' ||
      Object.keys(input).length !== 1
    )
      return fail(422, '请提交有效的审批开关状态', 'VALIDATION_FAILED')
    if (db.autoApprove !== input.autoApprove) {
      db.autoApprove = input.autoApprove
      approvePending()
      save()
    }
    return json({ autoApprove: db.autoApprove })
  }),
  http.get(base + '/approvals', ({ request }) => json(page(selected(request)))),
  http.get(
    base + '/approvals/export',
    ({ request }) =>
      new Response(JSON.stringify(selected(request), null, 2), {
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': 'attachment; filename="approvals.json"',
        },
      }),
  ),
  http.get(base + '/approvals/:id', ({ params }) => {
    const a = db.approvals.find((r) => r.approvalId === params.id)
    return a ? json({ ...a, serverTime: now() }) : fail()
  }),
  http.post(base + '/approvals/:id/decision', async ({ request, params }) => {
    const input = (await request.json()) as S['Decision']
    const a = db.approvals.find((r) => r.approvalId === params.id)
    if (!a) return fail()
    if (!['approved', 'denied'].includes(input.decision) || (input.note?.length ?? 0) > 260)
      return fail(422, '请检查决定与意见', 'VALIDATION_FAILED')
    if (a.status === 'pending' && !matches(a.version, request)) return conflict(a.version)
    const scenario = request.headers.get('X-Demo-Result')
    if (scenario === 'approved' || scenario === 'denied')
      finish(a, scenario, '其他操作员', '已由另一位操作员核对。')
    if (a.status === 'pending' && scenario === 'expired') {
      a.expiresAt = now()
      expireApprovals()
    }
    expireApprovals()
    if (a.status !== 'pending')
      return fail(409, '本次决定未提交，已显示生效结果。', 'APPROVAL_CLOSED', { currentApproval: a })
    finish(a, input.decision, '操作员', input.note)
    return json(a)
  }),
  http.get(base + '/notifications', () => {
    const items = notifications()
    return json({ ...page(items), unreadCount: items.filter((n) => !n.read).length })
  }),
  http.post(base + '/notifications/read', async ({ request }) => {
    const { notificationIds } = (await request.json()) as S['MarkRead']
    const unread = notifications().filter((n) => !n.read)
    const changed = unread
      .filter((n) => notificationIds.includes(n.notificationId))
      .map((n) => n.notificationId)
    const result = { notificationIds: changed, unreadCount: unread.length - changed.length }
    if (changed.length) {
      db.readIds.push(...changed)
      publishRead(result)
      save()
    }
    return json(result)
  }),
]
