import { test, expect, type Page } from '@playwright/test'

const session = '/#/sessions/nebula'
const task = '/#/tasks/TSK-2026-048'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

// Sample the rendered track. A duration on a non-interpolating grid would still jump between endpoints.
async function widths(page: Page, trigger: string, panel: string) {
  return page.evaluate(
    async ({ trigger, panel }) => {
      const element = document.querySelector<HTMLElement>(panel)!
      const action = document.querySelector<HTMLButtonElement>(trigger)!
      const width = () => element.offsetWidth
      const values = [width()]
      action.click()
      const start = performance.now()
      do {
        await new Promise(requestAnimationFrame)
        values.push(width())
      } while (performance.now() - start < 440)
      return [...new Set(values)]
    },
    { trigger, panel },
  )
}
test('session context interpolates its width, keeps the chosen tab across rooms, and protects hidden controls', async ({
  page,
}) => {
  await page.goto(session)
  await button(page, '授权').click()
  const panel = page.locator('.room-context')
  const width = await panel.evaluate((el) => Math.round(el.getBoundingClientRect().width))
  const shrinking = await widths(page, '.context-head button', '.room-context')
  expect(shrinking.length).toBeGreaterThan(3)
  expect(shrinking[0]).toBe(width)
  expect(shrinking.at(-1)).toBe(0)
  await expect(panel).toHaveAttribute('inert', '')
  await expect(panel).toBeHidden()
  await page.locator('.room-links a').nth(1).click()
  await expect(page.locator('.session-heading')).toContainText('内部文档基线复查')
  await expect(panel).toBeHidden()
  const growing = await widths(page, '.info-toggle', '.room-context')
  expect(growing.length).toBeGreaterThan(3)
  expect(growing.at(-1)).toBe(width)
  await expect(button(page, '授权')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel).not.toHaveAttribute('inert', '')
  await expect(page.locator('.context-scroll')).toContainText('内部文档站基线检查')
})
test('rapid context switches move a single indicator and do not remount the composer', async ({
  page,
}) => {
  await page.goto(session)
  const box = page.getByLabel('发送给 Pi')
  await box.fill('保留输入和焦点')
  const tabs = page.locator('.room-context .under-tabs')
  const sample = await tabs.evaluate(async (el) => {
    const controls = el.querySelectorAll('button')
    const x = () => new DOMMatrix(getComputedStyle(el, '::before').transform).m41
    const start = x()
    controls[3].click()
    let intermediate = x()
    for (let i = 0; i < 10 && intermediate === start; i++) {
      await new Promise(requestAnimationFrame)
      intermediate = x()
    }
    controls[1].click()
    await new Promise(requestAnimationFrame)
    controls[2].click()
    return { start, intermediate, end: controls[3].offsetLeft }
  })
  expect(sample.intermediate).toBeGreaterThan(sample.start)
  expect(sample.intermediate).toBeLessThan(sample.end)
  await expect(button(page, '授权')).toHaveAttribute('aria-pressed', 'true')
  await expect
    .poll(() =>
      tabs.evaluate(
        (el) =>
          Math.round(new DOMMatrix(getComputedStyle(el, '::before').transform).m41) -
          el.querySelector<HTMLElement>('[aria-pressed=true]')!.offsetLeft,
      ),
    )
    .toBe(0)
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('保留输入和焦点')
})
test('task conversation expands continuously and retains a draft on repeated toggles', async ({
  page,
}) => {
  await page.goto(task)
  const box = page.getByLabel('发送给 Pi')
  await box.fill('任务草稿')
  const closed = await widths(page, '.chat-head .icon', '.task-chat-panel')
  expect(closed.length).toBeGreaterThan(3)
  expect(closed.at(-1)).toBe(0)
  await expect(box).toBeHidden()
  await expect(button(page, '任务对话')).toBeFocused()
  await page.locator('.task-actions [aria-expanded]').evaluate(async (el) => {
    for (let i = 0; i < 3; i++) {
      ;(el as HTMLButtonElement).click()
      await new Promise(requestAnimationFrame)
    }
  })
  await expect(box).toBeVisible()
  await expect(box).toHaveValue('任务草稿')
  await expect
    .poll(() =>
      page.locator('.task-chat-panel').evaluate((el) => Math.round(el.getBoundingClientRect().width)),
    )
    .toBe(closed[0])
})
test('narrow drawers slide away, release focus and preserve desktop layout on resize', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 840 })
  await page.goto(session)
  const context = page.locator('.room-context')
  const list = page.locator('.room-index')
  await expect(context).toBeHidden()
  await expect(list).toBeHidden()
  await button(page, '会话上下文').click()
  await expect(context).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await button(page, '收起会话上下文').click()
  await expect(context).toHaveAttribute('inert', '')
  await button(page, '会话列表').click()
  await expect(list).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await expect(button(page, '会话列表')).toBeFocused()
  await expect(page.locator('.session-shade')).toBeHidden()
  await page.setViewportSize({ width: 1360, height: 900 })
  await expect(context).toBeVisible()
  await expect(list).toBeVisible()
  await expect(page.locator('.session-shell')).not.toHaveClass(/hide-context/)
})
test('both motion preferences disable drawer, grid, tab and content transitions', async ({ page }) => {
  for (const mode of ['os', 'app']) {
    if (mode === 'app') {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.goto('/#/settings/preferences')
      await page.getByRole('switch', { name: '启用界面动效' }).uncheck()
      await button(page, '保存偏好').click()
      await expect(page.locator('html')).toHaveClass(/no-motion/)
    } else await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(session)
    await button(page, '附件').click()
    await expect(page.locator('.context-scroll')).toHaveCSS('animation-name', 'none')
    await expect(page.locator('.session-shell')).toHaveCSS('transition-duration', '0s')
    expect(
      await page
        .locator('.room-context .under-tabs')
        .evaluate((el) => getComputedStyle(el, '::before').transitionDuration),
    ).toBe('0s')
    await button(page, '收起会话上下文').click()
    await expect(page.locator('.room-context')).toBeHidden()
    await page.setViewportSize({ width: 390, height: 780 })
    await button(page, '会话上下文').click()
    await expect(page.locator('.room-context')).toHaveCSS('transition-duration', '0s')
    await page.setViewportSize({ width: 1440, height: 900 })
  }
})
