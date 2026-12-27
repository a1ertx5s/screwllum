import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import { createSession, createTask } from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

async function workspace(t) {
  const run = await openLive(t, {})
  const { page, button, errors, requests } = run
  const failures = []
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/api/'))
      failures.push([r.status(), new URL(r.url()).pathname])
  })
  async function submit(title, method, suffix) {
    const [r] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === method && r.url().endsWith(suffix)),
      button(title).click(),
    ])
    const headers = r.request().headers()
    if (!r.ok()) assert.fail([r.status(), suffix, (await r.json()).message].join(' '))
    assert.ok(headers['idempotency-key'])
    if (method !== 'POST' || suffix.includes('/settings/') || suffix.endsWith('/restore'))
      assert.match(headers['if-match'], /^"[1-9]\d*"$/)
    return r.json()
  }
  async function download(name) {
    const [f] = await Promise.all([page.waitForEvent('download'), button(name).click()])
    return readFile(await f.path(), 'utf8')
  }
  function check() {
    assert.deepEqual(failures, [])
    assert.deepEqual(errors, [])
    assert.equal(requests.filter((r) => new URL(r.url()).pathname === '/api/events').length, 1)
  }
  return { ...run, check, submit, download, dialog: page.getByRole('dialog') }
}

test(
  'Complete · workbench, read receipts, session management, bindings and notes',
  { timeout: 90000 },
  async (t) => {
    const { page, h, visit, label, button, check, submit, dialog } = await workspace(t)
    const sid = await createSession(h, 'complete')
    const { taskId } = await createTask(h, sid, 'complete')
    const file = h.ctx.screwArtifacts.upload(sid, '资料.txt', 'text/plain', Buffer.from('整理文档'))
    h.ctx.screwApprovals.request({
      taskId,
      intentId: null,
      capability: 'http_probe',
      actionDigest: 'complete',
      risk: 'passive',
      summary: '核对交接目录',
      details: {},
    })
    await visit('dash')
    await expect(page.locator('.todos')).toContainText('核对交接目录')
    await button('通知').click()
    const receipt = await submit('全部标为已读', 'POST', '/notifications/read')
    assert.equal(receipt.unreadCount, 0)
    await expect(dialog).toContainText('0 条未读')
    await button('关闭').click()
    await expect(page.locator('.todos')).toContainText('核对交接目录')
    await page.keyboard.press('Control+k')
    await dialog.getByRole('textbox').fill(taskId)
    await dialog
      .locator('a[href="#/tasks/' + taskId + '"]')
      .first()
      .click()
    await button('添加备注').click()
    await expect(button('保存备注')).toBeDisabled()
    await label('任务备注').fill('交接材料已核对')
    const note = await submit('保存备注', 'POST', '/tasks/' + taskId + '/notes')
    assert.equal(note.kind, 'note')
    await expect(page.locator('.feed').first()).toContainText('交接材料已核对')
    await visit('sessions/' + sid)
    const path = '/sessions/' + sid
    await button('管理会话').click()
    await button('重命名会话').click()
    await label('会话名称').fill('交接摘要')
    assert.equal((await submit('保存名称', 'PATCH', path)).title, '交接摘要')
    await expect(dialog).toHaveCount(0)
    await button('管理会话').click()
    assert.equal((await submit('置顶会话', 'PATCH', path)).pinned, true)
    await expect(dialog).toHaveCount(0)
    await page.locator('.room-context').getByRole('button', { name: '附件', exact: true }).click()
    await button('管理引用').click()
    await dialog.getByRole('checkbox').first().check()
    const bind = path + '/attachments/' + file.id + '/tasks'
    assert.deepEqual((await submit('保存引用', 'PUT', bind)).taskIds, [taskId])
    await expect(dialog).toHaveCount(0)
    await button('管理引用').click()
    await button('清空引用').click()
    assert.deepEqual((await submit('保存引用', 'PUT', bind)).taskIds, [])
    await expect(dialog).toHaveCount(0)
    await button('管理会话').click()
    await button('归档会话').click()
    assert.equal((await submit('确认归档', 'PATCH', path)).state, 'archived')
    await expect(dialog).toHaveCount(0)
    await button('管理会话').click()
    assert.equal((await submit('恢复会话', 'PATCH', path)).state, 'open')
    await expect(dialog).toHaveCount(0)
    check()
  },
)

