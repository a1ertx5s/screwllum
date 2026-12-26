import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { api, cache, mutationHeaders, unwrap, versionHeaders, type S } from '../src/api/client'
import { EventCursor } from '../src/api/events'
import { applyBusinessEvent, useBusinessFeed } from '../src/api/businessEvents'
import { handlers, resetMocks } from '../src/mocks/handlers'
import { db, initialCursor } from '../src/mocks/store'
import { mainId as taskId } from '../src/mocks/fixtures'
import { collectSample } from '../src/mocks/archive'
import { finish } from '../src/mocks/approvals'
import { advanceReports } from '../src/mocks/reports'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
  resetMocks()
  cache.clear()
  useBusinessFeed.setState({ items: [] })
})
afterAll(() => server.close())

const feed = () => useBusinessFeed.getState().items
const notes = () => unwrap(api.GET('/notifications'))
const inbox = () => cache.getQueryData<S['NotificationPage']>(['notifications'])!
const path = { taskId }

it('counts an archive batch once, with matching preview, trends and task-scoped records', async () => {
  const cursor = new EventCursor(initialCursor)
  const key = ['execution', taskId]
  cache.setQueryData(key, await unwrap(api.GET('/tasks/{taskId}/execution', { params: { path } })))
  const unrelated = ['evidence-list', { taskId: 'TSK-2026-045' }]
  cache.setQueryData(unrelated, { items: [] })
  cache.setQueryData(['notifications'], await notes())
  expect(await collectSample('missing')).toBe(false)
  expect(await collectSample(taskId)).toBe(true)
  expect(db.events.map((e) => e.type)).toEqual([
    'evidence.created',
    'finding.updated',
    'activity.created',
    'notification.created',
  ])
  for (const event of db.events) await cursor.accept(event)
  for (const event of db.events) expect(await cursor.accept(event)).toBe(false)
  expect(feed().map((i) => i.id)).toEqual(['F-009', 'EV-037'])
  expect(cache.getQueryData(key)).toMatchObject({ evidence: 37, findings: 6 })
  expect(cache.getQueryState(unrelated)?.isInvalidated).toBe(false)
  expect(inbox()).toEqual(await notes())
  expect(inbox().unreadCount).toBe(5)
  const params = { path: { evidenceId: 'EV-037' } }
  const preview = await unwrap(api.GET('/evidence/{evidenceId}/preview', { params }))
  const file = await unwrap(api.GET('/evidence/{evidenceId}/file', { params, parseAs: 'blob' }))
  expect(await file.text()).toBe(preview.text)
  expect(preview.text).toContain('第 3 版')
  expect(await unwrap(api.GET('/evidence/{evidenceId}', { params }))).toMatchObject({
    taskId,
    findingIds: ['F-009'],
    file: { bytes: file.size },
  })
  expect(await unwrap(api.GET('/dashboard'))).toMatchObject({ evidence: 77, todos: 5 })
  for (const days of [7, 14] as const) {
    const trend = await unwrap(api.GET('/dashboard/trend', { params: { query: { days } } }))
    expect(trend.points).toHaveLength(days)
    expect(trend).toMatchObject({ evidence: 77, facts: 38 })
    expect(trend.points.at(-1)).toMatchObject({ evidence: 37, facts: 18 })
  }
})

it('honors notification preferences without hiding a finding or allowing older frames to reopen it', async () => {
  db.settings.preferences.notifyIssue = false
  await collectSample(taskId)
  expect(db.events.some((e) => e.type === 'notification.created')).toBe(false)
  const created = db.events.find((e) => e.type === 'finding.updated')!
  await applyBusinessEvent({ ...created, taskId: 'TSK-2026-045' })
  expect(feed()).toHaveLength(0)
  await applyBusinessEvent(created)
  expect((await unwrap(api.GET('/dashboard/todos'))).total).toBe(5)
  await unwrap(
    api.POST('/findings/{findingId}/reviews', {
      params: { path: { findingId: 'F-009' }, header: versionHeaders(1) },
      body: { status: 'verified', note: '归档记录已核对', evidenceIds: ['EV-037'] },
    }),
  )
  for (const event of db.events.slice(3)) await applyBusinessEvent(event)
  await applyBusinessEvent(created)
  expect(feed()).toMatchObject([{ id: 'F-009', label: '已验证' }])
  expect(cache.getQueryData(['finding', 'F-009'])).toMatchObject({
    version: 2,
    status: 'verified',
    staleReportIds: ['rpt-' + taskId],
  })
  expect((await unwrap(api.GET('/dashboard/todos'))).total).toBe(4)
})

it('records read receipts only for changes and treats a decision as a new unread version', async () => {
  cache.setQueryData(['notifications'], await notes())
  const read = () =>
    unwrap(
      api.POST('/notifications/read', {
        params: { header: mutationHeaders() },
        body: { notificationIds: ['APR-012'] },
      }),
    )
  await read()
  await read()
  expect(db.events.map((e) => e.type)).toEqual(['notification.read'])
  await applyBusinessEvent(db.events[0])
  expect(inbox().unreadCount).toBe(3)
  expect((await unwrap(api.GET('/dashboard/todos'))).total).toBe(4)
  finish(db.approvals[0], 'approved')
  const decision = db.events.find((e) => e.type === 'approval.decided')!
  await applyBusinessEvent(decision)
  const note = db.events.find((e) => e.type === 'notification.created')!
  await applyBusinessEvent(note)
  await applyBusinessEvent(note)
  expect(inbox()).toEqual(await notes())
  expect(inbox().unreadCount).toBe(4)
  expect(feed()[0]).toMatchObject({ label: '已批准', href: '/reviews/APR-012' })
  expect((await unwrap(api.GET('/dashboard/todos'))).total).toBe(3)
})

it.each([true, false])(
  'finishes a report off-page without polling and protects prior versions (fail=%s)',
  async (fail) => {
    await collectSample(taskId)
    const job = await unwrap(
      api.POST('/tasks/{taskId}/reports', {
        params: { path, header: mutationHeaders() },
        headers: fail ? { 'X-Demo-Result': 'fail' } : {},
      }),
    )
    await advanceReports()
    db.jobs[0].started -= 1000
    await Promise.all([advanceReports(), advanceReports()])
    const frames = db.events.filter((e) => e.type === 'report.updated')
    const status = fail ? 'failed' : 'succeeded'
    expect(frames.map((e) => e.payload.status)).toEqual(['queued', 'running', status])
    for (const f of frames) await applyBusinessEvent(f)
    await applyBusinessEvent(frames[1])
    expect(cache.getQueryData(['report-job', job.jobId])).toMatchObject({ status })
    expect(feed()).toMatchObject([{ label: fail ? '生成失败' : '已生成' }])
    const read = (version: number) =>
      unwrap(
        api.GET('/reports/{reportId}/versions/{version}', {
          params: { path: { reportId: job.reportId, version } },
        }),
      )
    expect((await read(1)).evidence).toHaveLength(36)
    if (fail) expect(db.reports[taskId]).toBeUndefined()
    else {
      expect((await read(2)).evidence).toHaveLength(37)
      expect(db.findings[0].staleReportIds).toEqual([])
    }
  },
)
