import { expect, test, type Page } from '@playwright/test'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const task = 'TSK-2026-048'
async function online(p: Page) {
  await expect(button(p, '实时连接')).toHaveText('实时在线')
}
async function collect(p: Page) {
  await online(p)
  await button(p, '模拟采集').click()
  await expect(p.getByLabel('归属任务')).toHaveValue(task)
  await button(p, '模拟入库').click()
  await expect(p.locator('.update-preview')).toContainText('待复核')
}

test('dashboard, archive, review, read state and report version follow the same batch', async ({
  page,
}) => {
  await page.goto('/#/dash')
  await expect(page.locator('.metrics b')).toHaveText(['3', '76', '8', '8'])
  await collect(page)
  await expect(page.locator('.metrics b')).toHaveText(['3', '77', '9', '8'])
  await expect(page.locator('.legends b')).toHaveText(['77', '38'])
  await expect(page.locator('.job').first()).toContainText('37 条证据')
  await expect(page.locator('.todos .badge')).toHaveText('5')
  await expect(page.locator('.todos a[href="#/issues/F-009"]')).toContainText('F-009')
  await expect(page.locator('.donut b')).toHaveText('9')
  await button(page, '通知').click()
  await expect(page.locator('.notification-summary')).toContainText('5 条未读')
  await button(page, '只看未读').click()
  await button(page, '全部标为已读').click()
  await expect(page.getByRole('dialog')).toContainText('暂无未读通知')
  await page.keyboard.press('Escape')
  await expect(page.locator('.todos .badge')).toHaveText('5')
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(2)
  await expect(page.locator('.business-item').last()).toHaveAttribute('href', '#/library/EV-037')
  await page.locator('.business-item').filter({ hasText: 'F-009' }).click()
  await expect(page.getByRole('dialog').first()).toContainText('EV-037')
  await page.getByLabel('复核说明').fill('核对第 3 版登记记录')
  await button(page, '验证通过').click()
  await button(page, '确认验证').click()
  await expect(page.locator('.history-note')).toContainText('核对第 3 版登记记录')
  await expect(page.getByRole('link', { name: /报告待更新/ })).toBeVisible()
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('4')
  await expect(page.locator('.update-preview')).toContainText('已验证')
  await expect(page.locator('.bell i')).toHaveCount(0)
  await expect(page.locator('.metrics b')).toHaveText(['3', '77', '9', '8'])
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(2)
  await page.locator('.business-item').last().click()
  await expect(page.getByRole('dialog').first()).toContainText('F-009')
})

test('an incoming decision closes an open confirmation without sending the pending draft', async ({
  page,
}) => {
  await page.goto('/#/reviews/APR-012')
  await online(page)
  await page.getByLabel('处理意见').fill('本地未提交意见')
  await button(page, '批准').click()
  await expect(button(page, '确认批准')).toBeVisible()
  await page.evaluate(async () => {
    const res = await fetch('/api/approvals/APR-012/decision', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'If-Match': '"1"',
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ decision: 'denied', note: '已在另一处完成审批' }),
    })
    if (!res.ok) throw new Error(await res.text())
  })
  await expect(button(page, '确认批准')).toHaveCount(0)
  await expect(page.locator('.resolution')).toContainText('已在另一处完成审批')
  await expect(page.getByRole('status')).toContainText('未提交')
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('3')
  await expect(page.locator('.update-preview')).toContainText('已拒绝')
  await expect(page.locator('.todos')).not.toContainText('写入审计摘要')
  await button(page, '通知').click()
  await expect(page.getByRole('dialog').getByRole('link', { name: /APR-012/ })).toHaveCount(1)
  await expect(page.getByRole('dialog')).toContainText('已拒绝')
})

