import { advanceReports } from '../src/mocks/reports'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { handlers, resetMocks } from '../src/mocks/handlers'
import { db } from '../src/mocks/store'
import { actions, mainId } from '../src/mocks/fixtures'
import { ApiError, unwrap } from '../src/api/client'
import createClient from 'openapi-fetch'
import type { paths } from '../src/api/schema'

const server = setupServer(...handlers)
const client = createClient<paths>({
  baseUrl: 'http://localhost/api',
  fetch: (request) => globalThis.fetch(request),
})
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => resetMocks())
afterAll(() => server.close())

describe('task and conversation boundaries', () => {
  it('keeps task actions separate from approval state', () => {
    expect(actions('draft')).toContain('start')
    expect(actions('paused')).toContain('resume')
    expect(actions('completed')).toEqual([])
  })
  it('returns a typed error for unknown records', async () => {
    await expect(
      unwrap(client.GET('/tasks/{taskId}', { params: { path: { taskId: 'absent' } } })),
    ).rejects.toBeInstanceOf(ApiError)
  })
  it('rejects cross-session message targets', async () => {
    const response = client.POST('/sessions/{sessionId}/messages', {
      params: { path: { sessionId: 'docs' }, header: { 'Idempotency-Key': 'send-1' } },
      body: { taskId: mainId, text: '测试', citations: [], attachmentIds: [] },
    })
    await expect(unwrap(response)).rejects.toMatchObject({
      status: 422,
      problem: { code: 'REFERENCE_INVALID' },
    })
  })
  it('confirms a stale version does not resume or replay a transition', async () => {
    const params = {
      path: { taskId: mainId },
      header: { 'Idempotency-Key': 'pause-1', 'If-Match': '"1"' },
    }
    expect((await unwrap(client.POST('/tasks/{taskId}/pause', { params }))).status).toBe('paused')
    const resume = client.POST('/tasks/{taskId}/resume', {
      params: { ...params, header: { ...params.header, 'Idempotency-Key': 'resume-1' } },
    })
    await expect(unwrap(resume)).rejects.toMatchObject({ status: 412, problem: { currentVersion: 2 } })
  })
  it('creates exactly one draft for a repeated creation request', async () => {
    const create = (name = '资料复核') =>
      unwrap(
        client.POST('/tasks', {
          body: {
            name,
            objective: '核对归档文件',
            sessionId: 'nebula',
            clientRequestId: 'same-id',
            attachmentIds: [],
            kind: 'general',
            engagementId: 'AUTH-048',
            engagementVersion: 3,
            defaultsVersion: 1,
          },
        }),
      )
    const a = await create(),
      b = await create()
    expect(a.task.status).toBe('draft')
    expect(b.task.taskId).toBe(a.task.taskId)
    const room = await unwrap(
      client.GET('/sessions/{sessionId}', { params: { path: { sessionId: 'nebula' } } }),
    )
    await expect(create('变更内容')).rejects.toMatchObject({
      status: 409,
      problem: { code: 'IDEMPOTENCY_CONFLICT' },
    })
    expect(room.session.taskIds).toHaveLength(3)
    expect(room.session.activeTaskId).toBe(mainId)
  })
  it('keeps one decision and returns it to the second caller', async () => {
    const decide = (id: string) =>
      unwrap(
        client.POST('/approvals/{approvalId}/decision', {
          params: {
            path: { approvalId: 'APR-012' },
            header: { 'If-Match': '"1"', 'Idempotency-Key': id },
          },
          body: { decision: 'approved' },
        }),
      )
    const accepted = await decide('first')
    await expect(decide('second')).rejects.toMatchObject({
      status: 409,
      problem: { currentApproval: accepted },
    })
    expect((await unwrap(client.GET('/dashboard'))).pendingApprovals).toBe(0)
  })
})
describe('phase four consistency', () => {
  it('blocks archived conversation writes', async () => {
    const room = db.sessions.find((s) => s.sessionId === 'nebula')!
    room.state = 'archived'
    const length = db.messages.length
    const response = client.POST('/sessions/{sessionId}/messages', {
      params: { path: { sessionId: 'nebula' }, header: { 'Idempotency-Key': 'archive-1' } },
      body: { taskId: mainId, text: '测试', citations: [], attachmentIds: [] },
    })
    await expect(unwrap(response)).rejects.toMatchObject({
      status: 409,
      problem: { code: 'STATE_CHANGED' },
    })
    expect(db.messages).toHaveLength(length)
  })
  it('rejects the entire file update if one task belongs to another session', async () => {
    const file = db.files.find((f) => f.sessionId === 'nebula')!
    const previous = [...file.taskIds]
    const response = client.PUT('/sessions/{sessionId}/attachments/{attachmentId}/tasks', {
      params: {
        path: { sessionId: file.sessionId, attachmentId: file.attachmentId },
        header: { 'If-Match': '"1"', 'Idempotency-Key': 'file-1' },
      },
      body: { taskIds: [mainId, 'TSK-2026-039'] },
    })
    await expect(unwrap(response)).rejects.toMatchObject({
      status: 422,
      problem: { code: 'REFERENCE_INVALID' },
    })
    expect(file.taskIds).toEqual(previous)
    expect(file.version).toBe(1)
  })
  it('leaves no empty conversation or task for an invalid budget', async () => {
    const before = [db.sessions.length, db.tasks.length]
    const request = client.POST('/tasks', {
      body: {
        clientRequestId: 'bad-budget',
        sessionId: null,
        name: '复核',
        objective: '归档记录',
        kind: 'general',
        attachmentIds: [],
        engagementId: 'AUTH-048',
        engagementVersion: 3,
        defaultsVersion: 1,
        overrides: { budget: { workers: 0 } },
      },
    })
    await expect(unwrap(request)).rejects.toMatchObject({ status: 422 })
    expect([db.sessions.length, db.tasks.length]).toEqual(before)
  })
  it('expires a request on the next sync even outside the approval page', async () => {
    db.clockOrigin -= 31 * 60 * 1000
    expect((await unwrap(client.GET('/dashboard'))).pendingApprovals).toBe(0)
    const approval = await unwrap(
      client.GET('/approvals/{approvalId}', { params: { path: { approvalId: 'APR-012' } } }),
    )
    expect(approval.status).toBe('expired')
    expect(approval.result?.source).toBe('timeout')
  })
})
describe('authorization and archive integrity', () => {
  const path = { engagementId: 'AUTH-048' }
  const headers = (key: string, v: number) => ({ 'Idempotency-Key': key, 'If-Match': '"' + v + '"' })
  const enable = (engagementId: string, enabled: boolean, version: number, key: string) =>
    unwrap(
      client.PUT('/engagements/{engagementId}/enabled', {
        params: { path: { engagementId }, header: headers(key, version) },
        body: { enabled },
      }),
    )
  const review = (ids: string[], note: string, key: string, version = 1) =>
    unwrap(
      client.POST('/findings/{findingId}/reviews', {
        params: { path: { findingId: 'F-001' }, header: headers(key, version) },
        body: { status: 'verified', note, evidenceIds: ids },
      }),
    )
  it('uses inclusive validity intervals and cannot revive an expired grant by enabling it', async () => {
    const result = await unwrap(
      client.GET('/engagements', { params: { query: { from: '2026-10-31', to: '2026-10-31' } } }),
    )
    expect(result.items.map((e) => e.engagementId)).toEqual(['AUTH-017'])
    const off = await enable('AUTH-017', false, 1, 'disable')
    expect(off.status).toBe('disabled')
    const on = await enable('AUTH-017', true, 2, 'enable')
    expect(on).toMatchObject({ status: 'expired', usable: false })
    const future = await unwrap(
      client.GET('/engagements/{engagementId}', { params: { path: { engagementId: 'AUTH-051' } } }),
    )
    expect(future).toMatchObject({ status: 'scheduled', usable: false })
  })
  it('replays one grant update, checks If-Match and rejects obsolete creation data', async () => {
    const a = await enable(path.engagementId, false, 3, 'disable')
    expect(await enable(path.engagementId, false, 3, 'disable')).toEqual(a)
    await expect(enable(path.engagementId, true, 3, 'other')).rejects.toMatchObject({ status: 412 })
    const history = await unwrap(client.GET('/engagements/{engagementId}/history', { params: { path } }))
    expect(history.items.map((c) => c.snapshot.version)).toEqual([4, 3, 2, 1])
    const options = await unwrap(client.GET('/tasks/create-options'))
    expect(options.engagements.find((e) => e.snapshot.engagementId === path.engagementId)?.usable).toBe(
      false,
    )
    await expect(
      unwrap(
        client.POST('/tasks', {
          body: {
            name: '旧版授权',
            kind: 'general',
            objective: '归档核对',
            engagementId: path.engagementId,
            engagementVersion: 3,
            defaultsVersion: 1,
            sessionId: 'nebula',
            attachmentIds: [],
            clientRequestId: 'old-grant',
          },
        }),
      ),
    ).rejects.toMatchObject({ status: 409, problem: { code: 'STALE_OPTIONS' } })
    expect(
      (await unwrap(client.GET('/tasks/{taskId}', { params: { path: { taskId: mainId } } }))).engagement
        .version,
    ).toBe(3)
  })
  it('filters evidence and enforces missing source and bookmark version checks', async () => {
    const path = { evidenceId: 'EV-032' }
    await expect(
      unwrap(client.GET('/evidence/{evidenceId}/preview', { params: { path } })),
    ).rejects.toMatchObject({ status: 410 })
    await expect(
      unwrap(client.GET('/evidence/{evidenceId}/file', { params: { path }, parseAs: 'blob' })),
    ).rejects.toMatchObject({ status: 410 })
    const star = (key: string) =>
      unwrap(
        client.PUT('/evidence/{evidenceId}/bookmark', {
          params: { path: { evidenceId: 'EV-034' }, header: headers(key, 1) },
          body: { starred: true },
        }),
      )
    await star('once')
    await expect(star('again')).rejects.toMatchObject({ status: 412 })
    const files = await unwrap(
      client.GET('/evidence', {
        params: {
          query: {
            taskId: mainId,
            starred: true,
            linked: true,
            nodeId: 'w3',
            type: 'log',
            from: '2026-12-26',
            to: '2026-12-26',
          },
        },
      }),
    )
    expect(files.items.map((e) => e.evidenceId)).toEqual(['EV-034'])
  })
  it('requires a note and distinct archived evidence in the same task before deciding', async () => {
    for (const ids of [[], ['EV-034', 'EV-034'], ['API-012'], ['EV-032'], ['absent']]) {
      await expect(review(ids, '验证', 'bad')).rejects.toMatchObject({
        status: 422,
        problem: { code: 'REFERENCE_INVALID' },
      })
    }
    await expect(review(['EV-034'], '   ', 'blank')).rejects.toMatchObject({ status: 422 })
    await expect(review(['EV-034'], '核对', 'stale', 2)).rejects.toMatchObject({ status: 412 })
    expect(db.findings[0].history).toEqual([])
    expect(db.findings[0].staleReportIds).toEqual([])
  })
  it('records one review and invalidates only the corresponding report and todo', async () => {
    const accepted = await review(['EV-034', 'EV-036'], '资料一致', 'review')
    expect(await review(['EV-034', 'EV-036'], '资料一致', 'review')).toEqual(accepted)
    await expect(review(['EV-034'], '改动', 'review')).rejects.toMatchObject({
      status: 409,
      problem: { code: 'IDEMPOTENCY_CONFLICT' },
    })
    await expect(review(['EV-034'], '新决定', 'new')).rejects.toMatchObject({
      status: 409,
      problem: { code: 'STATE_CHANGED' },
    })
    expect(db.findings[0].history).toHaveLength(1)
    const reports = await unwrap(client.GET('/reports'))
    expect(reports.items.filter((r) => r.stale).map((r) => r.taskId)).toEqual([mainId])
    const todos = await unwrap(client.GET('/dashboard/todos'))
    expect(todos.items.filter((t) => t.kind === 'finding').map((t) => t.target.id)).toEqual(['F-002'])
  })
})
describe('versioned delivery, citations and settings', () => {
  it('deduplicates report jobs and keeps the first snapshot while a job runs', async () => {
    const path = { taskId: mainId }
    const start = (key: string) =>
      unwrap(
        client.POST('/tasks/{taskId}/reports', { params: { path, header: { 'Idempotency-Key': key } } }),
      )
    const job = await start('generate-1')
    expect(await start('generate-1')).toEqual(job)
    await expect(start('generate-2')).rejects.toMatchObject({ status: 409 })
    expect(db.jobs).toHaveLength(1)
    db.jobs[0].started -= 1000
    await Promise.all([advanceReports(), advanceReports()])
    const poll = () =>
      unwrap(client.GET('/report-jobs/{jobId}', { params: { path: { jobId: job.jobId } } }))
    await Promise.all([poll(), poll()])
    expect(db.reports[mainId]).toHaveLength(1)
    expect((await poll()).version).toBe(2)
    expect(
      (
        await unwrap(
          client.GET('/reports/{reportId}/versions/{version}', {
            params: { path: { reportId: job.reportId!, version: 1 } },
          }),
        )
      ).version,
    ).toBe(1)
  })
  it('keeps a single revision for retries and rejects stale edits and draft citations', async () => {
    const original = structuredClone(db.documents[0].current)
    const path = { documentId: original.documentId }
    const update = (id: string) =>
      unwrap(
        client.PUT('/knowledge/documents/{documentId}', {
          params: { path, header: { 'Idempotency-Key': id, 'If-Match': '"1"' } },
          body: { title: '新标题', categoryId: 'general', body: '核对记录', tags: [], sources: [] },
        }),
      )
    expect((await update('edit-1')).current.revision).toBe(2)
    expect((await update('edit-1')).current.revision).toBe(2)
    await expect(update('edit-2')).rejects.toMatchObject({ status: 412 })
    expect(db.revisions[path.documentId]).toHaveLength(2)
    expect(db.revisions[path.documentId][1]).toEqual(original)
    await expect(
      unwrap(
        client.POST('/sessions/{sessionId}/messages', {
          params: { path: { sessionId: 'nebula' }, header: { 'Idempotency-Key': 'ref-1' } },
          body: {
            taskId: mainId,
            text: '先核对',
            citations: [{ ...path, revision: 1 }],
            attachmentIds: [],
          },
        }),
      ),
    ).rejects.toMatchObject({ status: 422, problem: { code: 'REFERENCE_INVALID' } })
    expect(db.documents[0].referencedBy).toEqual([])
  })
  it('previews provider changes without writes and rejects incomplete or invalid substitutions atomically', async () => {
    const original = structuredClone(db.settings)
    const p = structuredClone(original.providers[0])
    p.models[0].enabled = false
    const impact = await unwrap(
      client.POST('/settings/impact', { body: { action: 'save', provider: p } }),
    )
    expect(impact.affectedSlots).toEqual(['shared', 'pi', 'planner', 'worker'])
    expect(impact.affectedTaskIds).toContain(mainId)
    expect(db.settings).toEqual(original)
    const params = {
      path: { providerId: p.providerId },
      header: { 'If-Match': '"1"', 'Idempotency-Key': 'replace-1' },
    }
    await expect(
      unwrap(
        client.PUT('/settings/providers/{providerId}', {
          params,
          body: { provider: p, replacements: { ...original.allocation.assignment, shared: 'local.b' } },
        }),
      ),
    ).rejects.toMatchObject({ status: 422 })
    expect(db.settings).toEqual(original)
  })
  it('preferences and reset keep task data and knowledge while enforcing the latest settings version', async () => {
    const preferences = { ...db.settings.preferences, chatOpen: false }
    const header = { 'If-Match': '"1"', 'Idempotency-Key': 'prefs-1' }
    const put = () =>
      unwrap(client.PUT('/settings/preferences', { params: { header }, body: preferences }))
    expect(await put()).toMatchObject({ version: 2, defaultsVersion: 1 })
    expect(await put()).toMatchObject({ version: 2, defaultsVersion: 1 })
    const reset = (v: number) =>
      unwrap(
        client.POST('/settings/reset', {
          params: { header: { 'If-Match': '"' + v + '"', 'Idempotency-Key': 'reset-' + v } },
        }),
      )
    await expect(reset(1)).rejects.toMatchObject({ status: 412 })
    db.documents[0].starred = true
    const records = () => [db.tasks, db.messages, db.documents, db.approvals, db.reports]
    const before = structuredClone(records())
    expect(await reset(2)).toMatchObject({
      version: 3,
      defaultsVersion: 1,
      preferences: { chatOpen: true },
    })
    expect(records()).toEqual(before)
  })
})

