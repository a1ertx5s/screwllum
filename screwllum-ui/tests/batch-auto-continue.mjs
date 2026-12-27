import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { createSession, createTask } from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

const toggle = (page) => page.getByRole('switch', { name: '自动续跑' })
const writes = (requests) =>
  requests.filter((r) => r.method() === 'PUT' && r.url().endsWith('/auto-continue'))

test(
  'Auto-continue · task events drive successive replies without a client send loop',
  { timeout: 45000 },
  async (t) => {
    const { h, page, visit, button, requests, errors } = await openLive(t, {
      chatScripts: [{ hang: true }, { final: '已核对第二份清单。' }, { final: '已核对第三份清单。' }],
    })
    const id = await createSession(h, 'continue-events')
    const { taskId } = await createTask(h, id, 'continue-events')
    const transition = (action, actor) => h.ctx.screwEngagement.transitionTask(taskId, action, actor)
    const control = toggle(page)
    const log = page.getByRole('log', { name: 'Pi 消息' })
    const markers = log.locator('.continue-marker')
    // Start from a stable paused task. The scripted planner can finish before the page opens.
    transition('start', 'test')
    transition('pause', 'operator')
    await visit('sessions/' + id)
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    await expect(markers).toHaveCount(0)
    await control.click()
    await expect(control).toBeChecked()
    await expect(control).toBeEnabled()
    await expect(markers).toContainText('自动续跑中')
    await button('停止回复').click()
    await expect(log).toContainText('已手动停止')
    await expect(control).toBeChecked()
    transition('resume', 'operator')
    transition('pause', 'operator')
    await page.reload()
    await expect(control).toBeChecked()
    await expect(markers).toHaveCount(1)
    for (const part of ['第二份清单', '第三份清单']) {
      transition('resume', 'operator')
      transition('pause', 'engine')
      await expect(log).toContainText(part)
      await expect(button('发送消息')).toBeVisible()
    }
    await expect(markers).toHaveCount(3)
    await expect(log.locator('article.user')).toHaveCount(0)
    assert.equal(writes(requests).length, 1)
    assert.equal(
      requests.filter((r) => r.method() === 'POST' && r.url().endsWith('/messages')).length,
      0,
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'Auto-continue · scope, streaming, stop, cross-tab updates and refresh',
  { timeout: 65000 },
  async (t) => {
    const { h, visit, page, url, label, requests, button, errors, shot } = await openLive(t, {
      chatScripts: [{ hang: true }, { final: '已整理会话进度。' }, { hang: true }],
    })
    const id = await createSession(h, 'continue-one')
    const other = await createSession(h, 'continue-two')
    const path = 'sessions/' + id
    const control = toggle(page)
    const marker = page.locator('.continue-marker')
    await visit(path)
    await expect(control).toBeEnabled()
    await expect(control).not.toBeChecked()
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    const second = await page.context().browser().newPage()
    await second.goto(url + '#/' + path)
    await expect(toggle(second)).toBeEnabled()
    await expect(second.getByRole('button', { name: '实时连接' })).toHaveAttribute('title', '实时在线')
    await label('发送给 Pi').fill('暂存草稿')
    await control.click()
    await expect(control).toBeChecked()
    await expect(toggle(second)).toBeChecked()
    await expect(marker).toContainText('自动续跑中')
    await expect(marker.getByRole('button')).toHaveCount(0)
    await expect(page.getByRole('log')).not.toContainText('[自动续跑]')
    await expect(page.locator('article.user')).toHaveCount(0)
    await expect(button('停止回复')).toBeVisible()
    await expect(label('发送给 Pi')).toHaveValue('暂存草稿')
    await shot('auto-active')
    await toggle(second).click()
    await expect(control).not.toBeChecked()
    await expect(button('发送消息')).toBeVisible()
    await expect(page.locator('.turn-result')).toContainText('自动续跑已关闭')
    await expect(button('重试')).toHaveCount(0)
    await second.close()
    await control.click()
    await expect(page.getByRole('log')).toContainText('已整理会话进度。')
    await expect(marker).toHaveCount(2)
    await page.reload()
    await expect(control).toBeChecked()
    await expect(marker).toHaveCount(2)
    await visit('sessions/' + other)
    await expect(control).toBeEnabled()
    await expect(control).not.toBeChecked()
    await visit(path)
    await expect(control).toBeChecked()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(control).toBeInViewport()
    await shot('auto-phone')
    await button('发送消息').click()
    await expect(button('停止回复')).toBeVisible()
    await control.click()
    await expect(control).not.toBeChecked()
    await expect(control).toBeEnabled()
    await expect(button('停止回复')).toBeVisible()
    await button('停止回复').click()
    await expect(button('重试')).toBeVisible()
    assert.deepEqual(
      writes(requests).map((r) => r.postDataJSON()),
      [{ enabled: true }, { enabled: true }, { enabled: false }],
    )
    for (const r of writes(requests)) {
      assert.equal(r.headers()['if-match'], undefined)
      assert.equal(r.headers()['idempotency-key'], undefined)
    }
    assert.equal(
      requests.filter((r) => r.method() === 'POST' && r.url().endsWith('/messages')).length,
      1,
    )
    assert.deepEqual(errors, [])
  },
)

test(
  'Auto-continue · failed read, rolled back write and lost receipt',
  { timeout: 45000 },
  async (t) => {
    const { h, page, visit, requests, errors } = await openLive(t, {
      chatScripts: [{ final: '已完成。' }],
    })
    const id = await createSession(h, 'settings-errors')
    const path = '**/api/sessions/' + id + '/auto-continue'
    const control = toggle(page)
    const fail = (route) =>
      route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '稍后重试' } })
    await page.route(path, fail)
    await visit('sessions/' + id)
    const retry = page.getByRole('button', { name: '续跑状态未知 · 重试' })
    await expect(retry).toBeVisible()
    await page.unroute(path)
    await retry.click()
    await expect(control).toBeEnabled()
    await page.route(path, (r) => (r.request().method() === 'PUT' ? fail(r) : r.continue()))
    await control.click()
    await expect(page.locator('.continue-error')).toBeVisible()
    await expect(control).toBeEnabled()
    await expect(control).not.toBeChecked()
    await page.unroute(path)
    await page.route(path, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      await route.fetch()
      await route.abort()
    })
    await control.click()
    await expect(page.locator('.continue-error')).toBeVisible()
    await expect(control).toBeChecked()
    await expect(control).toBeEnabled()
    assert.equal(writes(requests).length, 2)
    assert.deepEqual(errors, [])
  },
)
