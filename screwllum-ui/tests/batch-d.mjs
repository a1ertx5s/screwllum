import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { createSession, createTask } from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

test(
  'Batch D · task commands, node history, approvals, contention and terminal state',
  { timeout: 100000 },
  async (t) => {
    const { h, page, requests, errors, visit, button, label, receipt, shot } = await openLive(t, {
      piScripts: [
        {
          role: 'planner',
          delayMs: 450,
          toolCalls: [
            {
              name: 'screw_add_intents',
              arguments: { intents: [{ summary: '核对归档目录', priority: 1, dedupeKey: 'archive' }] },
            },
          ],
        },
        { role: 'worker', toolCalls: [], summary: '资料已核对' },
        { role: 'planner', toolCalls: [] },
        { role: 'planner', delayMs: 1800, toolCalls: [] },
      ],
    })
    const sid = await createSession(h, 'exec-room')
    const { taskId } = await createTask(h, sid, 'exec-doc')
    const path = 'tasks/' + taskId
    const main = page.getByRole('main')
    const review = page.locator('.review-detail')
    const decision = async (title, suffix, code = 200) => {
      const done = receipt(suffix)
      await button(title).click()
      const res = await done
      assert.equal(res.status(), code, await res.text())
      const headers = res.request().headers()
      assert.match(headers['if-match'], /^"[0-9]+"$/)
      assert(headers['idempotency-key'])
      return res.json()
    }
    const approval = (name) =>
      h.ctx.screwApprovals.request({
        taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'fixture-' + name,
        risk: 'passive',
        summary: name,
        details: { title: name, initiator: 'Worker 01', scope: '已归档文档', preview: '示例文档目录' },
      }).id
    await visit('tasks')
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    await button('任务操作 · 文档站基线复核').click()
    await expect(button('开始')).toBeEnabled()
    await button('关闭').click()
    await visit(path)
    await button('更多任务操作').click()
    await expect(page.getByRole('dialog')).toContainText('可用 15 / 15')
    await expect(page.getByRole('dialog')).toContainText('可用 70 / 70')
    await button('关闭').click()
    await expect(button('暂停任务')).toHaveCount(0)
    // The first client snapshot has become stale before it reaches the service.
    await page.route(
      '**/api/tasks/*/start',
      (route) => route.continue({ headers: { ...route.request().headers(), 'if-match': '"999"' } }),
      { times: 1 },
    )
    const stale = await decision('开始任务', '/start', 412)
    assert.equal(stale.code, 'VERSION_CONFLICT')
    await expect(main).toContainText('版本已变化')
    const started = await decision('开始任务', '/start')
    assert.equal(started.status, 'active')
    await page.getByTitle('查看 Planner 执行对话').click()
    const dialog = page.getByRole('dialog')
    const log = dialog.getByRole('log')
    await expect(log).toContainText('开始规划')
    await expect(log).toContainText('新增 1 个意图')
    await expect(log).toContainText('新增 0 个意图')
    await expect(dialog.locator('textarea')).toHaveCount(0)
    await expect(log.locator('article')).toHaveCount(
      (await h.api('/api/' + path + '/nodes/node-planner/events')).body.total,
    )
    await shot('planner')
    await label('筛选轮次').selectOption('1')
    await label('搜索执行摘要').fill('新增 1')
    await expect(log.locator('article')).toHaveCount(1)
    await label('搜索执行摘要').fill('')
    await button('Worker 01').click()
    await expect(log).toContainText('核对归档目录')
    await shot('worker')
    await button('关闭').click()
    await expect(button('继续任务')).toBeEnabled()
    await shot('task')
    t.diagnostic(
      'TSK-06 / EXE-01,02 checked stale version, actions, allocated budget, history and live node records',
    )
    const aid = approval('复核归档')
    await expect(main).toContainText(aid)
    await main.getByRole('link', { name: '待审批 · ' + aid, exact: true }).click()
    await expect(review).toContainText('复核归档')
    await expect(review).toContainText('服务器时间')
    await page.getByPlaceholder('写下决定的理由', { exact: false }).fill('核对通过')
    await button('批准').click()
    await expect(dialog).toContainText('任务仍将保持暂停')
    const approved = await decision('确认批准', '/decision')
    assert.equal(approved.result.note, '核对通过')
    await expect(review).toContainText('已批准')
    await expect(review).toContainText('任务仍保持暂停')
    assert.equal((await h.api('/api/' + path)).body.task.status, 'paused')
    const other = approval('其他窗口处理')
    await visit('reviews/' + other)
    await expect(review).toContainText('其他窗口处理')
    await button('批准').click()
    await page.route(
      '**/api/approvals/*/decision',
      async (route) => {
        const result = await h.api('/api/approvals/' + other + '/decision', {
          method: 'POST',
          headers: { 'if-match': '"1"', 'idempotency-key': 'external' },
          json: { decision: 'denied', note: '外部决定' },
        })
        assert.equal(result.status, 200)
        await route.continue()
      },
      { times: 1 },
    )
    const conflict = await decision('确认批准', '/decision', 409)
    assert.equal(conflict.code, 'APPROVAL_CLOSED')
    await expect(dialog).toHaveCount(0)
    await expect(review).toContainText('外部决定')
    await expect(review).toContainText('已拒绝')
    const third = approval('复核封面')
    await visit('reviews/' + third)
    await expect(review).toContainText('复核封面')
    await button('拒绝').click()
    await page.route(
      '**/api/approvals/*/decision',
      (route) => route.continue({ headers: { ...route.request().headers(), 'if-match': '"999"' } }),
      { times: 1 },
    )
    await decision('确认拒绝', '/decision', 412)
    await expect(review).toContainText('审批版本已变化')
    await button('拒绝').click()
    assert.equal((await decision('确认拒绝', '/decision')).status, 'denied')
    await button('已拒绝').click()
    await expect(label('任务编号')).toHaveCount(0)
    await button('更多筛选').click()
    await label('任务编号').fill(taskId)
    await expect(button('已拒绝')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.queue a')).toHaveCount(2)
    await label('起始日').fill('2030-02-01')
    await label('截止日').fill('2030-01-01')
    await expect(main).toContainText('起始日不能晚于截止日')
    await button('清空筛选').click()
    await expect(button('更多筛选')).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.queue a')).toHaveCount(3)
    await shot('approvals')
    t.diagnostic(
      'APR-01..03 checked task filters, dates, deny/approve, 409 currentApproval and 412 re-confirm',
    )
    await visit(path)
    assert.equal((await decision('继续任务', '/resume')).status, 'active')
    assert.equal((await decision('暂停任务', '/pause')).status, 'paused')
    await button('更多任务操作').click()
    await button('提前结束').click()
    await page.getByLabel('结束原因（选填）').fill('归档结束')
    assert.equal((await decision('确认结束', '/end', 202)).status, 'closing')
    await expect(main).toContainText('归档结束')
    await expect(main).toContainText('结束于')
    await expect(button('继续任务')).toHaveCount(0)
    assert.equal((await h.api('/api/' + path)).body.task.status, 'cancelled')
    assert.equal(requests.filter((r) => new URL(r.url()).pathname === '/api/events').length, 1)
    assert.deepEqual(errors, [])
    t.diagnostic(
      'TSK-07..09 checked resume, manual pause, end receipt, final reason and a single shared SSE connection',
    )
  },
)

test(
  'Batch D · server expiry, notification navigation and paginated records',
  { timeout: 65000 },
  async (t) => {
    const { h, page, visit, button, errors, requests, shot } = await openLive(t, {})
    const sid = await createSession(h, 'pages-room')
    const { taskId } = await createTask(h, sid, 'pages-task')
    const make = (n) =>
      h.ctx.screwApprovals.request({
        taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'doc-' + n,
        risk: 'passive',
        summary: '归档记录',
        details: {
          title: '核对第 ' + n + ' 页',
          initiator: 'Worker 01',
          scope: '已归档文档',
          preview: '示例资料',
        },
      }).id
    // Seed public summaries before connecting. These callbacks never run a real worker.
    for (let i = 0; i < 11; i++) {
      h.ctx.screwWebM4.onPlannerStarted(taskId)
      h.ctx.screwWebM4.onPlannerFinished(taskId, i)
    }
    await visit('tasks/' + taskId + '?node=node-planner')
    const log = page.getByRole('dialog').getByRole('log')
    await expect(log.locator('article')).toHaveCount(20)
    await button('加载更多记录').click()
    await expect(log.locator('article')).toHaveCount(22)
    await expect(log).toContainText('新增 10 个意图')
    h.ctx.screwWebM4.onPlannerStarted(taskId)
    await expect(log.locator('article')).toHaveCount(23)
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('mobile-node')
    await button('关闭').click()
    await page.setViewportSize({ width: 1440, height: 960 })
    const id = make(0)
    // Only shorten the fixture deadline in this harness's disposable database.
    h.ctx.screwStore.database
      .prepare('UPDATE approvals SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() + 3200).toISOString(), id)
    await button('通知').click()
    await page
      .getByRole('dialog')
      .locator('a[href="#/reviews/' + id + '"]')
      .click()
    const review = page.locator('.review-detail')
    await expect(review).toContainText('剩余')
    await expect(review).toContainText('系统到期关闭', { timeout: 8000 })
    await expect(button('批准')).toHaveCount(0)
    for (let i = 1; i <= 21; i++) make(i)
    await button('待审批').click()
    await expect(page.locator('.queue a')).toHaveCount(20)
    await button('下一页').click()
    await expect(page.locator('.queue a')).toHaveCount(1)
    await button('上一页').click()
    await expect(page.locator('.queue a')).toHaveCount(20)
    for (const path of ['/api/approvals', '/nodes/node-planner/events']) {
      assert(
        requests.some(
          (r) => r.url().includes(path + '?') && new URL(r.url()).searchParams.has('cursor'),
        ),
      )
    }
    assert.deepEqual(errors, [])
  },
)
