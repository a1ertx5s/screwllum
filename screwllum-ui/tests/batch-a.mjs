// Run after the root build. The real Web profile and browser both use local, disposable state.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { startWebServer } from '../../apps/server/dist/src/index.js'

function seed(ctx, home) {
  const make = (title) =>
    ctx.screwChatSessions.createSession({
      title,
      approvalMode: 'human',
      loopMode: 'single',
      budgetEnvelope: { maxTotalTurns: 45, maxTotalToolCalls: 240, maxTopups: 2 },
    })
  for (let i = 1; i <= 21; i++) make('归档核对 ' + i)
  const room = make('交接记录 Alpha')
  ctx.screwStore.database.prepare('UPDATE chat_sessions SET pinned = 1 WHERE id = ?').run(room.id)
  ctx.screwChatSessions.archiveSession(make('历史会话 Beta').id)
  const grant = ctx.screwEngagement.createEngagement({
    name: '本地资料',
    authorizationRef: 'test',
    allow: [{ kind: 'host', value: 'localhost' }],
    allowedRisks: ['passive'],
    autoApproveRisks: [],
    allowedCapabilities: ['http_probe'],
  })
  const { task } = ctx.screwEngagement.createTask({
    engagementId: grant.id,
    title: '文档核对',
    goals: [{ text: '查看资料' }],
  })
  ctx.screwChatSessions.bindEngagement(room.id, grant.id)
  ctx.screwChatSessions.bindTask(room.id, grant.id, task.id, task.title)
  ctx.screwApprovals.request({
    taskId: task.id,
    intentId: null,
    capability: 'http_probe',
    actionDigest: 'test',
    risk: 'passive',
    summary: '资料待确认',
    details: {},
  })
  mkdirSync(join(home, 'pi'), { recursive: true })
  writeFileSync(
    join(home, 'pi', 'models.json'),
    JSON.stringify({
      providers: {
        'local-test': {
          baseUrl: 'http://127.0.0.1:3425/v1',
          api: 'openai-completions',
          models: [{ id: 'local/v1', name: '本地示例模型' }],
        },
      },
    }),
  )
  // A has no write routes. Publish via the test runtime so the real SQLite-backed SSE
  // stream, rather than a mocked network response, triggers the refresh.
  const [session] = ctx.screwWorkspace.listSessions({ query: room.id }).items
  ctx.screwEvents.append({ type: 'session.updated', sessionId: room.id, payload: session })
  return task.id
}