describe('phase 4.2 workspace index', () => {
  it('locates records by task and exposes non-overlapping search pages', async () => {
    const search = (cursor?: string) =>
      unwrap(
        client.GET('/search', { params: { query: { query: 'FACT-', type: 'fact', limit: 4, cursor } } }),
      )
    const first = await search()
    const next = await search(first.nextCursor!)
    expect(first.total).toBeGreaterThan(8)
    expect(new Set([...first.items, ...next.items].map((x) => x.taskId + x.id)).size).toBe(8)
    expect(first.items[0]).toMatchObject({ type: 'fact', taskId: mainId, id: 'FACT-001' })
  })
  it('keeps the unread total consistent with local preferences and existing todos', async () => {
    const notes = () => unwrap(client.GET('/notifications'))
    const before = await notes()
    expect(before.unreadCount).toBe(4)
    const ids = before.items.filter((n) => n.kind === 'finding').map((n) => n.notificationId)
    const result = await unwrap(
      client.POST('/notifications/read', {
        params: { header: { 'Idempotency-Key': 'mark-two' } },
        body: { notificationIds: ids },
      }),
    )
    expect(result.unreadCount).toBe(2)
    expect((await notes()).unreadCount).toBe(2)
    db.settings.preferences.notifyExpiry = false
    expect((await notes()).unreadCount).toBe(1)
    expect((await unwrap(client.GET('/dashboard/todos'))).total).toBe(4)
  })
})

