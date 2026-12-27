import { test } from 'node:test'
import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { createSession, createTask, waitFor } from '../../packages/web-api/dist/test/scripted-harness.js'
import { openLive } from './live-harness.mjs'

test(
  'Batch C · session and task chat, restored Turn, scope, retry and earlier history',
  { timeout: 90000 },
  async (t) => {
    const { h, visit, page, button, label, receipt, errors, requests, shot } = await openLive(t, {
      chatScripts: [
        { hang: true },
        { deltas: ['已', '读取'], final: '已读取示例资料。' },
        { final: '已核对清单。' },
        { fail: true },
        { final: '重新生成成功。' },
      ],
    })
    const id = await createSession(h, 'chat-room')
    const { taskId } = await createTask(h, id, 'chat-task')
    const base = '/api/sessions/' + id
    const path = 'sessions/' + id
    const log = page.getByRole('log', { name: 'Pi 消息' })
    const send = async (text) => {
      await label('发送给 Pi').fill(text)
      const done = receipt(base + '/messages')
      await button('发送消息').click()
      const response = await done
      assert.equal(response.status(), 202)
      assert(response.request().headers()['idempotency-key'])
      return response.json()
    }
    await page.addInitScript((session) => {
      const oldKey = 'screwllum.ui.live-chat.' + session + '.session'
      if (!sessionStorage.getItem('screwllum.live.drafts'))
        sessionStorage.setItem(oldKey, JSON.stringify({ text: '升级前的输入', ids: [] }))
    }, id)
    await visit(path)
    await expect(label('发送给 Pi')).toHaveValue('升级前的输入')
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    await expect(label('发送范围')).toHaveValue('')
    const first = await send('请查看附件清单')
    assert.equal(first.taskId, null)
    await expect(button('停止回复')).toBeVisible()
    await page.reload()
    await expect(button('停止回复')).toBeVisible()
    await expect(log).toContainText('请查看附件清单')
    const stop = receipt('/stop')
    await button('停止回复').click()
    assert.equal((await (await stop).json()).status, 'stopped')
    await expect(button('重试')).toBeEnabled()
    const retry = receipt('/retry')
    await button('重试').click()
    const next = await (await retry).json()
    assert.equal(next.attempt, 2)
    assert.equal(first.userMessageId, next.userMessageId)
    assert.notEqual(first.turnId, next.turnId)
    await expect(log).toContainText('已读取示例资料。')
    await expect(log).toContainText('第 2 次回复')
    await expect(log.locator('article.user')).toHaveCount(1)
    t.diagnostic('SES-05..09 send, reload, stop, retry, final and attempt identity passed')
    await label('发送给 Pi').fill('保留会话输入')
    await expect(button('引用知识')).toBeDisabled()
    await expect(page.locator('.session-shell')).toHaveCSS(
      'transition-property',
      /grid-template-columns/,
    )
    await button('收起会话上下文').click()
    await expect(page.locator('.room-context')).toBeHidden()
    await button('会话上下文').click()
    await expect(page.locator('.room-context')).toBeVisible()
    await button('选择收件范围').click()
    await label('发送给 Pi').press('ArrowDown')
    await label('发送给 Pi').press('Enter')
    await expect(label('发送范围')).toHaveValue(taskId)
    await expect(label('发送给 Pi')).toHaveValue('')
    await button('附件').click()
    await page
      .getByLabel('选择本地文件')
      .setInputFiles({ name: '清单.md', mimeType: 'text/markdown', buffer: Buffer.from('测试') })
    await expect(page.getByRole('main')).toContainText('会话附件 · 1')
    await button('引用附件').click()
    await page.getByRole('checkbox', { name: '清单.md' }).check()
    await button('完成').click()
    const target = await send('仅发送给任务')
    assert.equal(target.taskId, taskId)
    await expect(log).toContainText('已核对清单。')
    await expect(log).toContainText('清单.md')
    await label('查看消息范围').selectOption('session')
    await expect(log).not.toContainText('仅发送给任务')
    await label('发送范围').selectOption('')
    await expect(label('发送给 Pi')).toHaveValue('保留会话输入')
    await label('发送范围').selectOption(taskId)
    await label('查看消息范围').selectOption('task')
    await expect(log).toContainText('仅发送给任务')
    await expect(log).not.toContainText('请查看附件清单')
    await log.locator('article.assistant').first().getByRole('button', { name: '引用' }).click()
    await expect(label('发送范围')).toHaveValue(taskId)
    await send('回复原记录')
    await expect(log).toContainText('生成失败')
    const body = requests
      .filter((r) => r.method() === 'POST' && r.url().endsWith('/messages'))
      .at(-1)
      .postDataJSON()
    assert.equal(body.replyTo, target.assistantMessageId)
    await button('重试').click()
    await expect(log).toContainText('重新生成成功。')
    await shot('chat')
    await visit('tasks/' + taskId + '?chat=1')
    await expect(log).toContainText('重新生成成功。')
    await expect(log).not.toContainText('请查看附件清单')
    await expect(label('发送范围')).toHaveCount(0)
    await expect(page.locator('.detail-grid')).toHaveCSS('transition-property', /grid-template-columns/)
    await expect(page.locator('.detail-grid .graph')).toBeVisible()
    await expect(page.locator('.data-cards button:disabled')).toHaveCount(4)
    await expect(button('任务配置')).toHaveCount(0)
    await button('收起任务对话').click()
    await expect(page.locator('.task-chat-panel')).toBeHidden()
    await button('任务对话').click()
    await expect(page.locator('.task-chat-panel .chat')).toBeVisible()
    await visit('settings/models')
    for (let i = 0; i < 11; i++) {
      const post = await h.api(base + '/messages', {
        method: 'POST',
        headers: { 'idempotency-key': 'history-' + i },
        json: { taskId: null, text: '历史记录 ' + i },
      })
      assert.equal(post.status, 202)
      await waitFor(
        async () => (await h.api(base + '/turns/' + post.body.turnId)).body.status === 'completed',
      )
    }
    await visit(path)
    await expect(log).toContainText('历史记录 10')
    await button('查看更早消息').click()
    await expect(log).toContainText('请查看附件清单')
    const ids = await log.locator('article').evaluateAll((els) => els.map((el) => el.dataset.message))
    assert.equal(ids.length, new Set(ids).size)
    assert.equal(ids.length, (await h.api(base + '/messages')).body.total)
    for (const req of requests.filter(
      (r) => r.method() === 'GET' && new URL(r.url()).pathname.endsWith('/messages'),
    )) {
      const search = new URL(req.url()).searchParams
      assert.equal(search.get('scope') === 'task', search.has('taskId'))
    }
    assert.deepEqual(errors, [])
    t.diagnostic(
      'Scopes, attachments, reply, failed retry, per-target drafts, task chat and history pagination passed',
    )
  },
)

