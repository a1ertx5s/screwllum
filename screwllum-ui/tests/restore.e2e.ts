import { test, expect, type Page } from '@playwright/test'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })
const task = '/#/tasks/TSK-2026-048'
test('task rows, independent links, filtering, grouping and breadcrumb restoration', async ({
  page,
}) => {
  await page.goto('/#/tasks')
  const rows = page.locator('.task-entry')
  await expect(page.locator('.task-labels span')).toHaveCount(8)
  await expect(rows).toHaveCount(3)
  await expect(rows.first().locator('.task-grant')).toHaveAttribute('href', '#/access/AUTH-048')
  await expect(rows.first().locator('.task-pending a')).toHaveAttribute('href', '#/reviews/APR-012')
  await expect(rows.first().locator('.task-room')).toHaveAttribute('href', '#/sessions/nebula')
  const search = page.getByPlaceholder('搜索任务、会话或编号')
  await search.fill('星云平台联合评估')
  await expect(rows).toHaveCount(2)
  await search.fill('Web')
  await expect(rows).toHaveCount(2)
  await search.fill('AUTH-039')
  await expect(rows).toHaveCount(1)
  await search.clear()
  await button(page, '筛选').click()
  await page.getByLabel('排序', { exact: true }).selectOption('oldest')
  await expect(rows.first()).toContainText('TSK-2026-039')
  await page.getByLabel('排序', { exact: true }).selectOption('progress')
  await expect(rows.last()).toContainText('67%')
  await page.getByLabel('按授权筛选').selectOption('AUTH-048')
  await button(page, '按会话').click()
  const group = page.locator('.task-group')
  await expect(group).toContainText('星云平台联合评估')
  await expect(group).toContainText('2 个任务')
  await group.click()
  await expect(rows).toHaveCount(0)
  await group.click()
  await button(page, '仅看待审批').click()
  await expect(rows).toHaveCount(1)
  await rows.locator('.task-primary').click()
  await expect(page.getByRole('heading', { name: '执行拓扑' })).toBeVisible()
  await page.locator('.crumbs a').click()
  await expect(button(page, '按会话')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '仅看待审批')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('按授权筛选')).toHaveValue('AUTH-048')
  await expect(rows).toHaveCount(1)
  await button(page, '重置').click()
  await expect(rows).toHaveCount(3)
})
test('task drawer retains drafts and five list scenarios recover without losing filters', async ({
  page,
}) => {
  await page.goto('/#/tasks')
  await link(page, '新建任务').click()
  await page.getByLabel('任务名称').fill('清单归档')
  await page.keyboard.press('Escape')
  await button(page, '保留草稿').click()
  await link(page, '继续填写').click()
  await expect(page.getByLabel('任务名称')).toHaveValue('清单归档')
  await button(page, '取消创建').click()
  await button(page, '保留草稿').click()
  await button(page, '筛选').click()
  await button(page, '仅看待审批').click()
  await link(page, '演示状态').click()
  await expect(page.getByText('从第一项任务开始')).toBeVisible()
  await button(page, '加载失败').click()
  await expect(button(page, '重试')).toBeVisible()
  await button(page, '无权限').click()
  await expect(button(page, '模拟恢复权限')).toBeVisible()
  await button(page, '离线').click()
  await expect(page.locator('.offline-row')).toHaveCount(3)
  await expect(page.locator('.offline-row :is(a,button)')).toHaveCount(0)
  await button(page, '模拟恢复连接').click()
  await expect(page.getByText('正在加载任务')).toBeVisible()
  await expect(button(page, '仅看待审批')).toHaveAttribute('aria-pressed', 'true')
  await expect(link(page, '继续填写')).toBeVisible()
})
test('walkthrough pauses at a real mock approval and finishes only after a decision', async ({
  page,
}) => {
  await page.goto('/#/tasks')
  await link(page, '体验运行流程').click()
  await button(page, '核对并创建任务').click()
  await button(page, '创建任务').click()
  await button(page, '开始演示').click()
  await expect(page.getByText(/核对任务目标和预算 · 15%/)).toBeVisible()
  await button(page, '下一步').click()
  await expect(page.getByText(/核对示例资料 · 45%/)).toBeVisible()
  await button(page, '暂停任务').click()
  await expect(button(page, '下一步')).toHaveCount(0)
  await button(page, '继续任务').click()
  await button(page, '下一步').click()
  await expect(page.getByText(/等待审批 · 72%/)).toBeVisible()
  await page.reload()
  await page.getByText('1 项待审批').click()
  await button(page, '批准').click()
  await button(page, '确认批准').click()
  await expect(page.locator('.resolution')).toBeVisible()
  await page.getByText(/查看任务 TSK/).click()
  await button(page, '下一步').click()
  await expect(page.getByText(/正在整理本轮结果 · 90%/)).toBeVisible()
  await button(page, '下一步').click()
  await expect(page.getByText(/已完成，可回看执行记录 · 100%/)).toBeVisible()
})
test('mobile card actions, scroll restoration, and data / node round trip', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 665 })
  await page.goto('/#/tasks')
  const row = page.locator('.task-entry').last()
  await expect(row.getByRole('progressbar')).toBeVisible()
  await row.scrollIntoViewIfNeeded()
  const y = await page.evaluate(() => scrollY)
  expect(y).toBeGreaterThan(100)
  await row.getByRole('link', { name: /与 Pi 对话/ }).click()
  await expect(page.getByRole('dialog', { name: '任务对话' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('.crumbs a').click()
  await expect(row).toBeVisible()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, 0)
  await page.goto(task)
  await page
    .getByRole('button', { name: /已完成意图/ })
    .first()
    .click()
  await page.getByPlaceholder('搜索执行意图').fill('响应头')
  await page.locator('.record-list .record').click()
  await page.getByText('查看执行过程').click()
  await expect(page.getByRole('dialog')).toContainText('Worker 01')
  await expect(page.getByRole('dialog').getByRole('textbox')).toHaveCount(0)
  await button(page, '任务数据').click()
  await page.locator('.record-detail').getByText('FACT-001').click()
  await page.locator('.record-detail').getByText('查看支撑证据').click()
  await expect(page.locator('.record-detail')).toContainText('脱敏预览')
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /执行意图/ })
    .click()
  await expect(page.getByPlaceholder('搜索执行意图')).toHaveValue('响应头')
})
test('global results target exact records, nodes, settings and documents', async ({ page }) => {
  await page.goto('/#/dash')
  for (const [term, target, url] of [
    ['FACT-003', '事实 · FACT-003', /fact=FACT-003/],
    ['Worker 02', '节点 · w2', /node=w2/],
    ['模型分配', '设置 · models', /settings\/models/],
    ['doc-1', '知识 · doc-1', /wiki\/doc-1/],
    ['EV-034', '证据 · EV-034', /library\/EV-034/],
  ] as const) {
    await button(page, '搜索工作空间').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill(term)
    await dialog.getByRole('link').filter({ hasText: target }).first().click()
    await expect(page).toHaveURL(url)
    if (term === 'FACT-003') await expect(page.locator('.record-detail')).toContainText('FACT-003')
    if (term === 'Worker 02') await expect(page.locator('.process-view h2')).toContainText('Worker 02')
    if (term === '模型分配')
      await expect(page.getByRole('heading', { name: term, exact: true })).toBeVisible()
    if (term === 'doc-1') await expect(page.locator('.wiki-reader')).toContainText('文档目录')
    if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape')
  }
})
test('wiki card, tag, heading navigation and additional UTF-8 formats', async ({ page }) => {
  await page.goto('/#/wiki')
  await page.getByLabel('文档排序').selectOption('title')
  await page.locator('.wiki-shelves button').first().click()
  await page.locator('.wiki-docs .badge').first().click()
  await expect(page.getByPlaceholder('精确标签')).not.toHaveValue('')
  await page.locator('.wiki-doc').first().click()
  await button(page, '注意事项').click()
  await expect(page.locator('.wiki-body h2')).toBeFocused()
  await link(page, '返回知识库').click()
  await expect(page.getByLabel('文档排序')).toHaveValue('title')
  await button(page, '导入文档').click()
  for (const name of ['纯文本.txt', '文档.markdown']) {
    await page
      .getByLabel('选择 Markdown 文件')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('核对 ' + name) })
    await expect(page.getByLabel('文档标题')).toHaveValue(name.split('.')[0])
  }
})
test('notification settings affect the bell independently of dashboard todos and task previews', async ({
  page,
}) => {
  await page.goto('/#/settings/notifications')
  await expect(page.locator('.config-preview')).toContainText('授权将于')
  await page.getByRole('switch', { name: /发现复核/ }).uncheck()
  await page.getByRole('switch', { name: /授权到期/ }).uncheck()
  await expect(page.locator('.config-preview')).not.toContainText('授权将于')
  await button(page, '保存偏好').click()
  await expect(page.locator('.saved')).toBeVisible()
  await button(page, '通知').click()
  await expect(page.getByRole('dialog')).not.toContainText('授权将于')
  await page.keyboard.press('Escape')
  await page.goto('/#/dash')
  await expect(page.locator('.todos .badge')).toHaveText('4')
  await expect(page.locator('.job').first()).toContainText('36 条证据')
  await page.goto('/#/settings/tasks')
  await page.getByLabel('并行上限').fill('5')
  await expect(page.locator('.config-preview')).toContainText('5 并行')
  await page.goto('/#/settings/interface')
  await expect(page.getByLabel('启动页')).toBeVisible()
  await page.goto('/#/sessions/nebula')
  await button(page, '设置').click()
  await expect(page.locator('.room-context')).toContainText('会话模型与调度')
})
test('pagination counts whole sessions and keeps member tasks on the same page', async ({ page }) => {
  await page.goto('/#/tasks')
  await expect(page.locator('.task-entry')).toHaveCount(3)
  await page.evaluate(async () => {
    for (let i = 0; i < 7; i++) {
      const response = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: '资料核对 ' + i,
          objective: '预览资料',
          sessionId: null,
          clientRequestId: crypto.randomUUID(),
          attachmentIds: [],
          kind: 'general',
          engagementId: 'AUTH-048',
          engagementVersion: 3,
          defaultsVersion: 1,
        }),
      })
      if (!response.ok) throw new Error(await response.text())
    }
  })
  await page.reload()
  await expect(page.locator('.task-entry')).toHaveCount(8)
  await button(page, '下一页').click()
  await expect(page.locator('.task-entry')).toHaveCount(2)
  await button(page, '按会话').click()
  await expect(page.locator('.task-group')).toHaveCount(8)
  await expect(page.locator('.task-entry')).toHaveCount(9)
  await button(page, '下一页').click()
  await expect(page.locator('.task-group')).toHaveCount(1)
  await expect(page.locator('.task-entry')).toContainText('内部文档站')
})
test('restored views fit phones, tablets, desktop and the collapsed rail', async ({ page }) => {
  for (const [url, selector] of [
    ['tasks?group=session&filters=1', '.task-group'],
    ['tasks/states/offline', '.offline-row'],
    ['sessions/new', '.new-session'],
    ['settings/notifications', '.config-preview'],
    ['wiki/doc-1', '.wiki-body h2'],
    ['tasks/TSK-2026-048?fact=FACT-001', '.record-detail h2'],
  ]) {
    await page.goto('/#/' + url)
    await expect(page.locator(selector).first()).toBeVisible()
    for (const width of [320, 390, 720, 920, 1081, 1280, 1440]) {
      await page.setViewportSize({ width, height: 790 })
      const overflow = await page.evaluate(() =>
        Math.max(
          document.documentElement.scrollWidth - innerWidth,
          ...Array.from(
            document.querySelectorAll('.modal-body,.record-detail,.record-index,.task-line'),
          ).map((el) => el.scrollWidth - el.clientWidth),
        ),
      )
      expect.soft(overflow, url + ' width ' + width).toBeLessThanOrEqual(1)
    }
    if (url.startsWith('tasks?')) {
      await button(page, '切换侧边栏').click()
      await expect(page.locator('.app')).toHaveClass(/collapsed/)
      await expect(page.locator('.task-entry')).toHaveCount(3)
    }
  }
})
