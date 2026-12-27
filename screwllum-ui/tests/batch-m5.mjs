import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { createSession, createTask } from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

test(
  'M5 · focus, versioned records, budget and bounded activity on one live stream',
  { timeout: 75000 },
  async (t) => {
    const { h, page, visit, button, label, requests, errors, shot } = await openLive(t, {
      piScripts: [
        {
          role: 'planner',
          toolCalls: [
            {
              name: 'screw_add_intents',
              arguments: { intents: [{ summary: '检查清单条目', priority: 1, dedupeKey: 'list' }] },
            },
          ],
        },
        {
          role: 'worker',
          toolCalls: [
            {
              name: 'record_fact',
              arguments: { summary: '清单中包含两份文档', source: 'inference', confidence: 'inferred' },
            },
          ],
        },
        { role: 'planner', toolCalls: [] },
        { role: 'planner', toolCalls: [] },
      ],
    })
    const network = await page.context().newCDPSession(page)
    const frames = []
    await network.send('Network.enable')
    network.on('Network.eventSourceMessageReceived', ({ data }) => frames.push(JSON.parse(data)))
    const events = (type) => frames.filter((f) => f.type === type)
    const sid = await createSession(h, 'focus')
    const { taskId } = await createTask(h, sid, 'first')
    await visit('sessions/' + sid + '?task=' + taskId)
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    await expect(label('发送范围')).toHaveValue(taskId)
    await label('发送给 Pi').fill('草稿属于第一个任务')
    const focused = page.locator('.room-context .context-card.focus')
    await expect(focused).toContainText(taskId)
    const { taskId: other } = await createTask(h, sid, 'second')
    await expect(focused).toContainText(other)
    const focus = events('session.focus_changed')[0]
    const updated = events('session.updated').find((f) => f.payload.version === focus.payload.version)
    assert.equal(focus.payload.activeTaskId, other)
    assert(frames.indexOf(updated) > frames.indexOf(focus))
    const boundary = requests.length
    h.ctx.screwChatSessions.setActiveTask(sid, taskId)
    await expect(focused).toContainText(taskId)
    h.ctx.screwChatSessions.setActiveTask(sid, other)
    await expect(focused).toContainText(other)
    await expect(label('发送范围')).toHaveValue(taskId)
    await expect(label('发送给 Pi')).toHaveValue('草稿属于第一个任务')
    assert(page.url().endsWith('?task=' + taskId))
    assert(
      !requests
        .slice(boundary)
        .some((r) =>
          /\/(dashboard|settings|notifications|messages|execution)$/.test(new URL(r.url()).pathname),
        ),
    )
    t.diagnostic('Pi focus changed independently of the selected task, route and draft')

    await visit('tasks/' + taskId)
    const executionReads = () =>
      requests.filter((r) => r.url().endsWith('/' + taskId + '/execution')).length
    const cards = page.locator('.data-cards')
    const intent = cards.getByRole('button', { name: /执行意图/ })
    const fact = cards.getByRole('button', { name: /记录事实/ })
    await expect(intent).toBeEnabled()
    const before = executionReads()
    await button('开始任务').click()
    await expect(button('继续任务')).toBeEnabled({ timeout: 15000 })
    await expect(intent).toBeEnabled()
    await expect(fact).toBeEnabled()
    await expect(fact.locator('b')).toHaveText('1')
    const dialog = page.getByRole('dialog')
    await intent.click()
    await expect(dialog.locator('.record-list .record')).toHaveCount(1)
    await expect(dialog.locator('.record-detail')).toContainText('检查清单条目')
    await expect(dialog.locator('.record-detail')).toContainText('已完成')
    await expect(dialog.getByRole('button', { name: /采集证据/ })).toBeEnabled()
    await dialog.getByRole('button', { name: /事实记录/ }).click()
    await expect(dialog.locator('.record-detail')).toContainText('清单中包含两份文档')
    await shot('recent-fact')
    await page.setViewportSize({ width: 390, height: 844 })
    await dialog.locator('.record-list .record button').click()
    await expect(dialog.locator('.record-detail')).toBeVisible()
    await shot('recent-mobile')
    await dialog.locator('.record-detail .list-row').click()
    await expect(dialog.getByRole('log')).toBeVisible()
    await expect(button('Worker 01')).toHaveAttribute('aria-pressed', 'true')
    await shot('recent-mobile-worker')
    await button('任务数据').click()
    await expect(dialog.locator('.record-detail')).toBeVisible()
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await page.setViewportSize({ width: 1440, height: 960 })
    await expect(dialog.locator('.record-detail')).toContainText('清单中包含两份文档')
    await button('关闭').click()
    const intents = events('intent.updated')
    assert.deepEqual(
      intents.map((f) => f.payload.version),
      [1, 2, 3],
    )
    assert.deepEqual(
      intents.map((f) => f.nodeId),
      ['node-planner', 'node-worker-1', 'node-worker-1'],
    )
    assert.equal(events('fact.created').length, 1)
    const budgets = events('budget.updated').map((f) => f.payload)
    assert(budgets.length > 0 && budgets.every((b, i) => i === 0 || b.version > budgets[i - 1].version))
    const snapshot = (await h.api('/api/tasks/' + taskId + '/execution')).body
    assert.equal(snapshot.budget.version, budgets.at(-1).version)
    const observed = await page.evaluate(async (id) => {
      const { cache } = await import('/src/api/client.ts')
      return cache.getQueryData(['execution', id]).budget
    }, taskId)
    assert.deepEqual(observed, snapshot.budget)
    const activities = events('activity.created')
    assert(activities.length > 0 && activities.every((f) => f.payload.eventId === f.eventId))
    t.diagnostic(
      'Task run: ' +
        activities.length +
        ' activities, ' +
        budgets.length +
        ' budget frames, ' +
        (executionReads() - before) +
        ' execution reads',
    )
    const steady = executionReads()
    for (let n = 1; n <= 120; n++)
      h.ctx.screwStore.appendActivity({
        taskId,
        actor: 'engine',
        kind: 'engine.note',
        message: '清单归档 ' + n,
      })
    await expect(page.locator('.feed').first()).toContainText('清单归档 120')
    await button('查看全部').click()
    await expect(dialog.locator('.record-list .record')).toHaveCount(20)
    await expect(dialog.getByRole('button', { name: '执行过程' })).toHaveCount(0)
    assert.equal(executionReads(), steady)
    assert.equal(requests.filter((r) => r.url().includes('/api/events?')).length, 1)
    await button('关闭').click()
    await page.context().setOffline(true)
    await expect(button('实时连接')).toHaveAttribute('title', '网络离线')
    h.ctx.screwStore.appendActivity({
      taskId,
      actor: 'engine',
      kind: 'engine.note',
      message: '重连后核对编号',
    })
    await page.context().setOffline(false)
    await expect(page.locator('.feed').first()).toContainText('重连后核对编号')
    await button('查看全部').click()
    await expect(
      dialog.locator('.record-list .record').filter({ hasText: '重连后核对编号' }),
    ).toHaveCount(1)
    await expect(dialog.locator('.record-list .record')).toHaveCount(20)
    await page.reload()
    await expect(fact.locator('b')).toHaveText('1')
    await expect(fact).toBeEnabled()
    await fact.click()
    await expect(dialog.locator('.record-detail')).toContainText('清单中包含两份文档')
    await dialog.getByRole('button', { name: /执行意图/ }).click()
    await expect(dialog.locator('.record-list .record')).toHaveCount(1)
    await expect(dialog.locator('.record-detail')).toContainText('已完成')
    assert.deepEqual(errors, [])
    t.diagnostic(
      '120 activity frames triggered no execution GET. Offline catch-up, reset on refresh and snapshot counts passed',
    )
  },
)
