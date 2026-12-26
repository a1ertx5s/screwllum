import type { S, Task } from '../api/client'
import { grants } from './engagements'
import { publish } from './events'
import { db, getTask, now } from './store'

export const approvalLabels = {
  pending: '待审批',
  approved: '已批准',
  denied: '已拒绝',
  expired: '已过期',
  cancelled: '已撤回',
}
const workspace = { taskId: null, sessionId: null, nodeId: null, turnId: null }
export function scope(task: Task) {
  return { ...workspace, taskId: task.taskId, sessionId: task.sessionId }
}
export function recordActivity(
  task: Task,
  actor: string,
  kind: S['Activity']['kind'],
  summary: string,
  links: S['ResourceRef'][],
) {
  const payload: S['Activity'] = {
    eventId: crypto.randomUUID(),
    taskId: task.taskId,
    kind,
    actor,
    summary,
    links,
    occurredAt: now(),
  }
  db.activity.unshift(payload)
  publish({ ...scope(task), type: 'activity.created', payload })
}

export function notifications() {
  const items: S['Notification'][] = db.approvals
    .filter((a) => db.settings.preferences.notifyReview && Number(a.approvalId.slice(4)) >= 12)
    .map((a) => ({
      kind: 'approval',
      notificationId: a.approvalId,
      read: db.readIds.includes(a.approvalId),
      title: a.title + ' · ' + approvalLabels[a.status] + ' · ' + getTask(a.taskId)?.name,
      target: { type: 'approval', id: a.approvalId, label: a.title },
      version: a.version,
      createdAt: a.result?.decidedAt ?? a.createdAt,
    }))

  const prefs = db.settings.preferences
  if (prefs.notifyIssue)
    for (const f of db.findings) {
      if (f.status !== 'candidate') continue
      const notificationId = f.findingId + '-v' + f.version
      items.push({
        notificationId,
        kind: 'finding',
        read: db.readIds.includes(notificationId),
        title: f.title,
        target: { type: 'finding', id: f.findingId, label: '待验证' },
        createdAt: f.createdAt,
        version: f.version,
      })
    }
  if (prefs.notifyExpiry)
    for (const g of grants()) {
      if (g.status !== 'expiring') continue
      const notificationId = g.engagementId + '-v' + g.version
      items.push({
        notificationId,
        kind: 'expiry',
        read: db.readIds.includes(notificationId),
        title: g.name,
        target: { type: 'engagement', id: g.engagementId, label: '授权将于 ' + g.validTo + ' 到期' },
        createdAt: g.updatedAt,
        version: g.version,
      })
    }
  return items.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

// Derive events from the same preference-filtered records as GET /notifications.
export function notify(id: string) {
  const payload = notifications().find((n) => n.target.id === id)
  if (payload) publish({ ...workspace, type: 'notification.created', payload })
}
export function publishApproval(payload: S['Approval']) {
  const { taskId, sessionId, nodeId } = payload
  const type = payload.status === 'pending' ? 'approval.requested' : 'approval.decided'
  publish({ taskId, sessionId, nodeId, turnId: null, type, payload })
  notify(payload.approvalId)
}
export function publishRead(payload: S['ReadResult']) {
  publish({ ...workspace, type: 'notification.read', payload })
}
