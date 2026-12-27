import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import { seedLegacyModels } from './live-harness.mjs'
import { startWebServer } from '../../apps/server/dist/src/index.js'

test(
  'Batch B · create two drafts, reuse a file and reconcile a lost response',
  { timeout: 100000 },
  async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'screwllum-ui-create-'))
    seedLegacyModels(home)
    const server = await startWebServer({ home, port: 0, host: '127.0.0.1' })
    let vite, browser, page
    try {
      process.env.VITE_API_BASE = server.url + '/api'
      vite = await createServer({
        mode: 'live',
        server: { host: '127.0.0.1', port: 0, open: false, hmr: false },
        logLevel: 'error',
        cacheDir: join(home, 'vite'),
      })
      await vite.listen()
      const url = vite.resolvedUrls.local[0]
      browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' })
      const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
      page = await context.newPage()
      const errors = [],
        requests = [],
        writes = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
      })
      page.on('request', (req) => {
        const { pathname } = new URL(req.url())
        if (!pathname.startsWith('/api/')) return
        requests.push(req.method() + ' ' + pathname)
        if (req.method() !== 'GET') writes.push(req)
      })
      const main = page.getByRole('main')
      const button = (name) => page.getByRole('button', { name, exact: true })
      const link = (name) => page.getByRole('link', { name, exact: true })
      const dialog = page.getByRole('dialog')
      const label = (name) => page.getByLabel(name, { exact: true })
      const shot = async (name) => {
        if (process.env.LIVE_SHOTS)
          await page.screenshot({
            path: join(process.env.LIVE_SHOTS, name + '.png'),
            animations: 'disabled',
            fullPage: true,
          })
      }
      const noOverflow = async () =>
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const read = async (path) => {
        const res = await fetch(server.url + '/api' + path)
        assert.equal(res.status, 200)
        return res.json()
      }
      const response = (path) =>
        page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api' + path))
      const chooseFile = async (name, text) =>
        label('选择本地文件').setInputFiles({
          name,
          mimeType: 'text/markdown',
          buffer: Buffer.from(text),
        })
      const task = async (name) => {
        await label('任务名称').fill(name)
        await label('任务目标').fill('  整理资料目录  ')
        await expect(label('业务授权')).not.toHaveValue('')
      }
      const review = async () => {
        await button('核对并创建任务').click()
        await expect(page.getByRole('dialog', { name: '确认创建任务' })).toBeVisible()
      }
      page.setDefaultTimeout(7000)
      await page.goto(url + '#/sessions')
      await button('新建会话').click()
      await label('会话名称').fill('资料核对')
      await main.locator('.session-policy summary').click()
      await label('任务轮次上限').fill('20')
      await label('可追加次数').fill('0')
      const sessionResponse = response('/sessions')
      await button('创建会话').click()
      const room = await (await sessionResponse).json()
      const sid = room.sessionId
      assert.equal(room.approvalMode, 'human')
      assert.equal(room.loopMode, 'single')
      assert.deepEqual(room.budgetEnvelope, { maxTotalTurns: 20, maxTotalToolCalls: 240, maxTopups: 0 })
      await button('设置').click()
      await expect(main).toContainText('20 轮')
      await button('附件').click()
      assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), false)
      await chooseFile('空文件.md', '')
      await expect(main).toContainText('文件不能为空')
      assert.equal(writes.length, 1)
      const files = '/sessions/' + sid + '/attachments'
      const fileResponse = response(files)
      await chooseFile('归档清单.md', '# 仅用于资料复核')
      const file = await (await fileResponse).json()
      await expect(main).toContainText('会话附件 · 1')
      await main.getByRole('button', { name: /归档清单/ }).click()
      await expect(dialog).toContainText('尚未对预览文本脱敏')
      assert(!requests.some((x) => x.endsWith('/preview')))
      await button('确认无敏感内容，加载预览').click()
      await expect(dialog).toContainText('仅用于资料复核')
      await button('关闭').click()
      await link('新建任务').click()
      await button('登记新授权').click()
      await label('授权名称').fill('文档组内部授权')
      await label('负责人').fill('文档组')
      await label('工作范围').fill('仅已归档资料')
      await label('截止日').fill('2099-12-31')
      const authResponse = response('/engagements')
      await button('登记授权').click()
      const grant = await (await authResponse).json()
      assert.equal(grant.usable, true)
      await expect(label('业务授权')).toHaveValue(grant.engagementId)
      await task('第一份资料')
      await expect(label('执行轮次')).toHaveAttribute('max', '20')
      await label('执行轮次').fill('21')
      await button('核对并创建任务').click()
      await expect(dialog).toHaveCount(0)
      await label('执行轮次').fill('18')
      await page.getByRole('checkbox', { name: '归档清单.md' }).check()
      await expect(page.getByRole('combobox', { name: /模型/ })).toHaveCount(0)
      await shot('create')
      await review()
      const oneResponse = response('/tasks')
      await button('创建任务').click()
      const one = await (await oneResponse).json()
      await expect(main).toContainText('已保存为草稿')
      await expect(button('开始任务')).toBeEnabled()
      await button('会话附件').click()
      await expect(dialog).toContainText('归档清单.md')
      await button('关闭').click()
      assert.equal(one.config.budget.turns, 18)
      assert.deepEqual(one.attachmentIds, [file.attachmentId])
      assert.deepEqual(one.sessionPolicy.budgetEnvelope, room.budgetEnvelope)
      await shot('task')
      t.diagnostic(
        'Created a session, uploaded and previewed a file, registered a grant and created a budgeted draft',
      )
      const observer = await context.newPage()
      await observer.goto(url + '#/dash')
      await expect(observer.getByRole('button', { name: '实时连接' })).toHaveAttribute(
        'title',
        '实时在线',
      )
      await expect(observer.getByRole('main')).toContainText('第一份资料')
      await main.locator('.strip a').first().click()
      await link('新建任务').click()
      await task('第二份资料')
      await page.getByRole('checkbox', { name: '归档清单.md' }).check()
      await review()
      // Commit on the real server first. Only drop delivery to the browser.
      let second
      await page.route(
        '**/api/tasks',
        async (route) => {
          const res = await route.fetch()
          assert.equal(res.status(), 201)
          second = await res.json()
          await route.abort('failed')
        },
        { times: 1 },
      )
      await button('创建任务').click()
      await expect(dialog).toContainText('未收到创建回执')
      await page.reload()
      await button('核对创建结果').click()
      await expect(page).toHaveURL(url + '#/tasks/' + second.task.taskId)
      await expect(main).toContainText('已保存为草稿')
      await expect(observer.getByRole('main')).toContainText('第二份资料')
      await observer.close()
      assert.equal((await read('/tasks')).total, 2)
      const detail = await read('/sessions/' + sid)
      assert.equal(detail.session.activeTaskId, second.task.taskId)
      assert.equal(detail.attachmentCount, 1)
      assert.deepEqual((await read(files)).items[0].taskIds, [one.task.taskId, second.task.taskId])
      await main.locator('.strip a').first().click()
      await button('附件').click()
      await expect(main).toContainText('已引用至 2 个任务')
      await label('按引用任务筛选').selectOption(one.task.taskId)
      await label('搜索附件').fill('归档')
      await expect(main).toContainText('归档清单.md')
      await shot('room')
      await page.setViewportSize({ width: 390, height: 844 })
      await noOverflow()
      await shot('room-mobile')
      await page.setViewportSize({ width: 1440, height: 960 })
      t.diagnostic(
        'Dropped receipt recovered with TSK-04 across reload, shared file, activeTaskId and SSE dashboard verified',
      )
      await link('任务中心').click()
      await expect(main.locator('.task-entry')).toHaveCount(2)
      await button('筛选').click()
      await label('按会话筛选').selectOption(sid)
      await label('按授权筛选').selectOption(grant.engagementId)
      await label('待审批筛选').selectOption('false')
      await label('排序').selectOption('name_asc')
      await label('搜索任务、会话、编号、类型或授权').fill('第二')
      await expect(main.locator('.task-entry')).toHaveCount(1)
      await expect(main.locator('.task-entry')).toContainText('第二份资料')
      await button('重置').click()
      await expect(main.locator('.task-entry')).toHaveCount(2)
      await button('按会话').click()
      await expect(main.locator('.task-group')).toContainText('2 个任务')
      await shot('tasks')
      await page.setViewportSize({ width: 390, height: 844 })
      await noOverflow()
      await shot('tasks-mobile')
      await page.setViewportSize({ width: 1440, height: 960 })
      await link('新建任务').click()
      await task('单独的草稿')
      await expect(page.getByRole('combobox', { name: '所属会话' })).toHaveValue('')
      await shot('drawer')
      await review()
      await button('创建任务').click()
      await expect(main).toContainText('已保存为草稿')
      assert.equal((await read('/sessions')).total, 2)
      const payloads = writes
        .filter((req) => req.url().endsWith('/api/tasks'))
        .map((req) => req.postDataJSON())
      assert.equal(payloads.length, 3)
      assert.deepEqual(payloads[0].overrides, { budget: { turns: 18 } })
      assert.equal(payloads[0].objective, '整理资料目录')
      assert.equal(payloads[1].overrides, undefined)
      assert.equal(payloads[2].sessionId, null)
      assert.deepEqual(payloads[2].attachmentIds, [])
      for (const req of writes) {
        if (req.url().endsWith('/api/tasks')) {
          assert.equal(req.headers()['idempotency-key'], undefined)
          assert(!/localPaths|sourceMessageId|models|parameters/.test(req.postData()))
        } else assert(req.headers()['idempotency-key'])
      }
      for (const op of [
        'POST /sessions',
        'GET /sessions/' + sid,
        'GET ' + files,
        'POST ' + files,
        'GET ' + files + '/' + file.attachmentId + '/preview',
        'POST /engagements',
        'GET /tasks',
        'GET /tasks/create-options',
        'POST /tasks',
        'GET /task-requests/' + second.clientRequestId,
        'GET /tasks/' + one.task.taskId,
      ]) {
        assert(requests.includes(op.replace(' ', ' /api')), op)
      }
      assert.equal(writes.length, 6)
      assert.deepEqual(errors, [])
      t.diagnostic(
        'All 11 Batch B operations, lists, filters, grouped view, implicit session and MVP request bodies verified',
      )
      // Additional independent fixtures exercise server-side paging. The browser
      // must preserve one whole session in the grouped view.
      for (let i = 0; i < 9; i++) {
        const r = await fetch(server.url + '/api/tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...payloads[1],
            attachmentIds: [],
            clientRequestId: crypto.randomUUID(),
            name: '翻页核对 ' + i,
          }),
        })
        assert.equal(r.status, 201)
        await r.json()
      }
      await page.goto(url + '#/tasks')
      await expect(main.locator('.task-entry')).toHaveCount(8)
      await button('下一页').click()
      await expect(main.locator('.task-entry')).toHaveCount(4)
      await label('搜索任务、会话、编号、类型或授权').fill('第一份')
      await expect(main.locator('.task-entry')).toHaveCount(1)
      await expect(main.locator('.catalog-foot')).toContainText('1 / 1')
      await label('搜索任务、会话、编号、类型或授权').fill('')
      await expect(main.locator('.task-entry')).toHaveCount(8)
      await button('按会话').click()
      await expect(main.locator('.task-group')).toHaveCount(2)
      await expect(main.locator('.task-entry')).toHaveCount(12)
      await expect(main.locator('.task-group').filter({ hasText: '资料核对' })).toContainText(
        '11 个任务',
      )
      await page.goto(url + '#/sessions/' + sid)
      await button('附件').click()
      // Simulate a lossy transport, but let the API handle the entire upload twice.
      await page.route(
        '**/api' + files,
        async (route) => {
          const r = await route.fetch()
          assert.equal(r.status(), 201)
          await route.abort('failed')
        },
        { times: 1 },
      )
      await chooseFile('预览检查.md', 'password=FAKE_PLACEHOLDER')
      await button('重试上传').click()
      await expect(button('重试上传')).toHaveCount(0)
      await expect(main).toContainText('会话附件 · 2')
      assert.equal((await read(files)).total, 2)
      const uploads = writes.filter((req) => req.url().endsWith(files))
      assert.equal(uploads.length, 3)
      assert.equal(uploads[1].headers()['idempotency-key'], uploads[2].headers()['idempotency-key'])
      await main.getByRole('button', { name: /预览检查/ }).click()
      await button('确认无敏感内容，加载预览').click()
      await expect(dialog).toContainText('已隐藏预览内容')
      await expect(dialog).not.toContainText('FAKE_PLACEHOLDER')
      await button('关闭').click()
      await link('新建任务').click()
      await task('保留这份填写')
      await review()
      // Send a stale version to the API. Its real 409 must keep the form editable.
      await page.route(
        '**/api/tasks',
        (route) =>
          route.continue({
            postData: JSON.stringify({ ...route.request().postDataJSON(), defaultsVersion: 99999 }),
          }),
        { times: 1 },
      )
      await button('创建任务').click()
      await expect(main).toContainText('创建选项已更新')
      await expect(label('任务名称')).toHaveValue('保留这份填写')
      await review()
      // This time the server never receives the write. A missing status must not
      // trigger a second POST or clear the request identifier.
      await page.route('**/api/tasks', (route) => route.abort('failed'), { times: 1 })
      await button('创建任务').click()
      await expect(dialog).toContainText('未收到创建回执')
      const sent = writes.length
      await button('核对创建结果').click()
      await expect(dialog).toContainText('暂无创建记录')
      assert.equal(writes.length, sent)
      assert.equal((await read('/tasks')).total, 12)
      assert.equal(errors.length, 2)
      assert(errors[0].endsWith('/api/tasks') && errors[0].startsWith('409 '))
      assert(errors[1].includes('/api/task-requests/') && errors[1].startsWith('404 '))
      t.diagnostic(
        'Paging, complete groups, upload replay, preview suppression, stale options and missing creation status passed',
      )
    } catch (err) {
      if (page) {
        t.diagnostic((await page.locator('body').innerText()).slice(-1500))
        if (process.env.LIVE_SHOTS)
          await page.screenshot({ path: join(process.env.LIVE_SHOTS, 'error.png') })
      }
      throw err
    } finally {
      await browser?.close()
      await vite?.close()
      await server.close()
      rmSync(home, { recursive: true, force: true })
    }
  },
)
