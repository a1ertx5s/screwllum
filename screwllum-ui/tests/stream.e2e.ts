import { test, expect, type Page } from '@playwright/test'

const room = '/#/sessions/nebula'
const task = '/#/tasks/TSK-2026-048'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const editor = (page: Page) => page.getByLabel('发送给 Pi')
const latest = (page: Page) => page.locator('.message.assistant').last()
const online = (page: Page) => expect(button(page, '实时连接')).toHaveText('实时在线')
async function send(page: Page, text: string) {
  await editor(page).fill(text)
  await button(page, '发送消息').click()
  await expect(button(page, '停止回复')).toBeVisible()
  await expect(latest(page).locator('.live-reply')).toBeVisible()
}

test('SSE streams real deltas, preserves partial text, retries and regenerates without another question', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(room)
  await online(page)
  await send(page, '核对当前会话')
  const reply = latest(page)
  await expect(reply.locator('p')).toContainText('当前')
  const partial = await reply.locator('p').innerText()
  await expect
    .poll(async () => (await reply.locator('p').innerText()).length)
    .toBeGreaterThan(partial.length)
  await button(page, '停止回复').click()
  await expect(reply).toContainText('已停止回复')
  const preserved = await reply.locator('p').innerText()
  await reply.getByRole('button', { name: '重试' }).click()
  await expect(reply.locator('.live-reply')).toContainText('当前')
  await button(page, '模拟中断').click()
  await expect(reply).toContainText('回复中断')
  await expect(reply).toContainText('第 2 次回复')
  await reply.getByRole('button', { name: '重试' }).click()
  await expect(reply).toContainText('第 3 次回复', { timeout: 7500 })
  await expect(reply).toContainText('切换收件任务可以单独查看进度。')
  await reply.getByRole('button', { name: '重新生成' }).click()
  await expect(button(page, '停止回复')).toBeVisible()
  await button(page, '停止回复').click()
  await page.reload()
  await expect(reply).toContainText('第 4 次回复')
  await expect(page.locator('.message.user').filter({ hasText: '核对当前会话' })).toHaveCount(1)
  await expect(
    page.locator('.message').filter({ hasText: '已停止回复' }).first().locator('p'),
  ).toHaveText(preserved)
  expect(errors).toEqual([])
})

test('one active reply follows its task across the session, detail and a refresh without crossing scopes', async ({
  page,
}) => {
  await page.goto(room + '?task=TSK-2026-048')
  await send(page, '单独查看星云进度')
  await expect(latest(page).locator('.live-reply')).toContainText('星云')
  await page.locator('.message.user').last().getByRole('link', { name: '星云商城安全评估' }).click()
  await expect(button(page, '停止回复')).toBeVisible()
  await page.locator('.strip').getByText('开放平台 API 复核').click()
  await expect(page.getByRole('heading', { name: '开放平台 API 复核', exact: true })).toBeVisible()
  await editor(page).fill('第二项的独立草稿')
  await expect(page.locator('.turn-busy')).toContainText('星云商城安全评估')
  await expect(button(page, '发送消息')).toBeDisabled()
  await editor(page).press('Enter')
  await expect(editor(page)).toHaveValue('第二项的独立草稿')
  await expect(page.getByRole('log')).not.toContainText('单独查看星云进度')
  await page.getByRole('link', { name: '查看回复', exact: true }).click()
  await page.reload()
  await expect(page.getByLabel('发送范围')).toHaveValue('TSK-2026-048')
  await expect(latest(page)).toContainText('当前进度为 67%')
  await expect(latest(page).getByRole('button', { name: '重新生成' })).toBeEnabled({ timeout: 7000 })
  await expect(latest(page).getByRole('link', { name: '查看待审批事项' })).toBeVisible()
  await page.getByLabel('发送范围').selectOption('TSK-2026-045')
  await expect(editor(page)).toHaveValue('第二项的独立草稿')
  await page.getByLabel('查看消息范围').selectOption('task')
  await expect(page.getByRole('log')).not.toContainText('星云')
  await expect(page.locator('.message')).toHaveCount(1)
})

test('concurrent sessions process independent turns over a single workspace connection', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.EventSource
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        document.documentElement.dataset.streams = String(
          Number(document.documentElement.dataset.streams || 0) + 1,
        )
      }
    }
  })
  await page.goto(room)
  await send(page, '甲会话独有')
  await page.locator('.room-links').getByText('内部文档基线复查').click()
  await expect(page.getByRole('heading', { name: '内部文档基线复查', exact: true })).toBeVisible()
  await send(page, '乙会话独有')
  await expect(page.getByRole('log')).not.toContainText('甲会话独有')
  await button(page, '停止回复').click()
  await expect(latest(page)).toContainText('已停止回复')
  await page.locator('.room-links').getByText('星云平台联合评估').click()
  await expect(page.getByRole('log')).not.toContainText('乙会话独有')
  await expect(latest(page)).toContainText('重新生成', { timeout: 7000 })
  await expect(latest(page)).not.toContainText('已停止回复')
  await expect(page.locator('html')).toHaveAttribute('data-streams', '1')
})

test('transport reconnects from the last acknowledged cursor and resets without resubmitting', async ({
  page,
}) => {
  const sources: string[] = []
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/events?')) sources.push(r.url())
    if (r.method() === 'POST' && r.url().endsWith('/messages')) requests.push(r.url())
  })
  await page.goto(task)
  await send(page, '断线后请接续')
  await editor(page).fill('下一轮文字')
  await expect(latest(page).locator('p')).toContainText('星云')
  await button(page, '实时连接').click()
  await button(page, '模拟断线').click()
  await expect(page.getByRole('dialog')).toContainText('正在重连')
  await expect(page.getByRole('dialog')).toContainText('实时在线')
  await button(page, '模拟游标失效').click()
  await expect.poll(() => sources.length).toBe(3)
  await expect(page.getByRole('dialog')).toContainText('实时在线')
  await page.keyboard.press('Escape')
  await expect(latest(page)).toContainText('重新生成', { timeout: 7500 })
  await expect(latest(page).locator('p')).toHaveText(
    '「星云商城安全评估」当前进度为 67%，整理审计摘要。还有一项审批待处理。你可以先查看申请内容，确认后再决定是否继续。',
  )
  await expect(editor(page)).toHaveValue('下一轮文字')
  expect(requests).toHaveLength(1)
  expect(sources[1]).not.toBe(sources[0])
  await expect(page.locator('.message.user').filter({ hasText: '断线后请接续' })).toHaveCount(1)
})

test('mobile retains the scroll position during streaming and can jump back to the latest reply', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 })
  await page.goto(room)
  await send(page, '窄屏生成')
  await expect(latest(page).locator('p')).toContainText('当前')
  const log = page.getByRole('log')
  await log.evaluate((el) => {
    el.scrollTop = 0
  })
  await expect(button(page, '最新消息')).toBeVisible()
  await expect(latest(page).locator('p')).toContainText('星云')
  expect(await log.evaluate((el) => el.scrollTop)).toBe(0)
  await button(page, '最新消息').click()
  await expect(latest(page).locator('.generating')).toBeInViewport()
  await button(page, '停止回复').click()
  await expect(latest(page)).toContainText('已停止回复')
  await button(page, '实时连接').click()
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(1)
  const panel = page.getByRole('dialog')
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
})