test('Complete · engagement history and knowledge lifecycle', { timeout: 90000 }, async (t) => {
  const { h, page, button, label, visit, submit, download, dialog, check, shot } = await workspace(t)
  const sid = await createSession(h, 'complete-doc')
  const { taskId, engagementId } = await createTask(h, sid, 'complete-doc')
  const e = h.ctx.screwEvidence.store({
    taskId,
    content: '清单',
    mediaType: 'text/plain',
    metadata: { title: '资料目录', fileName: '目录.txt' },
  })
  const path = '/engagements/' + engagementId
  await visit('access')
  await page.locator('.grants-list .record').first().click()
  await button('编辑授权').click()
  await label('负责人').fill('资料组')
  assert.equal((await submit('保存新版本', 'PUT', path)).version, 2)
  await expect(dialog.locator('.versions')).toContainText('v2')
  await button('停用授权').click()
  assert.equal((await submit('确认停用', 'PUT', path + '/enabled')).status, 'disabled')
  await button('恢复授权').click()
  assert.equal((await submit('确认恢复', 'PUT', path + '/enabled')).usable, true)
  await expect(dialog.locator('.versions')).toContainText('v4')
  await shot('complete-access')
  await visit('wiki/import')
  await label('选择 Markdown 文件').setInputFiles({
    name: 'handover.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# 交接目录\n\n**第一版**'),
  })
  await expect(label('文档标题')).toHaveValue('交接目录')
  await expect(button('保存文档')).toBeDisabled()
  await dialog.getByRole('button', { name: '新建分类' }).click()
  await label('分类名称').fill('交付材料')
  const c = await submit('创建分类', 'POST', '/knowledge/categories')
  await expect(page.getByLabel('文档分类')).toHaveValue(c.categoryId)
  const doc = await submit('保存文档', 'POST', '/knowledge/documents')
  const base = '/knowledge/documents/' + doc.documentId
  await expect(page.locator('.wiki-reader')).toContainText('第一版')
  await expect(button('引用到任务')).toHaveCount(0)
  assert.equal((await submit('收藏 交接目录', 'PUT', base + '/bookmark')).starred, true)
  await expect(button('取消收藏 交接目录')).toBeVisible()
  await button('编辑文档').click()
  await label('Markdown 正文').fill('第二版')
  assert.equal((await submit('保存新修订', 'PUT', base)).current.revision, 2)
  await expect(page.locator('.wiki-reader')).toContainText('第二版')
  const revision = page.waitForResponse((r) => r.url().endsWith(base + '/revisions/1'))
  await label('修订历史').selectOption('1')
  assert.equal((await revision).status(), 200)
  await expect(page.locator('.wiki-body')).toContainText('第一版')
  assert.match(await download('导出 Markdown'), /第一版/)
  await button('恢复此版本').click()
  assert.equal((await submit('确认恢复', 'POST', base + '/revisions/1/restore')).current.revision, 3)
  await expect(label('修订历史')).toHaveValue('3')
  await button('归档文档').click()
  assert.equal((await submit('确认归档', 'PUT', base + '/archive')).archived, true)
  await expect(dialog).toHaveCount(0)
  await button('恢复文档').click()
  assert.equal((await submit('确认恢复', 'PUT', base + '/archive')).archived, false)
  await expect(dialog).toHaveCount(0)
  await visit('library/' + e.id)
  await dialog.getByRole('link', { name: '整理为知识' }).click()
  await expect(page.getByLabel('文档分类')).toHaveValue(c.categoryId)
  assert.deepEqual((await submit('保存文档', 'POST', '/knowledge/documents')).current.sources, [
    { type: 'evidence', id: e.id, taskId },
  ])
  await expect(page.locator('.wiki-reader')).toContainText(e.id)
  await visit('wiki?tab=star')
  await expect(page.locator('.wiki-doc')).toHaveCount(1)
  await shot('complete-wiki')
  check()
})

