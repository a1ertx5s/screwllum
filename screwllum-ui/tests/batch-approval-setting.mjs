import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { createSession, createTask } from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

const path = '/api/settings/approval-mode'
const toggle = (page) => page.getByRole('switch', { name: '全局自动审批' })
const writes = (requests) =>
  requests.filter((r) => r.method() === 'PUT' && new URL(r.url()).pathname === path)

test(
  'Approval setting · confirm first, preserve outstanding decisions and restore session policy',
  { timeout: 60000 },
  async (t) => {
    const { page, h, visit, requests, button, errors, shot } = await openLive(t, {})
    const id = await createSession(h, 'approval-mode')
    const { taskId } = await createTask(h, id, 'approval-mode')
    const pending = (key) =>
      h.ctx.screwApprovals.request({
        taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: key,
        risk: 'passive',
        summary: '核对资料目录 ' + key,
        details: {},
      })
    const before = pending('before')
    const control = toggle(page)
    const current = () => h.ctx.screwApprovals.get(before.id)
    await visit('settings/models')
    await expect(control).toBeEnabled()
    await expect(control).not.toBeChecked()
    await shot('approval-settings')
    await control.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('当前待审批 · 1 项')
    await expect(dialog).toContainText('立即通过')
    await button('取消').click()
    assert.equal(current().status, 'pending')
    assert.equal(writes(requests).length, 0)
    await control.click()
    await button('确认开启').click()
    await expect(control).toBeChecked()
    assert.equal(current().status, 'approved')
    assert.equal(current().decidedBy, 'settings-auto-approve')
    assert.equal(pending('next').status, 'approved')
    await page.reload()
    await expect(control).toBeChecked()
    await visit('reviews/' + before.id)
    await expect(page.locator('.resolution')).toContainText('全局自动审批')
    await visit('settings/defaults')
    await expect(control).toBeChecked()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(control).toBeInViewport()
    await shot('approval-phone')
    await control.click()
    await expect(control).not.toBeChecked()
    await expect(control).toBeEnabled()
    assert.equal((await h.api(path)).body.autoApprove, false)
    assert.equal(current().status, 'approved')
    assert.equal(pending('after').status, 'pending')
    assert.deepEqual(
      writes(requests).map((r) => r.postDataJSON()),
      [{ autoApprove: true }, { autoApprove: false }],
    )
    for (const r of writes(requests)) {
      assert.equal(new URL(r.url()).search, '')
      assert.equal(r.headers()['if-match'], undefined)
      assert.equal(r.headers()['idempotency-key'], undefined)
    }
    assert.deepEqual(errors, [])
  },
)

test(
  'Approval setting · recover from GET error and reconcile an ambiguous PUT without automatic retries',
  { timeout: 55000 },
  async (t) => {
    const { page, visit, requests, button, errors, h } = await openLive(t, {})
    const control = toggle(page)
    const card = page.locator('.approval-mode')
    await page.route('**' + path, (r) =>
      r.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '服务暂不可用' } }),
    )
    await visit('settings')
    await expect(card.getByRole('alert')).toContainText('无法读取')
    await expect(control).toHaveCount(0)
    await page.unroute('**' + path)
    await card.getByRole('button', { name: '重试' }).click()
    await expect(control).toBeEnabled()
    await page.route(
      '**' + path,
      async (route) => {
        if (route.request().method() !== 'PUT') return route.continue()
        await route.fetch()
        await route.abort()
      },
      { times: 1 },
    )
    await control.click()
    await button('确认开启').click()
    await expect(card.getByRole('alert')).toContainText('未收到保存确认')
    await expect(control).toBeChecked()
    assert.equal(writes(requests).length, 1)
    assert.equal((await h.api(path)).body.autoApprove, true)
    // The server response determines the displayed state even if it differs from the intent.
    await page.route('**' + path, (route) => route.fulfill({ json: { autoApprove: true } }), {
      times: 1,
    })
    await control.click()
    await expect.poll(() => writes(requests).length).toBe(2)
    await expect(control).toBeEnabled()
    await expect(control).toBeChecked()
    await expect(card.getByRole('alert')).toHaveCount(0)
    assert.deepEqual(errors, [])
  },
)