test(
  'Batch C · TURN_BUSY keeps the draft, lost receipt reuses the original submission',
  { timeout: 60000 },
  async (t) => {
    const { h, page, button, visit, receipt, label, requests, errors } = await openLive(t, {
      chatScripts: [{ hang: true }, { final: '已收到一次' }],
    })
    const id = await createSession(h, 'contention-room')
    const path = '/api/sessions/' + id + '/messages'
    await visit('sessions/' + id)
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    const editor = label('发送给 Pi')
    await editor.fill('保留我的输入')
    await page.route(
      '**' + path,
      async (route) => {
        const other = await h.api(path, {
          method: 'POST',
          headers: { 'idempotency-key': 'other-client' },
          json: { taskId: null, text: '另一窗口发起的消息' },
        })
        assert.equal(other.status, 202)
        await route.continue()
      },
      { times: 1 },
    )
    const busy = receipt(path)
    await button('发送消息').click()
    const conflict = await (await busy).json()
    assert.equal(conflict.code, 'TURN_BUSY')
    assert(conflict.activeTurnId)
    await expect(page.getByRole('alert')).toContainText('已保留输入')
    await expect(editor).toHaveValue('保留我的输入')
    await expect(page.getByRole('log')).toContainText('另一窗口发起的消息')
    await button('停止回复').click()
    await expect(button('发送消息')).toBeEnabled()
    await page.route(
      '**' + path,
      async (route) => {
        const res = await route.fetch()
        assert.equal(res.status(), 202)
        await route.abort('failed')
      },
      { times: 1 },
    )
    await button('发送消息').click()
    await expect(button('按原请求重试')).toBeEnabled()
    await expect(editor).not.toBeEditable()
    await expect(label('发送范围')).toBeDisabled()
    await expect(page.getByRole('log')).toContainText('已收到一次')
    const replay = receipt(path)
    await button('按原请求重试').click()
    assert.equal((await replay).status(), 202)
    await expect(editor).toHaveValue('')
    await expect(button('发送消息')).toBeDisabled()
    await expect(page.getByRole('log').locator('article.user')).toHaveCount(2)
    const keys = requests
      .filter((r) => r.method() === 'POST' && r.url().endsWith(path))
      .map((r) => r.headers()['idempotency-key'])
    assert.equal(keys.length, 3)
    assert.notEqual(keys[0], keys[1])
    assert.equal(keys[1], keys[2])
    assert.equal((await h.api(path)).body.total, 4)
    assert.deepEqual(errors, [])
  },
)
