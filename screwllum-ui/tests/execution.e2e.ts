import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const progress = (page: Page) => page.getByRole('progressbar', { name: '任务进度' })
const online = (page: Page) => expect(button(page, '实时连接')).toHaveText('实时在线')
const log = (page: Page, name: string) => page.getByRole('log', { name: name + ' 执行消息' })
async function create(page: Page, name: string) {
  await page.goto('/#/tasks/new?demo=walkthrough&sessionId=nebula')
  await page.getByPlaceholder('为本次任务命名').fill(name)
  await page.getByPlaceholder('描述希望完成的工作').fill('核对' + name + '的资料')
  await button(page, '核对并创建任务').click()
  await button(page, '创建任务').click()
  await expect(progress(page)).toHaveAttribute('aria-valuenow', '0')
  await online(page)
}
async function start(page: Page) {
  await button(page, '开始演示').click()
  await expect(progress(page)).toHaveAttribute('aria-valuenow', '15')
}
async function next(page: Page, value: string) {
  await button(page, '下一步').click()
  await expect(progress(page)).toHaveAttribute('aria-valuenow', value)
}

test('shared SSE advances simultaneous tasks in one session without reloading snapshots', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'GET' && /\/api\/tasks\/[^/]+\/(execution|activity|facts|intents)/.test(r.url()))
      requests.push(r.url())
  })
  await create(page, '甲组')
  await start(page)
  await create(page, '乙组')
  await start(page)
  const before = requests.length
  await next(page, '45')
  await expect(page.locator('.worker.running')).toHaveCount(3)
  await expect(page.locator('.budget')).toContainText('3 / 60')
  await page.getByLabel('活动来源').selectOption('Worker 02')
  await expect(page.locator('.feed')).toHaveCount(1)
  await button(page, '查看 Worker 02 执行过程').click()
  await expect(log(page, 'Worker 02')).toContainText('INT-002')
  await button(page, 'Planner').click()
  await expect(log(page, 'Planner')).toContainText('乙组的资料')
  await expect(log(page, 'Planner')).not.toContainText('甲组的资料')
  await page.keyboard.press('Escape')
  await next(page, '72')
  await expect(page.locator('.worker.completed')).toHaveCount(2)
  await expect(page.locator('.worker.waiting')).toHaveCount(1)
  await expect(page.locator('.feed')).toHaveCount(2)
  await expect(page.locator('.feed').first()).toContainText('返回记录')
  expect(requests).toHaveLength(before)
  await page.locator('.strip').getByText('甲组', { exact: true }).click()
  await expect(page.locator('.execution-progress')).not.toContainText('等待审批')
  await expect(page.locator('.message')).not.toHaveCount(0)
  await expect(page.locator('.messages')).not.toContainText('资料整理已就绪')
  await button(page, '节点对话').click()
  await expect(log(page, 'Planner')).toContainText('甲组的资料')
  await expect(log(page, 'Planner')).not.toContainText('乙组的资料')
  await page.keyboard.press('Escape')
  await page.locator('.crumbs a').click()
  await expect(page.getByRole('progressbar', { name: '甲组 执行进度' })).toHaveAttribute(
    'aria-valuenow',
    '45',
    { timeout: 11000 },
  )
  await expect(page.getByRole('progressbar', { name: '乙组 执行进度' })).toHaveAttribute(
    'aria-valuenow',
    '72',
  )
})

test('open worker thread and fact references react to an external approval without closing', async ({
  page,
}) => {
  await create(page, '审批更新')
  await start(page)
  await next(page, '45')
  await next(page, '72')
  await page.locator('.worker.waiting').click()
  const worker = log(page, 'Worker 03')
  await expect(worker).toContainText('待审批')
  const id = (await worker.getByRole('link').getAttribute('href'))!.split('/').at(-1)!
  const response = await page.evaluate(
    async (approvalId) =>
      (
        await fetch('/api/approvals/' + approvalId + '/decision', {
          method: 'POST',
          headers: {
            'If-Match': '"1"',
            'Content-Type': 'application/json',
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ decision: 'approved' }),
        })
      ).status,
    id,
  )
  expect(response).toBe(200)
  await expect(worker.getByRole('link')).toContainText('已批准')
  await expect(worker.getByText(/写入申请已批准/)).toHaveCount(1)
  await expect(page.locator('.process-view header')).toContainText('已完成')
  await worker.getByRole('button', { name: /INT-003/ }).click()
  await expect(page.locator('.record-detail')).toContainText('已确认写入步骤')
  await page.locator('.record-detail').getByText('FACT-003').click()
  await expect(page.locator('.record-detail')).toContainText('已确认写入步骤')
  await page.keyboard.press('Escape')
  await expect(page.locator('.data-cards button').first()).toContainText('3 / 3')
  await expect(page.locator('.budget')).toContainText('无待审批')
})

test('reconnect replays task transitions and system messages exactly once into an open thread', async ({
  page,
}) => {
  const urls: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/events?')) urls.push(r.url())
  })
  await create(page, '断线补发')
  await start(page)
  await next(page, '45')
  await page.locator('.worker').first().click()
  await expect(log(page, 'Worker 01')).toContainText('请负责')
  await page.keyboard.press('Escape')
  await button(page, '实时连接').click()
  await button(page, '模拟断线').click()
  await expect(page.getByRole('dialog')).toContainText('正在重连')
  await page.evaluate(async () => {
    const url = '/api/tasks/' + location.hash.split('/').at(-1)
    let { task } = await (await fetch(url)).json()
    for (const command of ['pause', 'resume', 'pause']) {
      const res = await fetch(url + '/' + command, {
        method: 'POST',
        headers: { 'If-Match': '"' + task.version + '"', 'Idempotency-Key': crypto.randomUUID() },
      })
      if (!res.ok) throw new Error(await res.text())
      task = await res.json()
    }
  })
  await page.keyboard.press('Escape')
  await page.locator('.worker').first().click()
  const worker = log(page, 'Worker 01')
  await expect(worker.locator('.process-system')).toHaveText([/已暂停任务/, /已继续任务/, /已暂停任务/])
  await expect(page.locator('.process-view header')).toContainText('已暂停')
  expect(urls).toHaveLength(2)
  expect(urls[0]).not.toEqual(urls[1])
  await page.keyboard.press('Escape')
  await expect(button(page, '继续任务')).toBeVisible()
  await expect(page.locator('.worker.paused')).toHaveCount(3)
  await expect(page.locator('.feed').first()).toContainText('已暂停任务')
  await button(page, '实时连接').click()
  await button(page, '模拟游标失效').click()
  await expect.poll(() => urls.length).toBe(3)
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('实时在线')
  await page.keyboard.press('Escape')
  await page.locator('.worker').first().click()
  await expect(worker.locator('.process-system')).toHaveCount(3)
})

test('mobile planner retains its reading position as new results arrive', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 630 })
  await create(page, '阅读位置')
  await start(page)
  await next(page, '45')
  await button(page, '节点对话').click()
  const planner = log(page, 'Planner')
  await button(page, '回到开头').click()
  await expect(button(page, '最新记录')).toBeVisible()
  await expect(planner).toContainText('已提交写入申请', { timeout: 12000 })
  await expect.poll(() => planner.evaluate((el) => el.scrollTop)).toBe(0)
  const jump = page.getByRole('button', { name: /条新记录/ })
  await expect(jump).toBeVisible()
  await jump.click()
  await expect(planner.getByRole('link').last()).toBeInViewport()
  await expect(button(page, '回到开头')).toBeVisible()
  expect(
    await page.getByRole('dialog').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
})
