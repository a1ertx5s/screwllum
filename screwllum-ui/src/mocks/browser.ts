import { advanceReports } from './reports'
import { expireApprovals } from './approvals'
import { advanceReplies } from './turns'
import { closeStreams } from './events'
import { advanceWalkthrough } from './tasks'
import { db, now } from './store'
import { setupWorker } from 'msw/browser'
import { handlers } from './handlers'

export async function startMocks() {
  const worker = setupWorker(...handlers)
  await worker.start({
    quiet: true,
    onUnhandledRequest(request, print) {
      if (new URL(request.url).pathname.startsWith('/api/')) print.error()
    },
  })

  expireApprovals()
  await advanceReports()
  advanceReplies()
  const jobs = window.setInterval(() => {
    if (db.jobs.some((e) => e.job.status === 'queued' || e.job.status === 'running'))
      void advanceReports()
  }, 200)
  const replies = window.setInterval(advanceReplies, 100)

  // A single browser clock follows the demo task even when another page is open.
  const timer = window.setInterval(() => {
    expireApprovals()
    const current = Date.parse(now())
    for (const t of db.tasks) {
      if (
        t.status === 'active' &&
        t.phase.startsWith('本地演示 · ') &&
        !t.pendingApprovals &&
        current - Date.parse(t.updatedAt) >= 8000
      ) {
        void advanceWalkthrough(t.taskId, t.version)
      }
    }
  }, 1000)
  import.meta.hot?.dispose(() => {
    window.clearInterval(replies)
    window.clearInterval(timer)
    window.clearInterval(jobs)
    closeStreams()
  })
}
