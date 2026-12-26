import { http } from 'msw'
import type { S } from '../api/client'
import { base, db, json, paramsOf } from './store'
import { counts } from './fixtures'
import { grants } from './engagements'
import { records as evidence } from './archive'
import { records } from './execution'
import { sections } from '../pages/navigation'

type Hit = S['SearchHit']
export const workspaceSearch = http.get(base + '/search', async ({ request }) => {
  const q = paramsOf(request)
  const term = q.get('query')?.trim().toLowerCase()
  const results: Hit[] = []
  function add(hit: Hit, extra = '') {
    if (q.has('type') && q.get('type') !== hit.type) return
    if (term && [hit.id, hit.title, hit.snippet, extra].some((s) => s.toLowerCase().includes(term)))
      results.push(hit)
  }
  for (const s of db.sessions)
    add({
      type: 'session',
      id: s.sessionId,
      title: s.title,
      snippet: s.state === 'archived' ? '已归档' : s.taskIds.length + ' 个任务',
    })
  for (const t of db.tasks)
    add({ type: 'task', id: t.taskId, title: t.name, snippet: t.engagementName }, t.kind)
  for (const [id, title] of sections)
    add(
      { type: 'settings', id, title, snippet: '系统设置' },
      id === 'models' ? 'Pi Engine Planner Worker 分配' : '',
    )
  for (const d of db.documents)
    if (!d.archived)
      add(
        {
          type: 'document',
          id: d.documentId,
          title: d.current.title,
          snippet: d.current.tags.join(' · '),
        },
        d.current.body,
      )
  for (const g of grants())
    add({ type: 'engagement', id: g.engagementId, title: g.name, snippet: g.scope }, g.target)
  for (const a of db.approvals)
    add(
      { type: 'approval', id: a.approvalId, title: a.title, snippet: a.taskId + ' · ' + a.initiator },
      a.scope,
    )
  for (const f of db.findings)
    add({ type: 'finding', id: f.findingId, title: f.title, snippet: f.taskId }, f.summary)
  for (const { item: e } of await evidence())
    add(
      { type: 'evidence', id: e.evidenceId, title: e.title, snippet: e.taskId + ' · ' + e.source },
      e.summary,
    )
  for (const t of db.tasks) {
    const { execution, facts } = records(t, db)
    const taskId = t.taskId
    for (const n of execution.nodes)
      add({ type: 'node', id: n.nodeId, title: n.label, taskId, snippet: t.name + ' · ' + n.assignment })
    for (const f of facts)
      add({ type: 'fact', id: f.factId, title: f.title, taskId, snippet: t.name }, f.summary)
    if (counts[taskId] || db.reports[taskId]?.length)
      add({
        type: 'report',
        id: 'rpt-' + taskId,
        taskId,
        title: t.name + ' · 评估报告',
        snippet: '报告中心',
      })
  }
  // Exact titles and IDs take precedence over incidental matches in excerpts.
  function rank(hit: Hit) {
    const fields = [hit.id.toLowerCase(), hit.title.toLowerCase()]
    if (term && fields.includes(term)) return 0
    return term && fields.some((f) => f.includes(term)) ? 1 : 2
  }
  results.sort((a, b) => rank(a) - rank(b))
  const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 20)),
    offset = Math.max(0, Number(q.get('cursor')) || 0)
  return json({
    items: results.slice(offset, offset + limit),
    total: results.length,
    nextCursor: results.length > offset + limit ? String(offset + limit) : null,
  } satisfies S['SearchHitPage'])
})
