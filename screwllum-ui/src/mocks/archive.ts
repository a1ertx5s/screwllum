import { http } from 'msw'
import type { S } from '../api/client'
import { publish } from './events'
import { notify, recordActivity, scope } from './business'
import { sampleTime, counts, findings, mainId, type Workspace } from './fixtures'
import {
  base,
  db,
  now,
  json,
  fail,
  conflict,
  matches,
  paramsOf,
  page,
  writeOnce,
  inRange,
  includesSearch,
  getTask,
  save,
} from './store'

type Evidence = S['Evidence']
type Finding = S['Finding']
const summaries = [
  '已移除联系人原值，保留审计记录字段名称与采集批次。',
  '归档声明为第 3 版，页面页脚仍标注第 2 版。',
  '配置摘要包含会话有效期与项目基线的对照记录。',
  '资料索引缺少更新日期，负责人信息已脱敏。',
  '归档目录采用两种命名格式，已隐藏项目路径。',
  '字段字典包含两项空白用途说明。',
  '版本登记缺少本次修改的内容摘要。',
  '归档资料的引用指向上一修订版本。',
]
const templates = [
  ['会话配置快照', 'snapshot', '记录配置基线的归档状态及采集日期。'],
  ['版本变更摘录', 'document', '按修订版本整理归档说明和登记日期。'],
  ['脱敏审计日志', 'log', '展示事件类型与处理结果，个人信息已替换。'],
  ['归档资料清单', 'structured', '记录本批材料类型及版本信息。'],
  ['文档元数据', 'document', '归档文档的标题和最后一次校对时间。'],
] as const
const linkedTitles = [
  '脱敏审计日志',
  '隐私声明版本摘录',
  '会话配置快照',
  '文档更新时间清单',
  '归档目录快照',
  '接口字段字典',
  '版本变更摘录',
  '文档引用清单',
]
const linkedTypes: Evidence['type'][] = [
  'log',
  'document',
  'snapshot',
  'structured',
  'snapshot',
  'structured',
  'document',
  'document',
]
async function metadata(text: string, type: Evidence['type'], name: string) {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  return {
    name,
    mediaType: type === 'structured' ? 'application/json' : 'text/plain',
    bytes: bytes.length,
    sha256,
  }
}
// Stable local bytes, independent of bookmarks or later changes to the review.
async function seed(taskId: string, index: number, number: number, group: number) {
  const evidenceId = ['EV-', 'API-', 'DOC-'][group] + String(number).padStart(3, '0')
  const linked = findings.findIndex((f) => f.evidenceIds.includes(evidenceId))
  const [name, kind, description] = templates[index % templates.length]
  const title = linkedTitles[linked] ?? name,
    type = linkedTypes[linked] ?? kind,
    summary = summaries[linked] ?? description
  const nodeId = 'w' + ((index % 3) + 1),
    source = 'Worker 0' + ((index % 3) + 1)
  const collectedAt = sampleTime(group, index)
  const text =
    type === 'structured'
      ? JSON.stringify({ evidenceId, taskId, title, source, collectedAt, summary }, null, 2)
      : [
          title,
          '归档编号　' + evidenceId,
          '所属任务　' + taskId,
          '采集节点　' + source,
          '采集时间　' + collectedAt,
          '',
          summary,
          ...(evidenceId === 'EV-034'
            ? ['事件　文档归档完成', '联系人　[已脱敏]', '记录编号　AX-034']
            : []),
        ].join('\n')
  const file = await metadata(
    text,
    type,
    evidenceId + '-' + title + (type === 'structured' ? '.json' : type === 'log' ? '.log' : '.txt'),
  )
  const state: Evidence['state'] =
    evidenceId === 'EV-033'
      ? 'unsupported'
      : evidenceId === 'EV-032'
        ? 'expired'
        : evidenceId === 'EV-031'
          ? 'missing'
          : 'ready'
  return {
    text,
    item: {
      taskId,
      evidenceId,
      title,
      type,
      nodeId,
      source,
      summary,
      version: 1,
      starred: false,
      collectedAt,
      file,
      state,
      downloadable: state === 'ready',
      findingIds: [],
    } satisfies Evidence,
  }
}
let archives: Promise<Awaited<ReturnType<typeof seed>>[]> | undefined
export async function records(data: Workspace = db) {
  archives ??= Promise.all(
    Object.entries(counts).flatMap(([id, n], g) =>
      Array.from({ length: n }, (_, i) => seed(id, i, n - i, g)),
    ),
  )
  return [...data.collected, ...(await archives)]
}
function meta(e: Evidence): Evidence {
  return {
    ...e,
    ...db.stars[e.evidenceId],
    findingIds: db.findings.filter((f) => f.evidenceIds.includes(e.evidenceId)).map((f) => f.findingId),
  }
}
function is(q: URLSearchParams, key: string, value: string | boolean) {
  return !q.has(key) || q.get(key) === String(value)
}
async function evidenceList(request: Request) {
  const q = paramsOf(request)
  return (await records())
    .map((r) => meta(r.item))
    .filter(
      (e) =>
        is(q, 'taskId', e.taskId) &&
        is(q, 'type', e.type) &&
        is(q, 'nodeId', e.nodeId) &&
        is(q, 'starred', e.starred) &&
        is(q, 'linked', !!e.findingIds.length) &&
        (!q.get('findingId') || e.findingIds.includes(q.get('findingId')!)) &&
        inRange(q, e.collectedAt) &&
        includesSearch(
          q,
          e.evidenceId,
          e.title,
          e.source,
          e.summary,
          e.file.name,
          getTask(e.taskId)?.name,
          ...e.findingIds,
        ),
    )
}
function findingList(request: Request) {
  const q = paramsOf(request)
  return db.findings.filter(
    (f) =>
      is(q, 'taskId', f.taskId) &&
      is(q, 'severity', f.severity) &&
      is(q, 'status', f.status) &&
      (!q.get('evidenceId') || f.evidenceIds.includes(q.get('evidenceId')!)) &&
      inRange(q, f.createdAt) &&
      includesSearch(q, f.findingId, f.title, f.summary, getTask(f.taskId)?.name, ...f.evidenceIds),
  )
}
export function severityCounts(items: Finding[]) {
  const result: S['SeverityCounts'] = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const f of items) result[f.severity]++
  return result
}
export function download(name: string, body: string, type = 'application/json') {
  return new Response(body, {
    headers: {
      'Content-Type': type,
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
    },
  })
}
function previewState(item: Evidence, req: Request) {
  const mode = req.headers.get('X-Demo-Result')
  if (mode === 'hidden')
    return fail(403, '此证据的正文不可见，仍可核对来源与关联记录。', 'CONTENT_UNAVAILABLE')
  const state = mode === 'unsupported' || mode === 'expired' || mode === 'missing' ? mode : item.state
  if (state === 'expired' || state === 'missing')
    return fail(410, state === 'missing' ? '原始归档已移除。' : '证据来源已失效。', 'SOURCE_GONE')
  if (state === 'unsupported')
    return json({
      state,
      text: null,
      truncated: false,
      reason: '当前格式无法预览。',
    } satisfies S['Preview'])
}
const findEvidence = async (id: unknown) => (await records()).find((r) => r.item.evidenceId === id)
const findFinding = (id: unknown) => db.findings.find((f) => f.findingId === id)
function markStale(f: Finding) {
  if (counts[f.taskId] || db.reports[f.taskId]?.length) f.staleReportIds = ['rpt-' + f.taskId]
}

