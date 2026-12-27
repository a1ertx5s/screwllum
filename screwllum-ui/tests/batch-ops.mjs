import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { expect } from '@playwright/test'
import {
  createSession,
  createTask,
  dayOffset,
} from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

async function fits(page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('[role=dialog], .modal-body, main')].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
      ),
    )
    .toBe(true)
}
async function submit(page, button, path, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === 'PUT'),
    button.click(),
  ])
  const req = response.request()
  assert.equal(response.status(), status, await response.text())
  assert.match(req.headers()['if-match'], /^"[1-9][0-9]*"$/)
  assert(req.headers()['idempotency-key'])
  return { req, body: await response.json() }
}

test(
  'Ops · configure a draft and a paused task, verify conflicts and inheritance',
  { timeout: 65000 },
  async (t) => {
    const { h, page, visit, button, label, shot, requests, errors } = await openLive(t, {})
    // These models only exist in the disposable harness, no provider is called.
    const path = h.workspace.path('models.json')
    const providers = JSON.parse(await readFile(path, 'utf8'))
    Object.values(providers.providers)[0].models.push({ id: 'local-editor', name: '文档整理' })
    await writeFile(path, JSON.stringify(providers))
    const sid = await createSession(h, 'ops-config')
    const { taskId } = await createTask(h, sid, 'ops-config')
    const base = '/api/tasks/' + taskId
    h.ctx.screwStore.database
      .prepare(
        "UPDATE budget_accounts SET used_value = 5 WHERE scope_kind = 'task' AND scope_id = ? AND unit = 'turns'",
      )
      .run(taskId)
    const detail = (await h.api(base)).body
    const config = base + '/config'
    const save = button('保存任务配置')
    await visit('tasks')
    await button('任务操作 · 文档站基线复核').click()
    await page.getByRole('link', { name: '任务配置', exact: true }).click()
    await expect(label('执行轮次')).toHaveAttribute('min', '5')
    await label('执行轮次').fill('4')
    await expect(save).toBeDisabled()
    await label('执行轮次').fill('20')
    await label('并行上限').fill('4')
    await label('Worker 模型').selectOption('local-editor')
    await label('Pi Engine 温度').fill('1.1')
    await expect(save).toBeDisabled()
    await label('Pi Engine 温度').fill('0.55')
    await label('Planner 最大 Tokens').fill('8192')
    await shot('ops-config')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(page)
    await shot('ops-config-phone')
    const { req, body } = await submit(page, save, config)
    assert.equal(req.headers()['if-match'], '"' + detail.task.version + '"')
    const parameters = structuredClone(detail.config.parameters)
    parameters.pi.temperature = 0.55
    parameters.planner.maxTokens = 8192
    assert.deepEqual(req.postDataJSON(), {
      mode: 'custom',
      defaultsVersion: detail.config.defaultsVersion,
      overrides: { budget: { workers: 4, turns: 20 }, models: { worker: 'local-editor' }, parameters },
    })
    assert.equal(body.task.version, detail.task.version + 1)
    assert.equal(body.config.source, 'custom')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const execution = (await h.api(base + '/execution')).body
    assert.equal(execution.budget.usedTurns, 5)
    assert.equal(execution.budget.limits.turns, 20)
    await page.setViewportSize({ width: 1440, height: 960 })
    await button('任务配置').click()
    await expect(label('Worker 模型')).toHaveValue('local-editor')
    await label('执行轮次').fill('21')
    await page.route(
      '**' + config,
      (r) => r.continue({ headers: { ...r.request().headers(), 'if-match': '"999"' } }),
      { times: 1 },
    )
    await submit(page, save, config, 412)
    await expect(save).toBeDisabled()
    await button('放弃修改并重新载入').click()
    await expect(label('执行轮次')).toHaveValue('20')
    await button('关闭').click()
    h.ctx.screwEngagement.transitionTask(taskId, 'start', 'ops-test')
    h.ctx.screwEngagement.transitionTask(taskId, 'pause', 'ops-test')
    await expect(button('继续任务')).toBeEnabled()
    await button('更多任务操作').click()
    await button('调整模型与预算').click()
    await button('恢复继承').click()
    const inherited = await submit(page, save, config)
    assert.deepEqual(inherited.req.postDataJSON(), {
      mode: 'inherit',
      defaultsVersion: detail.config.defaultsVersion,
    })
    assert.equal(inherited.body.config.source, 'inherited')
    assert.notEqual(inherited.req.headers()['idempotency-key'], req.headers()['idempotency-key'])
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await button('更多任务操作').click()
    await expect(page.getByRole('dialog')).toContainText('已用 5')
    assert.equal(requests.filter((r) => r.method() === 'PUT').length, 3)
    assert.deepEqual(errors, [])
  },
)

