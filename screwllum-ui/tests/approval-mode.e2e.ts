import { test, expect } from '@playwright/test'

test('global approval is separate from the settings form and persists in the demo tab', async ({
  page,
}) => {
  await page.goto('/#/settings/defaults')
  const mode = page.getByRole('switch', { name: '全局自动审批' })
  await expect(mode).toBeEnabled()
  const workers = page.getByLabel('并行上限')
  await workers.fill('5')
  await mode.click()
  await page.getByRole('button', { name: '确认开启' }).click()
  await expect(mode).toBeChecked()
  await expect(workers).toHaveValue('5')
  await page.reload()
  await expect(mode).toBeChecked()
  await expect(workers).not.toHaveValue('5')
  await page.goto('/#/reviews/APR-012')
  await expect(page.locator('.resolution')).toContainText('全局自动审批')
  await page.goto('/#/settings')
  await expect(mode).toBeChecked()
  await mode.click()
  await expect(mode).not.toBeChecked()
  await page.reload()
  await expect(mode).toBeEnabled()
  await expect(mode).not.toBeChecked()
})