// One local batch is committed only if the task is still running after encoding.
export async function collectSample(taskId: string) {
  const task = getTask(taskId)
  if (!task || task.status !== 'active') return false
  const version = task.version
  const summary = '资料清单登记为第 3 版，归档封面仍标注第 2 版。'
  const collectedAt = now()
  const text = [task.name, '归档版本对照', collectedAt, summary].join('\n')
  const file = await metadata(text, 'document', '归档版本对照.txt')
  if (getTask(taskId) !== task || task.version !== version) return false
  const evidenceId = 'EV-' + String(counts[mainId] + db.collected.length + 1).padStart(3, '0')
  const findingId = 'F-' + String(db.findings.length + 1).padStart(3, '0')
  const item: Evidence = {
    taskId,
    evidenceId,
    nodeId: 'w1',
    source: 'Worker 01',
    title: '归档版本对照',
    type: 'document',
    collectedAt,
    summary,
    file: { ...file, name: evidenceId + '-' + file.name },
    state: 'ready',
    downloadable: true,
    findingIds: [findingId],
    starred: false,
    version: 1,
  }
  const finding: Finding = {
    taskId,
    findingId,
    title: '归档封面与清单版本不一致',
    summary,
    advice: '核对资料登记日期和签发版本，确认后同步封面编号。',
    severity: 'medium',
    status: 'candidate',
    evidenceIds: [evidenceId],
    history: [],
    createdAt: collectedAt,
    version: 1,
    staleReportIds: [],
  }
  markStale(finding)
  db.collected.unshift({ item, text })
  db.findings.unshift(finding)
  publish({ ...scope(task), type: 'evidence.created', nodeId: item.nodeId, payload: item })
  publish({ ...scope(task), type: 'finding.updated', payload: finding })
  recordActivity(task, item.source, 'evidence', '归档版本对照已入库，等待复核', [
    { type: 'evidence', id: evidenceId, label: item.title },
    { type: 'finding', id: findingId, label: finding.title },
  ])
  notify(findingId)
  save()
  return true
}

