import { publish } from './events'
import { recordActivity, scope } from './business'
import { http } from 'msw'
import type { S, Task } from '../api/client'
import { asOf, initialData, counts, type Workspace } from './fixtures'
import {
  base,
  db,
  save,
  now,
  json,
  page,
  fail,
  writeOnce,
  getTask,
  paramsOf,
  includesSearch,
} from './store'
import { download, records } from './archive'

type Snapshot = S['ReportSnapshot']
type Job = S['ReportJob']
const reportId = (id: string) => 'rpt-' + id
const latest = (id: string) => db.reports[id]?.at(-1)
const pending = (j: Job) => j.status === 'queued' || j.status === 'running'
function head(t: Task): S['ReportHead'] {
  const id = t.taskId
  const prior = latest(id)
  const version = prior?.version ?? (counts[id] ? 1 : null)
  const job = db.jobs.find((e) => e.job.taskId === id)?.job
  const generated = prior?.generatedAt ?? asOf
  const stale =
    !!version &&
    (db.findings.some((f) => f.staleReportIds.includes(reportId(id))) ||
      db.approvals.some(
        (a) => a.taskId === id && a.result && Date.parse(a.result.decidedAt) > Date.parse(generated),
      ) ||
      Date.parse(t.updatedAt) > Date.parse(generated))
  const running = job && pending(job)
  const hasRecords = Boolean(
    version || t.progress || db.activity.some((a) => a.taskId === id && t.status !== 'draft'),
  )
  return {
    taskId: id,
    taskName: t.name,
    reportId: version || job ? reportId(id) : null,
    latestVersion: version,
    stale,
    asOf: version ? generated : null,
    jobId: job && job.status !== 'succeeded' ? job.jobId : null,
    canGenerate: hasRecords && !running,
    reason: running ? '已有生成作业' : !hasRecords ? '任务开始后可生成报告' : null,
  }
}
async function snapshot(data: Workspace, id: string, version: number, stamp: string): Promise<Snapshot> {
  const task = data.tasks.find((t) => t.taskId === id)!
  const findings = data.findings
    .filter((f) => f.taskId === id)
    .map((f) => ({ ...f, staleReportIds: [] }))
  const approvals = data.approvals.filter((a) => a.taskId === id)
  const evidence = (await records(data))
    .filter((r) => r.item.taskId === id)
    .map(({ item: e }) => ({
      ...e,
      ...data.stars[e.evidenceId],
      findingIds: findings.filter((f) => f.evidenceIds.includes(e.evidenceId)).map((f) => f.findingId),
    }))
  const engagement = data.snapshots[id]
  const sections = [
    {
      title: '任务概述',
      body: data.objectives[id] ?? '核对已归档的材料与配置基线，汇总复核结果。',
      links: [],
    },
    {
      title: '授权边界',
      body: engagement.scope + '。排除项为' + (engagement.exclusions.join('、') || '无') + '。',
      links: [],
    },
    {
      title: '复核摘要',
      body:
        '已归档 ' +
        evidence.length +
        ' 份证据，记录 ' +
        findings.length +
        ' 项发现。仅已验证项目纳入确认结论。',
      links: [],
    },
  ]
  return structuredClone({
    taskId: id,
    reportId: reportId(id),
    version,
    asOf: stamp,
    generatedAt: stamp,
    task,
    engagement,
    sections,
    approvals,
    findings,
    evidence,
    formats: ['json', 'md'],
  } satisfies Snapshot)
}
// Re-create the original fixture version from the unmodified seed, never from live findings.
async function read(id: unknown, version: unknown) {
  const task = db.tasks.find((t) => reportId(t.taskId) === id)
  if (!task) return
  const v = Number(version)
  if (v === 1 && counts[task.taskId]) return snapshot(initialData(), task.taskId, 1, asOf)
  return db.reports[task.taskId]?.find((r) => r.version === v)
}
function publishJob(job: Job) {
  const task = getTask(job.taskId)!
  publish({ ...scope(task), type: 'report.updated', payload: job })
  if (!pending(job))
    recordActivity(
      task,
      '报告中心',
      'report',
      job.status === 'failed' ? '报告生成失败' : '报告已生成 · v' + job.version,
      [{ type: 'report', id: job.reportId, label: '查看报告' }],
    )
}
export async function advanceReports() {
  await Promise.all(db.jobs.filter((e) => pending(e.job)).map(progress))
}
async function progress(entry: Workspace['jobs'][number]) {
  const { job } = entry
  if (!pending(job)) return
  if (Date.now() - entry.started < 850) {
    if (job.status === 'queued') {
      job.status = 'running'
      job.updatedAt = now()
      publishJob(job)
      save()
    }
    return
  }
  await records()
  if (!pending(job)) return
  const stamp = now()
  job.updatedAt = stamp
  if (entry.fail) {
    job.status = 'failed'
    job.reason = '本次模拟生成失败，已保留原有版本。'
    job.retryable = true
  } else {
    const id = job.taskId
    const next = await snapshot(db, id, (job.previousVersion ?? 0) + 1, stamp)
    if (!pending(job) || !db.jobs.includes(entry)) return
    const versions = (db.reports[id] ??= [])
    versions.push(next)
    for (const f of db.findings) if (f.taskId === id) f.staleReportIds = []
    job.version = next.version
    job.status = 'succeeded'
  }
  publishJob(job)
  save()
}
function markdown(s: Snapshot) {
  const a = s.engagement
  const out = [
    '# ' + s.task.name,
    s.reportId + ' · v' + s.version + ' · ' + s.generatedAt,
    '任务 ' + s.taskId + ' · ' + s.task.progress + '%',
    '授权 ' +
      a.name +
      ' ' +
      a.engagementId +
      ' v' +
      a.version +
      ' · ' +
      a.validFrom +
      ' 至 ' +
      a.validTo,
    ...s.sections.map((x) => '## ' + x.title + '\n\n' + x.body),
  ]
  for (const [state, title] of [
    ['verified', '已验证'],
    ['candidate', '待验证'],
    ['rejected', '已驳回'],
  ]) {
    const list = s.findings.filter((f) => f.status === state)
    out.push('## ' + title + '（' + list.length + '）')
    for (const f of list)
      out.push(
        '### ' + f.findingId + ' ' + f.title + ' · ' + f.severity,
        f.summary,
        '建议　' + f.advice,
        '证据　' + f.evidenceIds.join('、'),
        ...f.history.map((v) => v.actor + ' · ' + v.reviewedAt + '　' + v.note),
      )
  }
  out.push(
    '## 审批记录',
    ...s.approvals.map(
      (a) => '- ' + a.approvalId + ' ' + a.title + ' · ' + a.status + ' ' + (a.result?.note ?? ''),
    ),
    '## 证据索引',
    ...s.evidence.map(
      (e) => '- ' + e.evidenceId + ' ' + e.title + ' · ' + e.source + ' · ' + e.file.sha256,
    ),
  )
  return out.join('\n\n')
}
export const reportHandlers = [
  http.get(base + '/reports', async ({ request }) => {
    const q = paramsOf(request)
    return json(
      page(
        db.tasks
          .map(head)
          .filter(
            (h) =>
              includesSearch(q, h.taskId, h.taskName, h.reportId ?? '') &&
              (!q.has('taskId') || q.get('taskId') === h.taskId) &&
              (!q.has('stale') || q.get('stale') === String(h.stale)),
          ),
      ),
    )
  }),
  http.post(base + '/tasks/:id/reports', ({ request, params }) =>
    writeOnce(request, null, (commit) => {
      const task = getTask(params.id)
      if (!task) return fail()
      const h = head(task)
      if (!h.canGenerate) return fail(409, h.reason ?? '暂不可生成', 'STATE_CHANGED')
      const job: Job = {
        jobId: crypto.randomUUID(),
        taskId: task.taskId,
        reportId: reportId(task.taskId),
        status: 'queued',
        previousVersion: h.latestVersion,
        version: null,
        retryable: false,
        reason: null,
        updatedAt: now(),
      }
      db.jobs.unshift({
        job,
        started: Date.now(),
        fail: request.headers.get('X-Demo-Result') === 'fail',
      })
      publishJob(job)
      return commit(job, 202)
    }),
  ),
  http.get(base + '/report-jobs/:id', async ({ params }) => {
    const item = db.jobs.find((e) => e.job.jobId === params.id)
    if (!item) return fail()
    return json(item.job)
  }),
  http.get(base + '/reports/:id/versions/:revision', async ({ params }) => {
    const s = await read(params.id, params.revision)
    return s ? json(s) : fail()
  }),
  http.get(base + '/reports/:id/versions/:revision/file', async ({ params, request }) => {
    const s = await read(params.id, params.revision)
    if (!s) return fail()
    const format = paramsOf(request).get('format')
    const name = s.reportId + '-v' + s.version
    if (format === 'md') return download(name + '.md', markdown(s), 'text/markdown; charset=utf-8')
    return format === 'json'
      ? download(name + '.json', JSON.stringify(s, null, 2))
      : fail(400, '不支持该格式', 'VALIDATION_FAILED')
  }),
]