async function exported(page, button, type, filters) {
  const [download, response] = await Promise.all([
    page.waitForEvent('download'),
    page.waitForResponse((r) => new URL(r.url()).pathname === '/api/' + type + '/export'),
    button.click(),
  ])
  assert.equal(response.status(), 200)
  assert.deepEqual(Object.fromEntries(new URL(response.url()).searchParams), filters)
  assert.equal(download.suggestedFilename(), type + '-export.json')
  const items = JSON.parse(await readFile(await download.path(), 'utf8'))
  assert(Array.isArray(items))
  return items
}
test(
  'Ops · star in the library, sync details and export all matching pages',
  { timeout: 70000 },
  async (t) => {
    const { h, page, visit, button, label, errors, requests, shot } = await openLive(t, {})
    const sessionId = await createSession(h, 'ops-files')
    const { taskId } = await createTask(h, sessionId, 'ops-files')
    const { ctx } = h
    const files = []
    for (let i = 1; i <= 11; i++) {
      const item = ctx.screwEvidence.store({
        taskId,
        content: '目录条目 ' + i,
        mediaType: 'text/plain',
        metadata: { title: '目录 ' + i },
      })
      files.push(item.id)
      ctx.screwFindings.createFinding({
        taskId,
        title: '页码 ' + i,
        summary: '复核目录格式 ' + i,
        severity: 'low',
        evidenceRefs: [item.id],
      })
    }
    const file = files.at(-1)
    const path = '/api/evidence/' + file + '/bookmark'
    const filters = { taskId, from: dayOffset(-2), to: dayOffset(2) }
    const evidence = { ...filters, query: '目录', linked: 'true' }
    await visit('library?' + new URLSearchParams({ ...filters, query: '目录', filter: 'linked' }))
    await expect(page.locator('.files-list .record')).toHaveCount(8)
    await button('下一页').click()
    await expect(page.locator('.files-list .record')).toHaveCount(3)
    const exportedFiles = await exported(page, button('导出清单'), 'evidence', evidence)
    assert.equal(exportedFiles.length, 11)
    assert.deepEqual(exportedFiles.map((x) => x.evidenceId).sort(), files.slice().sort())
    await label('搜索证据编号、名称或来源').fill(file)
    await page.route(
      '**' + path,
      (r) => r.continue({ headers: { ...r.request().headers(), 'if-match': '"999"' } }),
      { times: 1 },
    )
    await submit(page, button('收藏证据 ' + file), path, 412)
    await expect(page.getByRole('alert')).toContainText('收藏状态已变化')
    const changed = await submit(page, button('收藏证据 ' + file), path)
    assert.equal(changed.body.version, 2)
    assert.equal(changed.req.headers()['if-match'], '"1"')
    assert.deepEqual(changed.req.postDataJSON(), { starred: true })
    await label('搜索证据编号、名称或来源').fill('目录')
    await label('收藏状态').selectOption('true')
    await expect(page.locator('.files-list .record')).toHaveCount(1)
    await expect(button('取消收藏 ' + file)).toHaveAttribute('aria-pressed', 'true')
    const starred = await exported(page, button('导出清单'), 'evidence', {
      ...evidence,
      starred: 'true',
    })
    assert.deepEqual(
      starred.map((e) => e.evidenceId),
      [file],
    )
    await shot('ops-library')
    await button('卡片视图').click()
    await page.reload()
    await page.locator('.file-grid .catalog-title').click()
    const dialog = page.getByRole('dialog')
    const unstar = dialog.getByRole('button', { name: '取消收藏 ' + file, exact: true })
    await expect(unstar).toBeEnabled()
    const off = await submit(page, unstar, path)
    assert.equal(off.req.headers()['if-match'], '"2"')
    assert.equal(off.body.version, 3)
    assert.equal(off.body.starred, false)
    await expect(dialog.getByRole('button', { name: '收藏证据 ' + file, exact: true })).toBeEnabled()
    await button('关闭').click()
    await expect(page.locator('.files-list .record')).toHaveCount(0)
    await label('收藏状态').selectOption('false')
    await expect(page.locator('.files-list .record')).toHaveCount(9)
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(page)
    await shot('ops-cards')
    await page.setViewportSize({ width: 1440, height: 960 })
    const findings = { ...filters, status: 'candidate', severity: 'low', query: '页码' }
    await visit('issues?' + new URLSearchParams(findings))
    await button('下一页').click()
    await expect(page.locator('.findings-list .record')).toHaveCount(3)
    const result = await exported(page, button('导出发现'), 'findings', findings)
    assert.equal(result.length, 11)
    assert(result.every((x) => x.status === 'candidate' && Array.isArray(x.history)))
    await visit('tasks/' + taskId)
    await page.locator('.data-cards button').filter({ hasText: '采集证据' }).click()
    await expect(dialog.getByRole('button', { name: '收藏证据 ' + file, exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '更多筛选与导出' }).click()
    const all = await exported(page, button('导出清单'), 'evidence', { taskId })
    assert.equal(all.length, 11)
    assert.equal(requests.filter((r) => r.method() === 'PUT').length, 3)
    assert.deepEqual(errors, [])
  },
)

test(
  'Ops · export pending records across approval pages without drafts',
  { timeout: 50000 },
  async (t) => {
    const { h, page, visit, button, label, errors, shot } = await openLive(t, {})
    const sessionId = await createSession(h, 'ops-approval')
    const { taskId, engagementId } = await createTask(h, sessionId, 'ops-approval')
    for (let i = 1; i <= 23; i++)
      h.ctx.screwApprovals.request({
        taskId,
        intentId: null,
        capability: 'http_probe',
        actionDigest: 'archive-' + i,
        risk: 'passive',
        summary: '清单 ' + i,
        details: { title: '核对清单 ' + i, initiator: 'Worker 01', scope: '文档库', preview: '目录' },
      })
    const filters = {
      taskId,
      sessionId,
      engagementId,
      status: 'pending',
      from: dayOffset(-1),
      to: dayOffset(1),
    }
    await visit('reviews?' + new URLSearchParams(filters))
    await expect(page.locator('.queue a')).toHaveCount(20)
    await button('下一页').click()
    await expect(page.locator('.queue a')).toHaveCount(3)
    await page.locator('.review-detail textarea').first().fill('本地未提交意见')
    const items = await exported(page, button('导出记录'), 'approvals', filters)
    assert.equal(items.length, 23)
    assert(!JSON.stringify(items).includes('本地未提交意见'))
    assert(items.every((x) => x.status === 'pending' && x.serverTime))
    await label('起始日').fill(dayOffset(3))
    await expect(button('导出记录')).toBeDisabled()
    await label('起始日').fill(filters.from)
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(page)
    await shot('ops-reviews')
    assert.deepEqual(errors, [])
  },
)
