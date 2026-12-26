import { test, expect } from '@playwright/test'

const task = '/#/tasks/TSK-2026-048'
test('dashboard and ten routes work without external requests', async ({ page }) => {
  const failed: string[] = []
  page.on('pageerror', (e) => failed.push(e.message))
  page.on('request', (req) => {
    if (!['127.0.0.1', 'localhost'].includes(new URL(req.url()).hostname)) failed.push(req.url())
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '采集趋势' })).toBeVisible()
  await page.getByRole('button', { name: '近 14 天' }).click()
  await expect(page.getByRole('img', { name: /近 14 天/ })).toBeVisible()
  for (const [route, heading] of Object.entries({
    sessions: 'AI 会话',
    tasks: '任务中心',
    access: '授权管理',
    reviews: '审批中心',
    library: '证据库',
    issues: '安全发现',
    wiki: '知识库',
    reports: '报告中心',
    settings: '系统设置',
    dash: '采集趋势',
  })) {
    await page.goto('/#/' + route)
    await page.reload()
    await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible()
    await expect(page.getByText('正在加载…')).toHaveCount(0)
    await expect(page.getByText('重新加载')).toHaveCount(0)
  }
  expect(failed).toEqual([])
})

test('scope and drafts survive navigation and refresh', async ({ page }) => {
  await page.goto(task)
  const box = page.getByLabel('发送给 Pi')
  await box.fill('只属于任务 048')
  await page.locator('.strip').getByText('开放平台 API 复核').click()
  await expect(box).toHaveValue('')
  await expect(page.locator('.strip a').filter({ hasText: 'Pi 关注' })).toContainText('星云商城安全评估')
  await box.fill('给任务 045')
  await box.press('Enter')
  await expect(page.getByRole('log')).toContainText('给任务 045')
  await page.reload()
  await expect(page.getByRole('log')).toContainText('给任务 045')
  await page.locator('.strip a').filter({ hasText: '星云商城安全评估' }).click()
  await expect(box).toHaveValue('只属于任务 048')
  await expect(page.getByRole('log')).not.toContainText('给任务 045')
  await page.getByText('全部会话消息').click()
  await expect(page.getByRole('log')).toContainText('给任务 045')
  await expect(box).toHaveValue('')
})

test('modal records and read-only node history', async ({ page }) => {
  await page.goto(task)
  const modal = page.getByRole('dialog')
  for (const label of ['已完成意图', '采集证据', '记录事实', '安全发现', '查看全部']) {
    await page
      .getByRole('button', { name: new RegExp(label) })
      .first()
      .click()
    await expect(modal.locator('.record').first()).toBeVisible()
    const bounds = (await modal.boundingBox())!
    expect(Math.abs(bounds.x + bounds.width / 2 - 720)).toBeLessThan(2)
    expect(Math.abs(bounds.y + bounds.height / 2 - 480)).toBeLessThan(2)
    await page.keyboard.press('Escape')
    await expect(modal).toHaveCount(0)
    await expect(page.getByRole('button', { name: new RegExp(label) }).first()).toBeFocused()
  }
  await page.locator('.hub.planner').click()
  await expect(modal.getByText('只读')).toBeVisible()
  await modal.getByRole('button', { name: 'Worker 03' }).click()
  await expect(modal.getByText('等待写入审批')).toBeVisible()
  await expect(modal.getByRole('textbox')).toHaveCount(0)
  await modal.getByLabel('放大窗口').click()
  await modal.getByLabel('关闭').click()
  await expect(page.getByLabel('发送给 Pi')).toBeVisible()
})

test('approval updates dashboard and preserves paused state', async ({ page }) => {
  await page.goto(task)
  await page.getByRole('button', { name: '暂停任务' }).click()
  await expect(page.getByRole('button', { name: '继续任务' })).toBeVisible()
  await page.getByText('1 项待审批').click()
  await page.getByLabel('处理意见').fill('人工核对完成')
  await page.getByRole('button', { name: '批准', exact: true }).click()
  await page.getByRole('button', { name: '确认批准' }).click()
  await expect(page.locator('.resolution').getByText('人工核对完成')).toBeVisible()
  await page.getByText(/查看任务 TSK/).click()
  await expect(page.getByRole('button', { name: '继续任务' })).toBeVisible()
  await expect(page.getByText('无待审批')).toBeVisible()
  await page.getByRole('button', { name: '继续任务' }).click()
  await expect(page.getByRole('button', { name: '暂停任务' })).toBeVisible()
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('3')
})

test('create a task and start separately on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/sessions/nebula')
  await page.getByRole('link', { name: '新建任务' }).click()
  await page.getByLabel('任务名称').fill('资料清单复核')
  await page.getByLabel('任务目标').fill('汇总归档资料')
  await page.getByRole('button', { name: '核对并创建任务' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '创建任务' }).click()
  await expect(page.getByText('未开始')).toBeVisible()
  await page.getByRole('button', { name: '开始任务' }).click()
  await expect(page.getByRole('button', { name: '暂停任务' })).toBeVisible()
  await page.getByRole('button', { name: '任务对话' }).click()
  await page.getByLabel('发送给 Pi').fill('总结进度')
  await page.getByLabel('发送消息').click()
  await expect(page.getByRole('log')).toContainText('当前进度')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('no horizontal page overflow across reference widths', async ({ page }) => {
  for (const url of ['/#/dash', task, '/#/sessions/nebula', '/#/tasks']) {
    await page.goto(url)
    await expect(page.locator('main h1')).toBeVisible()
    await expect(page.getByText('正在加载…')).toHaveCount(0)
    for (const width of [320, 390, 768, 920, 1024, 1081, 1120, 1280, 1366, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect.soft(overflow, url + ' at ' + width).toBeLessThanOrEqual(0)
    }
  }
})

test('empty search, missing record and recovery', async ({ page }) => {
  await page.goto('/#/tasks')
  await page.getByPlaceholder('搜索任务、会话或编号').fill('无此记录')
  await expect(page.getByText('没有匹配的任务')).toBeVisible()
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(page.locator('.task-entry').getByText('星云商城安全评估')).toBeVisible()
  await page.goto('/#/tasks/missing')
  await expect(page.getByText('找不到这条记录')).toBeVisible()
  await page.getByRole('button', { name: '重新加载' }).click()
  await page.getByRole('navigation').getByText('任务中心').click()
  await expect(page.locator('.task-entry').getByText('星云商城安全评估')).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').getByRole('textbox').fill('048')
  await page.getByRole('dialog').getByText('星云商城安全评估', { exact: true }).click()
  await expect(page.getByRole('heading', { name: '执行拓扑' })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
