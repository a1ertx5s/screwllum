import { create } from 'zustand'
import { api, cache, unwrap, type S } from './client'
import { refreshExecution } from './executionEvents'
import { pending, patch } from './eventCache'

type Frame = S['EventEnvelope']
type Job = S['ReportJob']
type Update = {
  kind: 'approval' | 'evidence' | 'finding' | 'report'
  taskId: string
  id: string
  label: string
  text: string
  href: string
  time: string
}

// One row per affected resource. Later job states replace the running row.
export const useBusinessFeed = create<{ items: Update[] }>(() => ({ items: [] }))
function push(update: Update) {
  useBusinessFeed.setState(({ items }) => {
    const previous = items.find((i) => i.kind === update.kind && i.id === update.id)
    if (previous && Date.parse(previous.time) > Date.parse(update.time)) return { items }
    return {
      items: [update, ...items.filter((i) => i !== previous)]
        .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
        .slice(0, 12),
    }
  })
}
const refresh = (...queryKey: string[]) => cache.invalidateQueries({ queryKey })

async function refreshList(name: 'evidence' | 'finding', taskId: string, recount: boolean) {
  const prefix = name + '-list'
  // Preserve other tasks' lists and reapply the server's current filters.
  await cache.invalidateQueries({
    queryKey: [prefix],
    predicate: (q) => {
      const scope = (q.queryKey[1] as { taskId?: string })?.taskId
      return !scope || scope === taskId
    },
  })
  const execution = ['execution', taskId]
  if (!recount) return
  await pending(...execution)
  if (!cache.getQueryData(execution)) return
  // HTTP totals already include any replayed events. Never increment a snapshot blindly.
  const params = { query: { taskId, limit: 100 } }
  const page = await cache.fetchQuery<S['EvidencePage'] | S['FindingPage']>({
    queryKey: [prefix, { taskId }],
    queryFn: ({ signal }) =>
      name === 'evidence'
        ? unwrap(api.GET('/evidence', { params, signal }))
        : unwrap(api.GET('/findings', { params, signal })),
  })
  const key = name === 'evidence' ? 'evidence' : 'findings'
  patch<S['Execution']>(execution, (e) => e && { ...e, [key]: page.total })
}

export async function refreshEvidence(taskId: string, ids: string[]) {
  await Promise.all([
    refreshList('evidence', taskId, false),
    refresh('taskRecords', taskId, 'library'),
    refresh('evidence-options', taskId),
    ...ids.map((id) => refresh('evidence', id)),
  ])
}
function refreshFindings(taskId: string, recount = false) {
  return Promise.all([refreshList('finding', taskId, recount), refresh('taskRecords', taskId, 'issues')])
}

function cachedTask(taskId: string, sessionId: string) {
  return (
    cache.getQueryData<S['TaskDetail']>(['task', taskId])?.task ??
    cache.getQueryData<S['Execution']>(['execution', taskId])?.task ??
    cache.getQueryData<S['TaskPage']>(['tasks'])?.items.find((t) => t.taskId === taskId) ??
    cache
      .getQueryData<S['SessionDetail']>(['session', sessionId])
      ?.tasks.find((t) => t.taskId === taskId)
  )
}

export async function syncFinding(f: S['Finding']) {
  const key = ['finding', f.findingId]
  await pending(...key)
  const previous = cache.getQueryData<S['Finding']>(key)
  if (previous && (previous.taskId !== f.taskId || previous.version > f.version)) return false
  // A newer report can clear staleReportIds without changing the finding version.
  if (previous?.version !== f.version) cache.setQueryData(key, f)
  const tasks = [
    refreshFindings(f.taskId, true),
    refresh('dashboard'),
    refresh('todos'),
    refresh('reports'),
    refresh('search'),
  ]
  if (f.status !== 'candidate') {
    // Resolved candidates leave the preference-filtered notification list.
    tasks.push(refresh('notifications'), refreshEvidence(f.taskId, f.evidenceIds))
  }
  await Promise.all(tasks)
  return true
}

export async function syncApproval(a: S['Approval']) {
  const key = ['approval', a.approvalId]
  await pending(...key)
  const previous = cache.getQueryData<S['Approval']>(key)
  if (previous && (previous.taskId !== a.taskId || previous.version > a.version)) return false
  if (previous?.version !== a.version) cache.setQueryData(key, a)
  const updates = [refresh('approvals'), refresh('dashboard'), refresh('todos'), refresh('search')]
  // The normal task.updated frame already includes the affected nodes and counters.
  // If it is missing, recover that task without resetting unrelated conversations.
  const task = cachedTask(a.taskId, a.sessionId)
  if (task && task.pendingApprovalIds.includes(a.approvalId) !== (a.status === 'pending')) {
    updates.push(
      refreshExecution(a.taskId).then(() => undefined),
      refresh('tasks'),
      refresh('session', a.sessionId),
      refresh('messages', a.sessionId),
    )
  }
  await Promise.all(updates)
  return true
}

export async function syncJob(job: Job) {
  const key = ['report-job', job.jobId]
  await pending(...key)
  const old = cache.getQueryData<Job>(key)
  if (
    old &&
    (old.taskId !== job.taskId ||
      old.reportId !== job.reportId ||
      ((old.status === 'succeeded' || old.status === 'failed') && old.status !== job.status) ||
      (old.status === 'running' && job.status === 'queued') ||
      Date.parse(old.updatedAt) > Date.parse(job.updatedAt))
  )
    return false
  cache.setQueryData(key, job)
  if (!old || job.status === 'succeeded' || job.status === 'failed') await refresh('reports')
  if (job.status === 'succeeded') {
    // Only the current findings change. Immutable versioned report snapshots stay pinned.
    await Promise.all([
      refreshFindings(job.taskId),
      refresh('search'),
      cache.invalidateQueries({
        queryKey: ['finding'],
        predicate: (q) => (q.state.data as S['Finding'] | undefined)?.taskId === job.taskId,
      }),
    ])
  }
  return true
}