test('Batch A · real server + Vite + browser', { timeout: 60000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'screwllum-ui-live-'))
  const service = await startWebServer({ home, port: 0, host: '127.0.0.1' })
  const base = service.url + '/api'
  let ui, browser
  try {
    process.env.VITE_API_BASE = base
    ui = await createServer({
      mode: 'live',
      server: { host: '127.0.0.1', port: 0, open: false, hmr: false },
      logLevel: 'error',
      cacheDir: join(home, 'vite'),
    })
    await ui.listen()
    const url = ui.resolvedUrls.local[0]
    browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' })
    const page = await browser.newPage({ viewport: { width: 1360, height: 860 } })
    const requests = [],
      errors = []
    const actions = (name) => page.getByRole('button', { name, exact: true })
    const close = () => page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
    const main = page.getByRole('main')
    const visit = (path) => page.goto(url + '#/' + path)
    const shot = async (name) => {
      if (process.env.LIVE_SHOTS)
        await page.screenshot({
          animations: 'disabled',
          path: join(process.env.LIVE_SHOTS, name + '.png'),
        })
    }
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (req) => {
      const target = new URL(req.url())
      if (target.pathname.startsWith('/api/'))
        requests.push({ method: req.method(), path: target.pathname, query: target.searchParams })
    })
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
    })
    page.setDefaultTimeout(5500)
    const first = page.waitForResponse((r) => r.url().endsWith('/api/dashboard'))
    await visit('dash')
    const snapshot = await first
    await expect(actions('实时连接')).toHaveAttribute('title', '实时在线')
    await expect(main).toContainText('暂无任务')
    await expect(page.getByText('暂无会话', { exact: true }).first()).toBeVisible()
    assert.equal(requests.filter((r) => r.path === '/api/events').length, 1)
    assert.equal(
      requests.find((r) => r.path === '/api/events').query.get('after'),
      snapshot.headers()['x-event-cursor'],
    )
    assert.equal((await snapshot.json()).asOf, snapshot.headers()['x-synced-at'])
    assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), false)
    await expect(main.locator('.trend .tabs button:disabled')).toHaveCount(2)
    await expect(main.locator('.metrics a[aria-disabled="true"]')).toHaveCount(3)
    await shot('dashboard')
    await visit('settings/providers')
    await expect(main).toContainText('尚未配置模型')
    await expect(main).not.toContainText('unconfigured')
    await visit('settings/defaults')
    for (const [i, v] of ['3', '15', '70'].entries()) {
      await expect(main.locator('.fields-three input').nth(i)).toHaveValue(v)
      await expect(main.locator('.fields-three input').nth(i)).toBeDisabled()
    }
    await actions('通知').click()
    await expect(page.getByRole('dialog')).toContainText('暂无通知')
    await close()
    for (const route of ['access', 'library', 'issues', 'wiki', 'reports']) {
      await expect(page.locator('a[href="#/' + route + '"]')).toHaveCount(0)
      await visit(route + '/closed')
      await expect(page).toHaveURL(/#\/dash$/)
    }
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    t.diagnostic('Empty workspace, settings, notifications, cursor handshake and route gating passed')

    const taskId = seed(service.ctx, home)
    await expect(main).toContainText('文档核对')
    await expect(main.locator('.todos .badge')).toHaveText('1')
    await shot('populated')
    await actions('通知').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('1 条未读')
    await actions('只看未读').click()
    await expect(dialog).toContainText('1 条未读')
    await expect(dialog).not.toContainText('标为已读')
    assert(requests.some((r) => r.path === '/api/notifications' && r.query.get('unread') === 'true'))
    await shot('notification')
    await close()
    await visit('sessions')
    await expect(main.locator('.session-shell .room-center .chat')).toBeVisible()
    const rooms = main.locator('.room-links a')
    await expect(rooms).toHaveCount(20)
    await actions('下一页').click()
    await expect(rooms).toHaveCount(2)
    await actions('上一页').click()
    await expect(rooms.first()).toContainText('交接记录 Alpha')
    await page.getByLabel('置顶筛选').selectOption('false')
    await expect(main.getByText('共 21 个')).toBeVisible()
    await page.getByLabel('置顶筛选').selectOption('true')
    await expect(rooms).toHaveCount(1)
    await rooms.first().click()
    await expect(main).toContainText(taskId)
    await actions('设置').click()
    await expect(main).toContainText('45 轮')
    await shot('policy')
    await visit('sessions')
    await page.getByLabel('置顶筛选').selectOption('')
    await main.getByRole('button', { name: /^已归档/ }).click()
    await expect(rooms.first()).toContainText('历史会话 Beta')
    await actions('全部').click()
    await page.getByRole('searchbox').fill('alpha')
    await expect(rooms).toHaveCount(1)
    await expect(rooms.first()).toContainText('交接记录 Alpha')
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await actions('会话列表').click()
    await shot('sessions-narrow')
    await expect(main.getByRole('button', { name: '全部', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByRole('searchbox').fill('不存在的记录')
    await expect(main).toContainText('没有匹配的会话')
    await visit('settings/providers')
    await expect(main).toContainText('本地示例模型')
    await page.setViewportSize({ width: 1360, height: 860 })
    await shot('settings')
    await visit('settings/models')
    await expect(main).toContainText('本地示例模型')
    await expect(actions('保存模型分配')).toBeDisabled()
    await expect(main.locator('.model-grid select')).toHaveValue(/\//)
    await expect(main.locator('.settings-nav a')).toHaveCount(5)
    for (const tab of ['notifications', 'interface']) {
      await visit('settings/' + tab)
      await expect(main.locator('.settings-fields')).toHaveJSProperty('disabled', true)
      await expect(main.getByRole('switch').first()).toBeDisabled()
      await expect(main.locator('.settings-fields :enabled')).toHaveCount(0)
    }
    await visit('settings/data')
    await expect(page).toHaveURL(/#\/settings\/models$/)
    t.diagnostic(
      'Real SSE update, pending approval, paging, filters, multi-view settings and mobile passed',
    )

    // Send a single unknown cursor to the real backend, leave its response untouched.
    await page.route(
      '**/api/events?*',
      (route) => route.continue({ url: url + 'api/events?after=invalid-test-cursor' }),
      { times: 1 },
    )
    await page.reload()
    await actions('实时连接').click()
    await expect(dialog).toContainText('已重新读取快照')
    await expect(dialog).toContainText('实时在线')
    await close()
    await page.context().setOffline(true)
    await expect(actions('实时连接')).toHaveAttribute('title', '网络离线')
    await page.context().setOffline(false)
    await expect(actions('实时连接')).toHaveAttribute('title', '实时在线')
    await actions('实时连接').click()
    await expect(dialog).toContainText('已从断点接续')
    assert.deepEqual(errors, [])
    assert.deepEqual(
      [...new Set(requests.map((r) => r.method + ' ' + r.path))].sort(),
      [
        'dashboard',
        'tasks/create-options',
        'tasks/' + taskId,
        'tasks/' + taskId + '/execution',
        'events',
        'notifications',
        'sessions',
        'settings',
        'sessions/' + service.ctx.screwWorkspace.listSessions({ query: 'Alpha' }).items[0].sessionId,
        'sessions/' +
          service.ctx.screwWorkspace.listSessions({ query: 'Alpha' }).items[0].sessionId +
          '/messages',
        'sessions/' +
          service.ctx.screwWorkspace.listSessions({ query: 'Alpha' }).items[0].sessionId +
          '/attachments',
      ]
        .map((name) => 'GET /api/' + name)
        .sort(),
    )
    t.diagnostic('Unknown cursor reset, reconnect and GET-only allowlist passed')
  } finally {
    await browser?.close()
    await ui?.close()
    await service.close()
    rmSync(home, { recursive: true, force: true })
  }
})
