import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import { expect } from '@playwright/test'
import {
  createSession,
  createTask,
  dayOffset,
} from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

async function seed(h) {
  const { ctx } = h
  const room = await createSession(h, 'results')
  const { taskId } = await createTask(h, room, 'results')
  ctx.screwEngagement.transitionTask(taskId, 'start', 'results-test')
  const intent = ctx.screwEngagement.createIntent({
    taskId,
    summary: '复核文档目录',
    priority: 3,
    initialState: 'ready',
  })
  const text = ctx.screwEvidence.store({
    taskId,
    content: '目录核对记录：共四份文档。',
    mediaType: 'text/plain',
    metadata: { intentId: intent.id, title: '目录清单', fileName: '清单 01.txt' },
  })
  const binary = ctx.screwEvidence.store({
    taskId,
    content: new Uint8Array([0, 255, 42, 3]),
    mediaType: 'application/octet-stream',
    metadata: { title: '二进制归档', fileName: '附件.bin' },
  })
  const fact = ctx.screwEngagement.recordFact({
    taskId,
    intentId: intent.id,
    source: 'operator_input',
    confidence: 'observed',
    summary: '四份文档已归档',
    evidenceRefs: [text.id],
  })
  const finding = ctx.screwFindings.createFinding({
    taskId,
    title: '清单版本差异',
    summary: '目录仍为上一版',
    severity: 'medium',
    evidenceRefs: [text.id],
    factRefs: [fact.id],
  })
  const other = ctx.screwFindings.createFinding({
    taskId,
    title: '封面排版',
    summary: '核对封面格式',
    severity: 'low',
    evidenceRefs: [binary.id],
  })
  return { taskId, text, binary, finding, other }
}

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
}
async function fits(page) {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('[role=dialog], main')].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
      ),
    )
    .toBe(true)
}
test(
  'M6 · history, evidence, review and versioned delivery on the live server',
  { timeout: 75000 },
  async (t) => {
    const { h, page, visit, button, label, requests, errors, shot } = await openLive(t, {})
    const { taskId, text, finding } = await seed(h)
    const failed = []
    page.on('response', (r) => {
      if (r.status() >= 400 && r.url().includes('/api/')) failed.push([r.status(), r.url()])
    })
    const dialog = page.getByRole('dialog')
    const card = (name) => page.locator('.data-cards').getByRole('button', { name })
    await visit('tasks/' + taskId)
    await card(/执行意图/).click()
    await label('执行意图筛选').selectOption('done')
    await label('记录轮次').fill('1')
    await expect(dialog.locator('.record-list')).toContainText('复核文档目录')
    await expect.poll(() => requests.some((r) => r.url().includes('/intents/'))).toBe(true)
    await dialog.getByRole('button', { name: /事实记录/ }).click()
    await label('事实来源').selectOption('operator_input')
    await label('事实记录筛选').selectOption('observed')
    await expect(dialog.locator('.record-list')).toContainText('四份文档已归档')
    await expect.poll(() => requests.some((r) => r.url().includes('/facts/'))).toBe(true)
    await expect(dialog.locator('.record-detail')).toContainText('来源 · 操作员输入')
    await shot('results-facts')
    await dialog.locator('.record-detail button').filter({ hasText: text.id }).first().click()
    await expect(dialog.locator('.archive-text')).toContainText('四份文档')
    await dialog.getByRole('button', { name: /任务活动/ }).click()
    await label('活动起始日').fill(dayOffset(-1))
    await label('活动截止日').fill(dayOffset(1))
    await expect(dialog.locator('.record-list .record').first()).toBeVisible()
    await button('关闭').click()
    await card(/采集证据/).click()
    await expect(dialog.locator('.record-list .record')).toHaveCount(2)
    await button('关闭').click()
    await card(/安全发现/).click()
    await expect(dialog.locator('.record-list .record')).toHaveCount(2)
    await button('关闭').click()
    await page.getByRole('link', { name: '查看报告', exact: true }).click()
    await button('生成报告').click()
    const paper = page.locator('.report-paper')
    await expect(paper).toContainText('报告快照 · v1')
    await expect(paper).toContainText('清单版本差异')
    await visit('library?taskId=' + taskId + '&findingId=' + finding.id)
    await expect(page.locator('.files-list .record')).toHaveCount(1)
    await page.locator('.files-list .catalog-title').click()
    await expect(dialog.locator('.archive-text')).toContainText('目录核对记录')
    await expect(dialog.getByText('整理为知识')).toBeVisible()
    const file = await download(page, button('下载归档副本'))
    assert.equal(file.name, '清单 01.txt')
    assert.equal(file.bytes.toString(), '目录核对记录：共四份文档。')
    await shot('results-evidence')
    await visit('issues?taskId=' + taskId + '&severity=medium&status=candidate')
    await expect(page.locator('.findings-list .record')).toHaveCount(1)
    await expect(page.locator('.risk-meters b').first()).toHaveText('2')
    await button('去复核').click()
    await label('复核说明').fill('  ')
    await expect(button('验证通过')).toBeDisabled()
    await label('复核说明').fill('已核对归档清单')
    await shot('results-review')
    await button('验证通过').click()
    await button('确认验证').click()
    await expect(dialog).toContainText('复核记录')
    await expect(dialog).toContainText('已核对归档清单')
    await dialog.getByRole('link', { name: /报告待更新/ }).click()
    await expect(page.locator('.report-tools')).toContainText('报告待更新')
    await button('更新报告').click()
    await button('查看最新版本 v2').waitFor()
    await expect(paper).toContainText('历史快照 · v1')
    const old = await download(page, button('导出 JSON'))
    const data = JSON.parse(old.bytes.toString())
    assert.equal(data.version, 1)
    assert.equal(data.findings.find((f) => f.findingId === finding.id).status, 'candidate')
    await button('查看最新版本 v2').click()
    await expect(paper).toContainText('已核对归档清单')
    await expect(page.locator('.report-tools .notice')).toHaveCount(0)
    const md = await download(page, button('导出 Markdown'))
    assert.match(md.name, /-v2\.md$/)
    assert.match(md.bytes.toString(), /清单版本差异/)
    await shot('results-report')
    await page.setViewportSize({ width: 390, height: 844 })
    await fits(page)
    await shot('results-mobile')
    await page.reload()
    await expect(paper).toContainText('报告快照 · v2')
    const writes = requests.filter((r) => r.method() === 'POST')
    assert.equal(writes.length, 3)
    const keys = writes.map((r) => r.headers()['idempotency-key'])
    assert(keys.every(Boolean))
    assert.equal(new Set(keys).size, 3)
    const review = writes[1]
    assert.equal(review.headers()['if-match'], '"1"')
    assert.deepEqual(review.postDataJSON(), {
      status: 'verified',
      note: '已核对归档清单',
      evidenceIds: [text.id],
    })
    for (const r of [writes[0], writes[2]]) {
      assert.equal(r.postData(), null)
      assert(!r.headers()['if-match'])
    }
    assert(requests.some((r) => r.url().includes('/report-jobs/')))
    assert.deepEqual(failed, [])
    assert.deepEqual(errors, [])
  },
)
test(
  'M6 · opaque cursors, unpreviewable and missing evidence, concurrent review',
  { timeout: 65000 },
  async (t) => {
    const { h, page, visit, button, label, requests, errors, shot } = await openLive(t, {})
    const { taskId, binary, other } = await seed(h)
    for (let i = 0; i < 10; i++)
      h.ctx.screwEvidence.store({
        taskId,
        content: '第' + i + '页',
        mediaType: 'text/plain',
        metadata: { title: '归档文件 ' + i },
      })
    await visit('library')
    await expect(page.locator('.files-list .record')).toHaveCount(8)
    await button('下一页').click()
    await expect(page.locator('.files-list .record')).toHaveCount(4)
    await button('未关联').click()
    await expect(page.locator('.files-list .record')).toHaveCount(8)
    await expect(button('上一页')).toBeDisabled()
    assert(requests.some((r) => /\/evidence\?.*cursor=/.test(r.url())))
    assert(requests.some((r) => r.url().includes('linked=false') && !r.url().includes('cursor=')))
    await visit('library/' + binary.id)
    await expect(button('下载归档副本')).toBeVisible()
    const file = await download(page, button('下载归档副本'))
    assert.equal(file.name, '附件.bin')
    assert.deepEqual([...file.bytes], [0, 255, 42, 3])
    await rm(h.workspace.path('evidence', binary.sha256))
    await button('下载归档副本').click()
    await expect(page.locator('.download-action [role=alert]')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('dialog').getByRole('status')).toBeVisible()
    await expect(button('下载归档副本')).toHaveCount(0)
    await visit('issues/' + other.id)
    await label('复核说明').fill('复核说明草稿')
    await button('驳回').click()
    const response = await h.api('/api/findings/' + other.id + '/reviews', {
      method: 'POST',
      headers: { 'if-match': '"1"', 'idempotency-key': 'other' },
      json: { status: 'verified', note: '另一窗口已提交', evidenceIds: [binary.id] },
    })
    assert.equal(response.status, 200)
    await button('确认驳回').click()
    await expect(page.getByRole('dialog')).toContainText('另一窗口已提交')
    await expect(label('复核说明')).toHaveCount(0)
    await shot('results-conflict')
    assert.deepEqual(errors, [])
  },
)
test(
  'M6 · retry uncertain writes, poll a delayed job and retry only a failed job',
  { timeout: 60000 },
  async (t) => {
    const { h, page, visit, button, requests, errors } = await openLive(t, {})
    const { taskId } = await seed(h)
    const path = '/api/tasks/' + taskId + '/reports'
    const writes = () => requests.filter((r) => r.method() === 'POST' && r.url().endsWith(path))
    const reads = () => requests.filter((r) => r.url().includes('/api/report-jobs/'))
    // The following fault applies only to this harness's temporary SQLite connection.
    const db = h.ctx.screwStore.database
    db.exec(
      "CREATE TEMP TRIGGER test_report_failure BEFORE INSERT ON report_versions BEGIN SELECT RAISE(ABORT,'测试归档中断'); END;",
    )
    await page.route(
      '**' + path,
      (r) =>
        r.fulfill({
          status: 503,
          json: {
            code: 'UNAVAILABLE',
            message: '提交结果待核对',
            requestId: 'test-write',
            retryable: true,
          },
        }),
      { times: 1 },
    )
    await visit('reports/' + taskId)
    await button('生成报告').click()
    await expect(page.getByRole('alert')).toContainText('提交结果待核对')
    await page.reload()
    await button('生成报告').click()
    await expect(page.getByRole('alert')).toContainText('测试归档中断')
    assert.equal(writes().length, 2)
    assert.equal(writes()[0].headers()['idempotency-key'], writes()[1].headers()['idempotency-key'])
    db.exec('DROP TRIGGER temp.test_report_failure')
    // Keep one polling response in running state even on a fast machine.
    await page.route(
      '**/api/report-jobs/*',
      async (route) => {
        const response = await route.fetch()
        const data = await response.json()
        await route.fulfill({ response, json: { ...data, status: 'running', version: null } })
      },
      { times: 1 },
    )
    const before = reads().length
    await button('重试生成').click()
    await expect(page.locator('.report-job-state')).toContainText('正在生成')
    await expect(page.locator('.report-paper')).toContainText('报告快照 · v1')
    // The index can already contain a snapshot while the selected job is still running.
    await expect(page.locator('.report-job-state')).toHaveCount(0)
    assert(reads().length >= before + 2)
    const terminal = reads().length
    await page.waitForTimeout(1050)
    assert.equal(reads().length, terminal)
    assert.equal(writes().length, 3)
    assert.notEqual(writes()[1].headers()['idempotency-key'], writes()[2].headers()['idempotency-key'])
    assert.deepEqual(errors, [])
  },
)
