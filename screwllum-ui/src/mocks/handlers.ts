import { workspaceSearch } from './search'
import { reportHandlers } from './reports'
import { knowledgeHandlers } from './knowledge'
import { settingsHandlers } from './settings'
import { http } from 'msw'
import type { S } from '../api/client'
import { counts, todos } from './fixtures'
import { db, base, openSessions, taskCounts, paramsOf, json, page, now, localIso } from './store'
import { grants, engagementHandlers } from './engagements'
import { records as taskRecords } from './execution'
import { archiveHandlers, severityCounts, records as evidenceRecords } from './archive'
import { streamHandler } from './events'
import { sessionHandlers } from './sessions'
import { approvalHandlers, expireApprovals } from './approvals'
import { taskHandlers } from './tasks'
export { resetMocks } from './store'
export const handlers = [
  http.all(base + '/*', () => {
    expireApprovals()
  }),
  streamHandler,
  workspaceSearch,
  ...engagementHandlers,
  ...archiveHandlers,
  ...sessionHandlers,
  ...reportHandlers,
  ...knowledgeHandlers,
  ...settingsHandlers,
  ...taskHandlers,
  ...approvalHandlers,
  http.get(base + '/dashboard', () =>
    json({
      tasks: taskCounts(),
      recentTasks: db.tasks.slice(0, 3),
      recentSessions: openSessions().slice(0, 3),
      pendingApprovals: db.approvals.filter((a) => a.status === 'pending').length,
      todos: todos(db, grants()).length,
      evidence: Object.values(counts).reduce((sum, n) => sum + n, db.collected.length),
      documents: db.documents.filter((d) => !d.archived).length,
      findings: severityCounts(db.findings),
      asOf: now(),
    } satisfies S['Dashboard']),
  ),
  http.get(base + '/dashboard/todos', () => json(page(todos(db, grants())))),
  http.get(base + '/dashboard/trend', async ({ request }) => {
    const days = paramsOf(request).get('days') === '14' ? 14 : 7
    const end = Date.parse(now())
    const evidence = await evidenceRecords()
    const facts = db.tasks.flatMap((task) => taskRecords(task, db).facts)
    const points = Array.from({ length: days }, (_, i) => {
      const date = localIso(end - (days - 1 - i) * 86400000).slice(0, 10)
      return {
        date,
        evidence: evidence.filter((r) => r.item.collectedAt.startsWith(date)).length,
        facts: facts.filter((f) => f.updatedAt.startsWith(date)).length,
      }
    })
    return json({
      points,
      evidence: points.reduce((n, p) => n + p.evidence, 0),
      facts: points.reduce((n, p) => n + p.facts, 0),
    } satisfies S['Trend'])
  }),
]