test('a background report replays after reconnect without polling or replacing a pinned version', async ({
  page,
}) => {
  const polls: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/report-jobs/')) polls.push(r.url())
  })
  await page.goto('/#/reports/' + task + '?version=1')
  await online(page)
  await expect(page.locator('.report-paper')).toContainText('报告快照 · v1')
  await button(page, '更新报告').click()
  await expect(page.locator('.report-job-state')).toBeVisible()
  await page.goto('/#/dash')
  await button(page, '实时连接').click()
  await button(page, '模拟断线').click()
  await expect(page.getByRole('dialog')).toContainText('正在重连')
  await page.keyboard.press('Escape')
  await online(page)
  await expect(page.locator('.update-preview')).toContainText('已生成')
  await expect(page.locator('.update-preview a')).toHaveAttribute(
    'href',
    '#/reports/' + task + '?version=2',
  )
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(1)
  await page.locator('.business-item').click()
  await expect(page.locator('.report-paper')).toContainText('报告快照 · v2')
  await page.goto('/#/reports/' + task + '?version=1')
  await expect(page.locator('.report-paper')).toContainText('历史快照 · v1')
  expect(polls).toHaveLength(0)
  await page.goto('/#/tasks/' + task)
  await button(page, '查看全部').click()
  await page
    .locator('.record-detail')
    .getByRole('link', { name: /查看报告/ })
    .click()
  await expect(page.locator('.report-paper')).toContainText('报告快照 · v2')
})

test('narrow dashboard retains a review todo even with finding notifications disabled', async ({
  page,
}) => {
  await page.goto('/#/settings/preferences')
  await page.getByRole('switch', { name: /发现复核提醒/ }).uncheck()
  await button(page, '保存偏好').click()
  await expect(page.locator('.saved')).toBeVisible()
  await page.setViewportSize({ width: 320, height: 780 })
  await page.goto('/#/dash')
  await collect(page)
  await expect(page.locator('.todos .badge')).toHaveText('5')
  await button(page, '通知').click()
  await expect(page.locator('.notification-summary')).toContainText('2 条未读')
  await expect(page.getByRole('dialog')).not.toContainText('归档封面')
  await page.keyboard.press('Escape')
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(2)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.locator('.business-item').first().click()
  await expect(page.getByLabel('复核说明')).toBeVisible()
})

test('the walkthrough links a worker fact, its source, the approval queue and the dashboard', async ({
  page,
}) => {
  await page.goto('/#/tasks/demo')
  await button(page, '核对并创建任务').click()
  await button(page, '创建任务').click()
  await online(page)
  await button(page, '开始演示').click()
  for (const value of ['45', '72']) {
    await button(page, '下一步').click()
    await expect(page.getByRole('progressbar', { name: '任务进度' })).toHaveAttribute(
      'aria-valuenow',
      value,
    )
  }
  await page
    .getByRole('button', { name: /记录事实/ })
    .first()
    .click()
  await page.locator('.record-detail').getByText('查看支撑证据').click()
  await expect(page.locator('.record-detail')).toContainText('EV-037')
  await page.keyboard.press('Escape')
  await button(page, '查看全部').click()
  await page.locator('.record-list').getByText('等待写入审批', { exact: true }).click()
  await expect(page.locator('.record-detail').getByRole('link', { name: /APR-013/ })).toHaveAttribute(
    'href',
    '#/reviews/APR-013',
  )
  await page.keyboard.press('Escape')
  await page.goto('/#/dash')
  await expect(page.locator('.update-preview')).toContainText('待审批')
  await expect(page.locator('.legends b')).toHaveText(['77', '40'])
  await expect(page.locator('.todos .badge')).toHaveText('6')
  await expect(page.locator('.job').first()).toContainText('1 条证据')
  await page.locator('.update-preview a').click()
  await button(page, '批准').click()
  await button(page, '确认批准').click()
  await expect(page.locator('.resolution')).toContainText('已批准')
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('5')
  await expect(page.locator('.legends b')).toHaveText(['77', '41'])
  await expect(page.locator('.update-preview')).toContainText('已批准')
  await button(page, '全部动态').click()
  await expect(page.locator('.business-item')).toHaveCount(3)
})
