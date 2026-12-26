import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const getDialog = (p: Page) => p.getByRole('dialog').last()
const task = '/#/tasks/TSK-2026-048'
async function download(page: Page, name: string) {
  const wait = page.waitForEvent('download')
  await button(page, name).click()
  const result = await wait
  return { name: result.suggestedFilename(), data: await readFile(await result.path()) }
}
async function register(page: Page) {
  await getDialog(page).getByLabel('授权名称', { exact: true }).fill('资料摘要复核授权')
  await getDialog(page).getByLabel('负责人', { exact: true }).fill('资料复核组')
  await page.getByLabel('工作范围').fill('核对季度资料摘要')
  await page.getByLabel('排除项').fill('原始档案\n个人信息')
  await page.getByLabel('起始日').fill('2026-12-01')
  await page.getByLabel('截止日').fill('2026-11-16')
  await button(page, '登记授权').click()
  await expect(page.getByRole('alert')).toContainText('截止日不得早于')
  await page.getByLabel('截止日').fill('2027-02-01')
  await button(page, '登记授权').click()
}
test('grant registration, timeline, history, disabling and re-enabling', async ({ page }) => {
  await page.goto('/#/access')
  await button(page, '下一周').click()
  await expect(page.locator('.grant-calendar')).toContainText('2026-12-27')
  await button(page, '今天').click()
  await button(page, '新建授权').click()
  await register(page)
  await expect(getDialog(page)).toContainText('资料摘要复核授权 · v1')
  await button(page, '编辑授权').click()
  await page.getByLabel('工作范围').fill('核对年度资料摘要')
  await button(page, '保存新版本').click()
  await expect(page.locator('.compare .changed')).toContainText('核对季度资料摘要')
  await expect(page.locator('.compare .changed')).toContainText('核对年度资料摘要')
  await page.reload()
  await button(page, '停用授权').click()
  await button(page, '确认停用').click()
  await expect(getDialog(page)).toContainText('不可用于新任务')
  await expect(page.getByText('基于此授权新建任务')).toHaveCount(0)
  await button(page, '恢复授权').click()
  await button(page, '确认恢复').click()
  await page.getByText('基于此授权新建任务').click()
  await expect(page.getByLabel('业务授权')).toHaveValue('AUTH-052')
  await expect(page.locator('.creation')).toContainText('核对年度资料摘要')
  await page.getByLabel('任务名称').fill('新授权的任务')
  await page.getByLabel('任务目标').fill('复核资料')
  await button(page, '核对并创建任务').click()
  await button(page, '创建任务').click()
  await button(page, '更多任务操作').click()
  await expect(getDialog(page)).toContainText('AUTH-052 · v4')
  await page.keyboard.press('Escape')
  await button(page, '开始任务').click()
  await expect(page.getByText('无待审批')).toBeVisible()
})
test('snapshot survives a change and a disabled grant can be replaced inline', async ({ page }) => {
  await page.goto('/#/access/AUTH-048')
  await button(page, '编辑授权').click()
  await page.getByLabel('工作范围').fill('新版本只核对归档资料')
  await button(page, '保存新版本').click()
  await expect(getDialog(page)).toContainText('星云商城预发布环境 · v4')
  await page.goto(task)
  await button(page, '更多任务操作').click()
  await expect(getDialog(page)).toContainText('staging.nebula.test')
  await getDialog(page)
    .getByText(/授权快照/)
    .click()
  await expect(getDialog(page)).toContainText('来源记录使用 v3')
  await expect(page.locator('.compare')).toContainText('新版本只核对归档资料')
  await page.goto('/#/tasks/new?engagementId=AUTH-024')
  await expect(page.locator('.creation')).toContainText('已停用')
  await page.getByLabel('任务名称').fill('保留草稿')
  await button(page, '登记新授权').click()
  await register(page)
  await expect(page.getByLabel('业务授权')).toHaveValue('AUTH-052')
  await expect(page.getByLabel('任务名称')).toHaveValue('保留草稿')
})
test('evidence filters, card view, bookmark, preview limits and consistent download', async ({
  page,
}) => {
  await page.goto('/#/library')
  await button(page, '下一页').click()
  await expect(page.locator('.catalog-foot')).toContainText('2 / 10')
  await button(page, '卡片视图').click()
  await page.getByPlaceholder('搜索证据编号、名称或来源').fill('EV-034')
  await button(page, '收藏证据 EV-034').click()
  await expect(button(page, '取消收藏 EV-034')).toBeVisible()
  await page.getByRole('button', { name: /已收藏/ }).click()
  await page.reload()
  await expect(page.locator('.file-grid .record')).toHaveCount(1)
  const manifest = JSON.parse((await download(page, '导出清单')).data.toString())
  expect(manifest).toHaveLength(1)
  expect(manifest[0].evidenceId).toBe('EV-034')
  expect(manifest[0]).not.toHaveProperty('text')
  await page.locator('.catalog-title').click()
  await expect(getDialog(page).locator('pre')).toContainText('[已脱敏]')
  const blob = await download(page, '下载归档副本')
  expect(blob.name).toBe(manifest[0].file.name)
  expect(blob.data.length).toBe(manifest[0].file.bytes)
  expect(createHash('sha256').update(blob.data).digest('hex')).toBe(manifest[0].file.sha256)
  for (const [state, reason] of [
    ['hidden', '正文不可见'],
    ['expired', '来源已失效'],
    ['unsupported', '无法预览'],
  ]) {
    await page.getByLabel('本地预览情景').selectOption(state)
    await expect(getDialog(page).getByRole('status')).toContainText(reason)
    await expect(button(page, '下载归档副本')).toHaveCount(0)
    await expect(getDialog(page).locator('pre')).toHaveCount(0)
  }
  await page.getByLabel('本地预览情景').selectOption('')
  await getDialog(page)
    .getByText(/查看发现与复核/)
    .click()
  await expect(getDialog(page)).toContainText('审计日志包含敏感字段')
  await page.keyboard.press('Escape')
  await expect(getDialog(page)).toContainText('证据详情')
})
test('verify with two proofs, return to filtered list and refresh task todo and report', async ({
  page,
}) => {
  await page.goto('/#/issues?severity=high')
  await page.getByRole('button', { name: /待验证/ }).click()
  await page.getByPlaceholder('搜索发现、证据编号或任务').fill('F-001')
  await button(page, '去复核').click()
  await expect(button(page, '验证通过')).toBeDisabled()
  await page.getByLabel('复核说明').fill('两份资料相互印证')
  await page.getByLabel('补充同任务证据').selectOption('EV-036')
  await getDialog(page)
    .getByRole('button', { name: /脱敏审计日志 EV-034/ })
    .click()
  await button(page, '返回发现').click()
  await page.reload()
  await expect(page.getByLabel('复核说明')).toHaveValue('两份资料相互印证')
  await button(page, '验证通过').click()
  await expect(getDialog(page)).toContainText('EV-034、EV-036')
  await button(page, '确认验证').click()
  await expect(page.locator('.history-note')).toContainText('两份资料相互印证')
  await expect(getDialog(page)).toContainText('报告待更新')
  await page.keyboard.press('Escape')
  await expect(page.getByPlaceholder('搜索发现、证据编号或任务')).toHaveValue('F-001')
  await expect(page.locator('.catalog-box')).toContainText('暂无匹配记录')
  await page.getByRole('button', { name: /已验证/ }).click()
  const result = JSON.parse((await download(page, '导出发现')).data.toString())
  expect(result).toHaveLength(1)
  expect(result[0].history[0].evidenceIds).toEqual(['EV-034', 'EV-036'])
  await page.goto('/#/library/EV-036')
  await expect(getDialog(page)).toContainText('F-001')
  await page.goto('/#/dash')
  await expect(page.locator('.todos')).toContainText('隐私声明版本不一致')
  await expect(page.locator('.todos')).not.toContainText('审计日志包含敏感字段')
  await page.goto('/#/reports/TSK-2026-048')
  await expect(page.locator('.record-info')).toContainText('旧版报告保留原结论')
})
test('task dialogs scope the catalog and support rejection and concurrent review', async ({ page }) => {
  await page.goto(task)
  await page
    .getByRole('button', { name: /采集证据/ })
    .first()
    .click()
  await expect(getDialog(page).locator('.catalog-foot')).toContainText('36 条')
  await getDialog(page).getByRole('button', { name: '收藏证据 EV-034' }).click()
  await expect(button(page, '取消收藏 EV-034')).toBeVisible()
  await page.keyboard.press('Escape')
  await page
    .getByRole('button', { name: /安全发现/ })
    .first()
    .click()
  await expect(getDialog(page).locator('.catalog-foot')).toContainText('5 条')
  await getDialog(page).getByText('隐私声明版本不一致').click()
  await page.getByLabel('复核说明').fill('页脚为历史归档，驳回')
  await button(page, '移除 EV-021').click()
  await expect(button(page, '驳回')).toBeDisabled()
  await page.getByLabel('补充同任务证据').selectOption('EV-021')
  await button(page, '驳回').click()
  await button(page, '确认驳回').click()
  await expect(page.locator('.history-note')).toContainText('已驳回')
  await page.goto('/#/issues/F-001')
  await page.getByLabel('复核说明').fill('未提交的草稿')
  await button(page, '验证通过').click()
  await page.getByLabel('本地演示情景').selectOption('concurrent')
  await button(page, '确认验证').click()
  await expect(getDialog(page)).toContainText('已先提交')
  await expect(page.locator('.history-note')).toContainText('其他复核人')
  await expect(getDialog(page)).not.toContainText('未提交的草稿')
  await page.reload()
  await expect(button(page, '验证通过')).toHaveCount(0)
})
test('narrow and wide catalogs and dialogs stay within the viewport', async ({ page }) => {
  for (const route of [
    'access',
    'access/AUTH-048',
    'access/new',
    'library',
    'library/EV-034',
    'issues',
    'issues/F-001',
  ]) {
    await page.goto('/#/' + route)
    await expect(
      page.locator(route.includes('/') ? '.catalog-dialog' : '.catalog-row.record').first(),
    ).toBeVisible()
    for (const width of [320, 390, 768, 1024, 1120, 1280, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
      expect
        .soft(
          await page.evaluate(() =>
            Math.max(
              ...Array.from(document.querySelectorAll('html,.modal-body,.catalog-box')).map(
                (el) => el.scrollWidth - el.clientWidth,
              ),
            ),
          ),
          route + ' at ' + width,
        )
        .toBeLessThanOrEqual(1)
    }
  }
})
test('mobile: use date and source filters, inspect evidence, then return to the same review draft', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#/library')
  await button(page, '更多筛选').click()
  await page.getByLabel('来源节点').selectOption('w3')
  await page.getByLabel('发现编号').fill('F-001')
  await page.getByLabel('起始日').fill('2026-12-26')
  await page.getByLabel('截止日').fill('2026-12-26')
  await expect(page.locator('.catalog-foot')).toContainText('共 1 条')
  await page.locator('.catalog-title').click()
  await expect(getDialog(page).locator('pre')).toContainText('EV-034')
  await button(page, '关闭').click()
  await expect(page.locator('.catalog-title')).toBeFocused()
  await page.reload()
  await expect(page.getByLabel('来源节点')).toHaveValue('w3')
  await page.locator('.files-list').getByText('F-001').click()
  await page.getByLabel('复核说明').fill('资料核对完成')
  await getDialog(page)
    .getByRole('button', { name: /脱敏审计日志 EV-034/ })
    .click()
  await button(page, '返回发现').click()
  await expect(page.getByLabel('复核说明')).toHaveValue('资料核对完成')
  await button(page, '验证通过').click()
  await button(page, '确认验证').click()
  await expect(page.locator('.history-note')).toContainText('资料核对完成')
  await expect(page.locator('.modal-body').last()).toBeVisible()
})