function decide(f: Finding, input: S['Verdict'], actor: string) {
  f.status = input.status
  f.version++
  f.evidenceIds = Array.from(new Set([...f.evidenceIds, ...input.evidenceIds]))
  f.history.unshift({ ...input, note: input.note.trim(), version: f.version, actor, reviewedAt: now() })
  const task = getTask(f.taskId)!
  markStale(f)
  publish({ ...scope(task), type: 'finding.updated', payload: f })
  recordActivity(
    task,
    actor,
    'finding',
    (f.status === 'verified' ? '验证通过' : '已驳回') + ' · ' + f.title,
    [{ type: 'finding', id: f.findingId, label: f.title }],
  )
}
export const archiveHandlers = [
  http.get(base + '/evidence', async ({ request }) => json(page(await evidenceList(request)))),
  http.get(base + '/evidence/export', async ({ request }) =>
    download('evidence.json', JSON.stringify(await evidenceList(request), null, 2)),
  ),
  http.get(base + '/evidence/:id', async ({ params }) => {
    const r = await findEvidence(params.id)
    return r ? json(meta(r.item)) : fail()
  }),
  http.get(base + '/evidence/:id/preview', async ({ params, request }) => {
    const r = await findEvidence(params.id)
    if (!r) return fail()
    return (
      previewState(r.item, request) ??
      json({ state: 'ready', text: r.text, truncated: false, reason: null } satisfies S['Preview'])
    )
  }),
  http.get(base + '/evidence/:id/file', async ({ params, request }) => {
    const r = await findEvidence(params.id)
    if (!r) return fail()
    if (!r.item.downloadable || previewState(r.item, request))
      return fail(410, '当前副本不可下载。', 'SOURCE_GONE')
    return download(r.item.file.name, r.text, r.item.file.mediaType)
  }),
  http.put(base + '/evidence/:id/bookmark', async ({ request, params }) => {
    const body = (await request.json()) as S['Bookmark']
    const r = await findEvidence(params.id)
    if (!r) return fail()
    return writeOnce(request, body, (commit) => {
      const item = meta(r.item)
      if (!matches(item.version, request)) return conflict(item.version)
      if (typeof body.starred !== 'boolean') return fail(422, '请指定收藏状态。', 'VALIDATION_FAILED')
      db.stars[item.evidenceId] = { starred: body.starred, version: item.version + 1 }
      return commit(meta(r.item))
    })
  }),
  http.get(base + '/findings', ({ request }) => {
    const items = findingList(request)
    return json({ ...page(items), counts: severityCounts(items) })
  }),
  http.get(base + '/findings/export', ({ request }) =>
    download('findings.json', JSON.stringify(findingList(request), null, 2)),
  ),
  http.get(base + '/findings/:id', ({ params }) => {
    const f = findFinding(params.id)
    return f ? json(f) : fail()
  }),
  http.post(base + '/findings/:id/reviews', async ({ request, params }) => {
    const input = (await request.json()) as S['Verdict']
    const files = await records()
    return writeOnce(request, input, (commit) => {
      const f = findFinding(params.id)
      if (!f) return fail()
      if (f.status !== 'candidate') return fail(409, '发现已复核，已显示生效记录。', 'STATE_CHANGED')
      if (!matches(f.version, request)) return conflict(f.version)
      if (
        !['verified', 'rejected'].includes(input.status) ||
        !input.note?.trim() ||
        input.note.length > 500
      )
        return fail(422, '请填写 1 到 500 字的复核说明。', 'VALIDATION_FAILED')
      const ids = input.evidenceIds
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        new Set(ids).size !== ids.length ||
        ids.some(
          (id) =>
            !files.some(
              ({ item: e }) => e.evidenceId === id && e.taskId === f.taskId && e.state === 'ready',
            ),
        )
      )
        return fail(422, '请选择同一任务下可用的归档证据。', 'REFERENCE_INVALID')
      if (request.headers.get('X-Demo-Result') === 'concurrent') {
        decide(
          f,
          {
            status: input.status === 'verified' ? 'rejected' : 'verified',
            note: '另一位复核人已核对归档记录。',
            evidenceIds: f.evidenceIds,
          },
          '其他复核人',
        )
        save()
        return fail(409, '另一位复核人已先提交，当前显示已生效的结论。', 'STATE_CHANGED')
      }
      decide(f, input, '操作员')
      return commit(f)
    })
  }),
]
