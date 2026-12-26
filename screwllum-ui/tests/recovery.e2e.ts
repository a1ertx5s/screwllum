import { expect, test, type Page } from '@playwright/test'
const id = 'TSK-2026-048'
const task = '/#/tasks/' + id
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const editor = (p: Page) => p.getByLabel('发送给 Pi')
const online = (p: Page) => expect(button(p, '实时连接')).toHaveText('实时在线')
function watch(page: Page) {
  const sources: string[] = [],
    writes: string[] = [],
    errors: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/events?')) sources.push(r.url())
    if (r.url().includes('/api/') && r.method() !== 'GET') writes.push(new URL(r.url()).pathname)
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return { sources, writes, errors }
}
async function hold(page: Page) {
  await online(page)
  await button(page, '实时连接').click()
  await button(page, '暂停接收').click()
  await expect(page.getByRole('dialog')).toContainText('接收已暂停')
}
async function resume(page: Page) {
  const panel = page.getByRole('dialog')
  await panel.getByRole('button', { name: '恢复接收' }).click()
  await expect(panel).toContainText('实时在线')
}

test('short outage recovers a chat, a second task, review, approval, inbox and a background report together', async ({
  page,
}) => {
  const { sources, writes, errors } = watch(page)
  await page.goto('/#/tasks/new?demo=walkthrough&sessionId=nebula')
  await page.getByPlaceholder('为本次任务命名').fill('并行归档')
  await page.getByPlaceholder('描述希望完成的工作').fill('检查独立资料')
  await button(page, '核对并创建任务').click()
  await button(page, '创建任务').click()
  await button(page, '开始演示').click()
  await expect(page.getByRole('progressbar', { name: '任务进度' })).toHaveAttribute(
    'aria-valuenow',
    '15',
  )
  const second = page.url()
  await page.goto(task)
  await expect(page.getByRole('heading', { name: '星云商城安全评估' })).toBeVisible()
  await editor(page).fill('接续本轮任务')
  await button(page, '发送消息').click()
  await expect(page.locator('.live-reply')).toContainText('星云')
  await editor(page).fill('仅属于商城任务的下一轮草稿')
  await hold(page)
  await page.evaluate(async () => {
    async function post(path: string, version: number, body?: unknown) {
      const response = await fetch('/api/' + path, {
        method: 'POST',
        headers: {
          'If-Match': JSON.stringify(String(version)),
          'Idempotency-Key': crypto.randomUUID(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      })
      if (!response.ok) throw Error(await response.text())
    }
    const { task } = await (await fetch('/api/tasks/TSK-2026-049')).json()
    await Promise.all([
      post('tasks/TSK-2026-049/pause', task.version),
      post('approvals/APR-012/decision', 1, { decision: 'approved', note: '已核对归档' }),
      post('findings/F-001/reviews', 1, {
        status: 'verified',
        note: '材料一致',
        evidenceIds: ['EV-034'],
      }),
    ])
    await post('tasks/TSK-2026-048/reports', 1)
  })
  await expect
    .poll(() =>
      page.evaluate(
        () => JSON.parse(sessionStorage.getItem('screwllum-ui.mock.v1')!).jobs[0].job.status,
      ),
    )
    .toBe('succeeded')
  await expect(page.getByText('1 项待审批')).toBeVisible()
  await resume(page)
  await expect(page.getByRole('dialog')).toContainText('已从断点接续')
  await page.keyboard.press('Escape')
  await expect(page.getByText('无待审批')).toBeVisible()
  await expect(page.locator('.message.assistant').last()).toContainText('重新生成', { timeout: 7500 })
  await expect(editor(page)).toHaveValue('仅属于商城任务的下一轮草稿')
  await expect(page.locator('.message.user').filter({ hasText: '接续本轮任务' })).toHaveCount(1)
  await page.goto(second)
  await expect(button(page, '继续任务')).toBeVisible()
  await expect(editor(page)).toHaveValue('')
  await expect(page.locator('.messages')).not.toContainText('接续本轮任务')
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('2')
  await expect(page.locator('.update-preview')).toContainText('已生成')
  await button(page, '通知').click()
  await expect(page.getByRole('dialog')).toContainText('3 条未读')
  await expect(page.getByRole('dialog')).not.toContainText('F-001')
  await page.keyboard.press('Escape')
  await page.locator('.update-preview a').click()
  await expect(page.locator('.report-paper')).toContainText('报告快照 · v2')
  await expect(page.locator('.report-paper')).toContainText('材料一致')
  expect(sources).toHaveLength(2)
  expect(
    writes.filter(
      (x) =>
        x.endsWith('/messages') ||
        x.endsWith('/decision') ||
        x.endsWith('/reviews') ||
        x.endsWith('/reports'),
    ),
  ).toHaveLength(4)
  expect(errors).toEqual([])
})

test('a 31 minute simulated gap beyond retention replaces stale views and preserves a local draft', async ({
  page,
}) => {
  const { sources, writes, errors } = watch(page)
  await page.goto('/#/reviews/APR-012')
  await expect(button(page, '批准')).toBeVisible()
  await page.goto(task)
  await editor(page).fill('保留这份离线草稿')
  await hold(page)
  await page.clock.setFixedTime(new Date(Date.now() + 31 * 60_000))
  // Generate real task transitions in the browser mock, exceeding its 256-frame window.
  const count = await page.evaluate(async () => {
    const path = '/api/tasks/TSK-2026-048'
    let { task } = await (await fetch(path)).json()
    for (let i = 0; i < 33; i++) {
      const res = await fetch(path + (i % 2 ? '/resume' : '/pause'), {
        method: 'POST',
        headers: {
          'If-Match': JSON.stringify(String(task.version)),
          'Idempotency-Key': crypto.randomUUID(),
        },
      })
      if (!res.ok) throw Error(await res.text())
      task = await res.json()
    }
    return JSON.parse(sessionStorage.getItem('screwllum-ui.mock.v1')!).events.length
  })
  expect(count).toBe(256)
  await resume(page)
  await expect(page.getByRole('dialog')).toContainText('已重新读取快照')
  await page.keyboard.press('Escape')
  await expect(button(page, '继续任务')).toBeVisible()
  await expect(editor(page)).toHaveValue('保留这份离线草稿')
  await expect(page.getByText('无待审批')).toBeVisible()
  await page.goto('/#/reviews/APR-012')
  await expect(page.locator('.resolution')).toContainText('已过期')
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('3')
  await expect(page.locator('.update-preview a')).toHaveCount(0)
  expect(sources).toHaveLength(3)
  expect(sources[2]).not.toBe(sources[1])
  expect(writes).toHaveLength(33)
  expect(errors).toEqual([])
})

test('browser offline does not queue a decision and repeated reconnects keep one subscription', async ({
  page,
  context,
}) => {
  const { sources, writes, errors } = watch(page)
  await page.goto('/#/reviews/APR-012')
  await online(page)
  await page.getByLabel('处理意见').fill('待联网重新确认')
  await button(page, '批准').click()
  await context.setOffline(true)
  await expect(page.locator('.stream-status')).toHaveText('网络离线')
  await button(page, '确认批准').click()
  await expect(page.getByText(/操作未提交/)).toBeVisible()
  await context.setOffline(false)
  await online(page)
  await expect(page.getByLabel('处理意见')).toHaveValue('待联网重新确认')
  expect(writes).toHaveLength(0)
  await button(page, '实时连接').click()
  const dialog = page.getByRole('dialog')
  for (let i = 0; i < 3; i++) {
    await button(page, '模拟断线').click()
    await expect(dialog).toContainText('正在重连')
    await dialog.getByRole('button', { name: '立即重连' }).click()
    await expect(dialog).toContainText('实时在线')
  }
  await page.keyboard.press('Escape')
  await button(page, '批准').click()
  await button(page, '确认批准').click()
  await expect(page.locator('.resolution')).toContainText('待联网重新确认')
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('3')
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(1)
  expect(sources).toHaveLength(5)
  expect(writes).toEqual(['/api/approvals/APR-012/decision'])
  expect(errors).toEqual([])
})

test('a malformed replay falls back to a snapshot without abandoning other modules', async ({
  page,
}) => {
  const { sources, writes, errors } = watch(page)
  await page.addInitScript(() => {
    const Native = window.EventSource
    let attempts = 0
    // Inject the same unreadable frame on the original and first replay connection.
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        if (++attempts <= 2)
          this.addEventListener('open', () => {
            this.dispatchEvent(new MessageEvent('assistant.delta', { lastEventId: 'broken', data: '{' }))
          })
      }
    }
  })
  await page.goto('/#/dash')
  await expect.poll(() => sources.length, { timeout: 8500 }).toBe(3)
  expect(sources[0]).toBe(sources[1])
  await online(page)
  await button(page, '实时连接').click()
  await expect(page.getByRole('dialog')).toContainText('已重新读取快照')
  await page.keyboard.press('Escape')
  await button(page, '模拟采集').click()
  await button(page, '模拟入库').click()
  await expect(page.locator('.update-preview')).toContainText('待复核')
  await expect(page.locator('.todos .badge')).toHaveText('5')
  expect(sources).toHaveLength(3)
  expect(writes).toHaveLength(0)
  expect(errors).toEqual([])
})