describe('node event history', () => {
  function events(
    nodeId: string,
    query?: { limit?: number; cursor?: string; round?: number; query?: string },
    taskId = mainId,
  ) {
    return unwrap(
      client.GET('/tasks/{taskId}/nodes/{nodeId}/events', {
        params: { path: { taskId, nodeId }, query },
      }),
    )
  }
  it('uses one ordered handoff history with different node perspectives', async () => {
    const planner = await events('planner')
    const worker = await events('w2')
    expect(worker.items.every((r) => r.nodeId === 'w2' && !!r.receiver)).toBe(true)
    expect(worker.items.map((r) => r.kind)).toEqual(['assignment', 'progress', 'feedback'])
    for (const r of [worker.items[0], worker.items[2]]) {
      expect(planner.items.find((p) => p.eventId === r.eventId)).toEqual({ ...r, nodeId: 'planner' })
    }
    expect(planner.items.map((r) => r.eventId)).not.toContain(worker.items[1].eventId)
    expect((await events('planner', { query: 'INT-010', round: 4 })).items[0].eventId).toBe(
      worker.items[0].eventId,
    )
    expect((await events('w2', { round: 3 })).total).toBe(0)
    expect(
      (await events('w2', undefined, 'TSK-2026-045')).items
        .flatMap((r) => r.links)
        .some((l) => l.id.startsWith('EV-')),
    ).toBe(false)
    await expect(events('w99')).rejects.toMatchObject({ status: 404 })
  })
  it('pages backwards without overlapping or reversing the messages in each page', async () => {
    const all = await events('planner')
    const latest = await events('planner', { limit: 3 })
    expect(latest.total).toBe(all.total)
    expect(latest.items).toEqual(all.items.slice(-3))
    const previous = await events('planner', { cursor: latest.nextCursor!, limit: 100 })
    expect([...previous.items, ...latest.items]).toEqual(all.items)
    expect(previous.nextCursor).toBeNull()
    expect(all.items.every((r, i) => !i || r.sequence > all.items[i - 1].sequence)).toBe(true)
  })
})