test(
  'Complete · provider, assignments, defaults, preferences, export and reset',
  { timeout: 90000 },
  async (t) => {
    const { page, h, button, visit, label, submit, dialog, download, check, shot } = await workspace(t)
    const before = (await h.api('/api/settings')).body
    const base = '/settings/providers'
    await visit('settings/providers')
    await button('添加服务商').click()
    await label('服务商名称').fill('资料整理')
    await label('基础地址').fill('https://models.example.test/v1')
    await label('模型名称').fill('文档摘要')
    await label('远端标识').fill('example')
    await button('校验并继续').click()
    const added = await submit('确认应用', 'POST', base)
    const provider = added.providers.find((p) => p.name === '资料整理')
    const path = base + '/' + provider.providerId
    assert.equal(provider.models[0].modelId, 'example')
    const key = provider.providerId + '/' + provider.models[0].modelId
    await page
      .locator('.provider-card')
      .filter({ hasText: '资料整理' })
      .getByRole('button', { name: '编辑服务商' })
      .click()
    await label('服务商名称').fill('资料核对')
    await button('校验并继续').click()
    await submit('确认应用', 'PUT', path)
    await expect(page.locator('main')).toContainText('资料核对')
    await visit('settings/models')
    await label('统一模型 模型').selectOption(key)
    await label('统一模型 温度').fill('0.31')
    await button('保存模型分配').click()
    const allocation = await submit('确认应用', 'PUT', '/settings/allocation')
    for (const role of ['pi', 'planner', 'worker']) {
      assert.equal(allocation.allocation.assignment[role], key)
      assert.equal(allocation.allocation.options[role].temperature, 0.31)
    }
    await expect(dialog).toHaveCount(0)
    const options = (await h.api('/api/tasks/create-options')).body
    assert.equal(options.defaults.models.pi, provider.models[0].modelId)
    await visit('settings/providers')
    await button('移除服务商 资料核对').click()
    await expect(dialog.getByRole('combobox')).toHaveCount(4)
    await expect(button('确认应用')).toBeDisabled()
    for (const select of await dialog.getByRole('combobox').all())
      await select.selectOption(before.allocation.assignment.shared)
    await shot('complete-settings')
    const removed = await submit('确认应用', 'POST', path + '/remove')
    assert.deepEqual(removed.allocation.assignment, before.allocation.assignment)
    await expect(dialog).toHaveCount(0)
    await visit('settings/defaults')
    await label('并行上限').fill('5')
    assert.equal((await submit('保存默认预算', 'PUT', '/settings/defaults')).defaults.workers, 5)
    await visit('settings/interface')
    await page.getByLabel('启动页').selectOption('wiki')
    const saved = await submit('保存偏好', 'PUT', '/settings/preferences')
    assert.equal(saved.preferences.start, 'wiki')
    await visit('settings/data')
    assert.deepEqual(JSON.parse(await download('导出设置')), saved)
    await button('恢复初始设置').click()
    const reset = await submit('确认应用', 'POST', '/settings/reset')
    assert.deepEqual(reset.defaults, before.defaults)
    assert.deepEqual(reset.providers, before.providers)
    await expect(dialog).toHaveCount(0)
    check()
  },
)

test(
  'Complete · batch read across cursors respects preferences and keeps all todos',
  { timeout: 60000 },
  async (t) => {
    const { page, h, visit, button, dialog, submit, requests, check } = await workspace(t)
    const sid = await createSession(h, 'receipts')
    const { taskId } = await createTask(h, sid, 'receipts')
    for (let i = 0; i < 101; i++)
      h.ctx.screwApprovals.request({
        taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'notification-' + i,
        risk: 'passive',
        summary: '目录 ' + i,
        details: {},
      })
    await visit('settings/notifications')
    const toggle = page.getByRole('switch', { name: '在通知中心显示审批提醒' })
    await toggle.click()
    const changed = await submit('保存偏好', 'PUT', '/settings/preferences')
    assert.equal(changed.preferences.notifyReview, false)
    await expect(page.locator('.saved')).toBeVisible()
    await expect(page.locator('.bell i')).toHaveCount(0)
    await button('通知').click()
    await expect(dialog).toContainText('暂无通知')
    await button('关闭').click()
    await toggle.click()
    assert.equal(
      (await submit('保存偏好', 'PUT', '/settings/preferences')).preferences.notifyReview,
      true,
    )
    await visit('dash')
    await expect(page.locator('.todos .list-row[href^="#/reviews/"]')).toHaveCount(101)
    await expect(page.locator('.todos .list-row[href^="#/access/"]')).toHaveCount(1)
    await button('通知').click()
    await expect(dialog).toContainText('101 条未读')
    await button('只看未读').click()
    await dialog.getByRole('button', { name: '下一页' }).click()
    await expect(dialog).toContainText('第 2 页')
    await button('全部标为已读').click()
    await expect(dialog).toContainText('0 条未读')
    await expect(dialog).toContainText('暂无未读通知')
    const posts = requests.filter((r) => r.url().endsWith('/notifications/read'))
    assert.deepEqual(
      posts.map((r) => r.postDataJSON().notificationIds.length),
      [100, 1],
    )
    assert.equal(new Set(posts.flatMap((r) => r.postDataJSON().notificationIds)).size, 101)
    assert.equal((await h.api('/api/notifications')).body.unreadCount, 0)
    await button('关闭').click()
    await expect(page.locator('.todos .list-row[href^="#/reviews/"]')).toHaveCount(101)
    await expect(page.locator('.todos .list-row[href^="#/access/"]')).toHaveCount(1)
    check()
  },
)