test('manual reconnection waits for a pending merge and resumes after its acknowledged event', async ({
  page,
}) => {
  const { sources, errors } = watch(page)
  await page.goto('/#/dash')
  await online(page)
  await expect(page.locator('.todos .badge')).toHaveText('4')
  await page.evaluate(() => {
    const original = window.fetch
    let hold = true
    window.fetch = async (input, init) => {
      const response = await original(input, init)
      if (hold && response.url.endsWith('/api/dashboard/todos')) {
        hold = false
        document.documentElement.dataset.waiting = 'true'
        await new Promise<void>((resolve) =>
          window.addEventListener('release-todos', () => resolve(), { once: true }),
        )
      }
      return response
    }
  })
  await button(page, '模拟采集').click()
  await button(page, '模拟入库').click()
  await expect(page.locator('html')).toHaveAttribute('data-waiting', 'true')
  await hold(page)
  await button(page, '恢复接收').click()
  await expect(page.getByRole('dialog')).toContainText('正在连接')
  expect(sources).toHaveLength(1)
  const boundary = await page.evaluate(() => {
    window.dispatchEvent(new Event('release-todos'))
    return JSON.parse(sessionStorage.getItem('screwllum-ui.mock.v1')!).events.find(
      (e: { type: string }) => e.type === 'finding.updated',
    ).eventId
  })
  await expect(page.getByRole('dialog')).toContainText('已从断点接续')
  await page.keyboard.press('Escape')
  await expect(page.locator('.todos .badge')).toHaveText('5')
  await button(page, '通知').click()
  await expect(page.locator('.notification-summary')).toContainText('5 条未读')
  await page.keyboard.press('Escape')
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(2)
  expect(sources).toHaveLength(2)
  expect(new URL(sources[1]).searchParams.get('after')).toBe(boundary)
  expect(errors).toEqual([])
})