export function markNotificationsRead(read: S['ReadResult'], versions?: Map<string, number>) {
  cache.setQueryData<S['NotificationPage']>(['notifications'], (page) => {
    if (!page) return
    const ids = new Set(read.notificationIds)
    const items = page.items.map((row) =>
      ids.has(row.notificationId) && (!versions || versions.get(row.notificationId) === row.version)
        ? { ...row, read: true }
        : row,
    )
    return {
      ...page,
      items,
      unreadCount: page.nextCursor ? read.unreadCount : items.filter((n) => !n.read).length,
    }
  })
}
async function readReceipt(read: S['ReadResult']) {
  const page = cache.getQueryData<S['NotificationPage']>(['notifications'])
  if (!page) return
  const rows = page.items.filter((n) => read.notificationIds.includes(n.notificationId))
  // Receipts carry IDs only. A decision can reuse the request's ID with a
  // higher version, or a read can precede the create frame during recovery.
  if (
    rows.length !== read.notificationIds.length ||
    rows.some((n) => !n.read && n.version > 1) ||
    page.unreadCount - rows.filter((n) => !n.read).length !== read.unreadCount
  ) {
    await cache.fetchQuery({
      queryKey: ['notifications'],
      staleTime: 0,
      queryFn: () => unwrap(api.GET('/notifications')),
    })
    return
  }
  markNotificationsRead(read)
}
function notify(next: S['Notification']) {
  if (next.kind === 'finding') {
    const f = cache.getQueryData<S['Finding']>(['finding', next.target.id])
    if (f && f.status !== 'candidate') return
  }
  cache.setQueryData<S['NotificationPage']>(['notifications'], (page) => {
    if (!page) return
    const previous = page.items.find((n) => n.notificationId === next.notificationId)
    if (previous && previous.version >= next.version) return
    const items = [next, ...page.items.filter((n) => n !== previous)].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )
    return {
      ...page,
      items,
      total: page.total + Number(!previous),
      unreadCount: page.unreadCount + Number(!next.read) - Number(!!previous && !previous.read),
    }
  })
}

const decisions = {
  pending: '待审批',
  approved: '已批准',
  denied: '已拒绝',
  expired: '已过期',
  cancelled: '已撤回',
}
const verdicts = { candidate: '待复核', verified: '已验证', rejected: '已驳回' }
const jobs = { queued: '已排队', running: '生成中', succeeded: '已生成', failed: '生成失败' }

export async function applyBusinessEvent(event: Frame) {
  switch (event.type) {
    case 'notification.read':
      await pending('notifications')
      return readReceipt(event.payload)
    case 'notification.created':
      await pending('notifications')
      return notify(event.payload)
    case 'fact.created':
      if (event.payload.taskId === event.taskId && event.payload.nodeId === event.nodeId)
        await refresh('trend')
      return
    case 'approval.requested':
    case 'approval.decided':
    case 'evidence.created':
    case 'finding.updated':
    case 'report.updated':
      break
    default:
      return
  }
  const { taskId, sessionId, occurredAt: time } = event
  const task = cachedTask(taskId, sessionId)
  if (taskId !== event.payload.taskId || (task && sessionId !== task.sessionId)) return
  switch (event.type) {
    case 'approval.requested':
    case 'approval.decided': {
      const a = event.payload
      if (
        a.sessionId !== sessionId ||
        a.nodeId !== event.nodeId ||
        (a.status === 'pending') !== (event.type === 'approval.requested')
      )
        return
      const id = a.approvalId
      if (!(await syncApproval(a))) return
      push({
        kind: 'approval',
        taskId,
        id,
        label: decisions[a.status],
        text: a.title,
        href: '/reviews/' + id,
        time,
      })
      break
    }
    case 'evidence.created': {
      const e = event.payload
      const id = e.evidenceId
      if (event.nodeId !== e.nodeId) return
      await pending('evidence', id)
      const previous = cache.getQueryData<S['Evidence']>(['evidence', id])
      if (previous && (previous.taskId !== taskId || previous.version > e.version)) return
      if (!previous) cache.setQueryData(['evidence', id], e)
      await Promise.all([
        refreshList('evidence', taskId, true),
        refresh('taskRecords', taskId, 'library'),
        refresh('evidence-options', taskId),
        refresh('dashboard'),
        refresh('trend'),
        refresh('search'),
        refresh('reports'),
      ])
      push({
        kind: 'evidence',
        taskId,
        id,
        label: '已入库',
        text: e.title,
        href: '/library/' + id,
        time,
      })
      break
    }
    case 'finding.updated': {
      const f = event.payload
      const id = f.findingId
      if (!(await syncFinding(f))) return
      push({
        kind: 'finding',
        taskId,
        id,
        label: verdicts[f.status],
        text: f.title,
        href: '/issues/' + id,
        time,
      })
      break
    }
    case 'report.updated': {
      const job = event.payload
      if (!(await syncJob(job))) return
      push({
        kind: 'report',
        taskId,
        id: job.reportId,
        label: jobs[job.status],
        text: '评估报告' + (job.version ? ' · v' + job.version : ''),
        href: '/reports/' + taskId + (job.version ? '?version=' + job.version : ''),
        time,
      })
    }
  }
}
