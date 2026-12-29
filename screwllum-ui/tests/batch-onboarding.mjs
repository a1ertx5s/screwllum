import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { openLive } from './live-harness.mjs'

const status = '/api/setup/status'
const complete = '/api/setup/complete'
const approval = '/api/settings/approval-mode'
const header = (version) => ({ 'If-Match': '"' + version + '"', 'Idempotency-Key': crypto.randomUUID() })
const unavailable = (route) =>
  route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '服务暂不可用', retryable: true } })
async function setup(t) {
  const ui = await openLive(t, {})
  const { h, requests, label } = ui
  await rm(h.workspace.path('models.json'))
  const paths = () => requests.map((r) => new URL(r.url()).pathname).filter((p) => p.startsWith('/api/'))
  const submissions = () => requests.filter((r) => r.url().endsWith(complete))
  const enter = async () => {
    await label('服务商名称').fill('本地测试网关')
    await label('接口地址').fill('http://127.0.0.1:3425/v1')
    await label('模型编号').fill('demo/local/chat')
  }
  return { ...ui, paths, submissions, enter }
}

test(
  'Onboarding · gate before navigation, allocate roles, save and recheck across tabs',
  { timeout: 55000 },
  async (t) => {
    const { h, url, page, button, visit, shot, errors, label, paths, enter, receipt, submissions } =
      await setup(t)
    const mode = (await h.api(approval)).body
    await page.route('**' + status, unavailable, { times: 1 })
    await visit('tasks/new')
    await expect(page.getByRole('alert')).toContainText('暂时无法读取初始化状态')
    assert.deepEqual(paths(), [status])
    await button('重新检查').click()
    await expect(page.locator('h1')).toHaveText('配置模型服务商')
    await expect(page.locator('nav')).toHaveCount(0)
    await shot('setup-provider')
    await visit('sessions')
    await expect(page.locator('h1')).toHaveText('配置模型服务商')
    await page.reload()
    await expect(page.locator('h1')).toHaveText('配置模型服务商')
    assert.deepEqual(paths(), [status, status, status])
    await enter()
    await label('显示名称').fill('对话模型')
    await label('API Key').fill('sk-temporary-test')
    await button('添加模型').click()
    await label('模型编号').nth(1).fill('demo/plan')
    await label('显示名称').nth(1).fill('规划模型')
    await label('上游模型标识').nth(1).fill('remote/plan')
    await button('添加模型').click()
    await label('模型编号').nth(2).fill('demo/worker')
    await button('下一步').click()
    await expect(label('执行轮次')).toHaveValue('15')
    await button('按模块分配').click()
    await label('Planner').selectOption('local-gateway/demo/plan')
    await label('Worker').selectOption('local-gateway/demo/worker')
    await label('Planner 温度').fill('0.7')
    await label('Worker 最大输出 Tokens').fill('8192')
    await label('执行轮次').fill('22')
    await shot('setup-allocation')
    const result = receipt(complete)
    await button('完成初始化').click()
    const response = await result
    assert.equal(response.status(), 200)
    const saved = await response.json()
    await expect(page).toHaveURL(url + '#/dash')
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    assert.deepEqual(paths().slice(3, 6), [complete, status, '/api/dashboard'])
    assert.equal(paths().filter((p) => p === '/api/events').length, 1)
    assert.equal(paths().includes('/api/settings'), false)
    const [req] = submissions()
    const body = req.postDataJSON()
    assert.deepEqual(Object.keys(body).sort(), ['allocation', 'apiKey', 'defaults', 'provider'])
    assert.deepEqual(saved.allocation.assignment, {
      shared: 'local-gateway/demo/local/chat',
      pi: 'local-gateway/demo/local/chat',
      planner: 'local-gateway/demo/plan',
      worker: 'local-gateway/demo/worker',
    })
    assert.equal(saved.allocation.options.planner.temperature, 0.7)
    assert.equal(saved.allocation.options.worker.maxTokens, 8192)
    assert.equal(saved.defaults.turns, 22)
    assert.equal(saved.providers[0].credentialRef, 'pi:local-gateway')
    assert.equal(body.provider.credentialRef, null)
    assert(!JSON.stringify(saved).includes(body.apiKey))
    assert.equal(saved.providers[0].models[1].remoteName, 'remote/plan')
    assert.deepEqual((await h.api(approval)).body, mode)
    const next = (await h.api(status)).body
    assert.equal(next.needsSetup, false)
    assert(next.steps.every((s) => s.done))
    assert.equal(next.availableModelCount, 3)
    const { body: options } = await h.api('/api/tasks/create-options')
    assert.equal(options.defaults.models.planner, 'demo/plan')
    assert.equal(options.defaults.models.worker, 'demo/worker')
    assert.equal(options.defaults.budget.turns, 22)
    await page.reload()
    await expect(button('实时连接')).toBeVisible()
    await visit('settings/providers')
    await expect(page.getByRole('main')).toContainText('规划模型')
    const other = await page.context().browser().newPage()
    await other.goto(url + '#/sessions')
    await expect(other.locator('nav').first()).toBeVisible()
    await expect(other).toHaveURL(url + '#/sessions')
    await other.close()
    assert.equal(submissions().length, 1)
    assert.deepEqual(errors, [])
  },
)

test(
  'Onboarding · real version conflict, failed submission, idempotent retry and status-only recovery',
  { timeout: 55000 },
  async (t) => {
    const { h, visit, button, page, label, enter, submissions, paths, errors } = await setup(t)
    await visit('setup')
    await enter()
    await button('下一步').click()
    await label('并行上限').fill('5')
    const initial = (await h.api(status)).body
    const update = await h.api('/api/settings/defaults', {
      method: 'PUT',
      headers: header(initial.settingsVersion),
      json: { ...initial.defaults, calls: 83 },
    })
    assert.equal(update.status, 200)
    const submit = button('完成初始化')
    await submit.click()
    await expect(page.getByRole('alert')).toContainText('已更新版本')
    await expect(label('并行上限')).toHaveValue('5')
    assert.deepEqual(paths(), [status, complete, status])
    await page.route('**' + complete, (route) => route.abort('failed'), { times: 1 })
    await submit.evaluate((b) => {
      b.click()
      b.click()
    })
    await expect(page.getByRole('alert')).toContainText('工作空间仍待初始化')
    assert.equal(submissions().length, 2)
    await page.route('**' + status, unavailable, { times: 1 })
    await submit.click()
    await expect(page.getByRole('alert')).toContainText('设置已保存')
    await expect(label('并行上限')).toBeDisabled()
    await button('重新检查').click()
    await expect(button('实时连接')).toBeVisible()
    assert.equal(submissions().length, 3)
    const [stale, first, retry] = submissions()
    assert.equal(stale.headers()['if-match'], '"' + initial.settingsVersion + '"')
    assert.equal(first.headers()['if-match'], '"' + update.body.version + '"')
    assert.equal(first.headers()['if-match'], retry.headers()['if-match'])
    assert(
      first.headers()['idempotency-key'].length > 0 && first.headers()['idempotency-key'].length <= 128,
    )
    assert.equal(first.headers()['idempotency-key'], retry.headers()['idempotency-key'])
    assert.equal(first.postData(), retry.postData())
    const { provider, allocation } = first.postDataJSON()
    assert.equal(provider.credentialRef, null)
    assert.equal(provider.models[0].remoteName, provider.models[0].modelId)
    assert.equal(allocation.mode, 'shared')
    assert.deepEqual(
      [...new Set(Object.values(allocation.assignment))],
      ['local-gateway/demo/local/chat'],
    )
    const result = (await h.api(status)).body
    assert.equal(result.settingsVersion, update.body.version + 1)
    assert.equal(result.providerCount, 1)
    assert.deepEqual(errors, [])
  },
)

test(
  'Onboarding · field feedback, retryable HTTP errors and setup completed elsewhere',
  { timeout: 55000 },
  async (t) => {
    const { h, page, visit, button, label, enter, errors, submissions } = await setup(t)
    await visit('sessions')
    await enter()
    await button('下一步').click()
    const submit = button('完成初始化')
    const invalid = (field, reason) =>
      page.route(
        '**' + complete,
        (route) =>
          route.fulfill({
            status: 422,
            json: {
              code: 'VALIDATION_FAILED',
              message: '请求字段校验失败',
              fields: [{ field, reason }],
            },
          }),
        { times: 1 },
      )
    await invalid('models.0.remoteName', '上游标识已存在')
    await submit.click()
    await expect(label('上游模型标识')).toHaveAttribute('aria-invalid', 'true')
    await label('上游模型标识').fill('remote/v2')
    await button('下一步').click()
    await invalid('allocation.assignment.worker', '模型不可用')
    await submit.click()
    await expect(label('统一模型')).toHaveAttribute('aria-invalid', 'true')
    await invalid('defaults.calls', '工具调用超出范围')
    await submit.click()
    await expect(label('工具调用')).toHaveAttribute('aria-invalid', 'true')
    await page.route('**' + complete, unavailable, { times: 1 })
    await submit.click()
    await expect(page.getByRole('alert')).toContainText('服务暂不可用')
    await expect(page.getByRole('alert')).toContainText('HTTP 503')
    for (const [code, hint] of [
      ['MODEL_CONFIG_BUSY', '文件被占用'],
      ['MODEL_CONFIG_IO', '目录的权限'],
    ]) {
      await page.route(
        '**' + complete,
        (route) =>
          route.fulfill({
            status: 503,
            json: { code, message: 'fixture', retryable: true },
          }),
        { times: 1 },
      )
      await submit.click()
      await expect(page.getByRole('alert')).toContainText(hint)
    }
    const send = async (headers, body) => h.api(complete, { method: 'POST', headers, json: body })
    const [first, last] = submissions()
    assert.notEqual(first.headers()['idempotency-key'], last.headers()['idempotency-key'])
    const body = last.postDataJSON()
    const version = (await h.api(status)).body.settingsVersion
    for (const headers of [
      { 'If-Match': '"' + version + '"' },
      { 'Idempotency-Key': crypto.randomUUID() },
    ]) {
      const bad = await send(headers, body)
      assert.equal(bad.status, 400)
      await page.route(
        '**' + complete,
        (route) => route.fulfill({ status: bad.status, json: bad.body }),
        { times: 1 },
      )
      await submit.click()
      await expect(page.getByRole('alert')).toContainText(bad.body.message)
    }
    const bare = structuredClone(body)
    bare.allocation.assignment.pi = body.provider.models[0].modelId
    assert.equal((await send(header(version), bare)).status, 422)
    const disabled = structuredClone(body)
    disabled.provider.enabled = false
    assert.equal((await send(header(version), disabled)).status, 422)
    const other = await send(header(version), body)
    assert.equal(other.status, 200)
    // Use the current version to exercise STATE_CHANGED rather than VERSION_CONFLICT.
    const conflict = await send(header(other.body.version), body)
    assert.equal(conflict.status, 409)
    assert.equal(conflict.body.code, 'STATE_CHANGED')
    await page.route('**' + complete, (route) => route.fulfill({ status: 409, json: conflict.body }), {
      times: 1,
    })
    await submit.click()
    await expect(button('实时连接')).toBeVisible()
    assert.equal((await h.api(status)).body.providerCount, 1)
    assert.deepEqual(errors, [])
  },
)

test(
  'Onboarding · local API works without internet status or randomUUID and recovers a lost receipt',
  { timeout: 55000 },
  async (t) => {
    const { h, page, visit, enter, button, submissions, errors, paths } = await setup(t)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'onLine', { value: false })
      Object.defineProperty(crypto, 'randomUUID', { value: undefined })
    })
    await visit('setup')
    await enter()
    await button('下一步').click()
    await page.route(
      '**' + complete,
      async (route) => {
        const result = await route.fetch()
        assert.equal(result.status(), 200)
        await route.abort('failed')
      },
      { times: 1 },
    )
    await button('完成初始化').click()
    await expect(button('实时连接')).toHaveAttribute('title', '实时在线')
    assert.deepEqual(paths().slice(0, 4), [status, complete, status, '/api/dashboard'])
    assert.equal(submissions().length, 1)
    assert.match(
      submissions()[0].headers()['idempotency-key'],
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    )
    assert.equal((await h.api(status)).body.needsSetup, false)
    await visit('settings/providers')
    await expect(page.getByRole('main')).toContainText('本地测试网关')
    assert.deepEqual(errors, [])
  },
)

test(
  'Onboarding · service outage, status-only recovery, bad proxy replies and retry',
  { timeout: 55000 },
  async (t) => {
    const { page, visit, enter, label, button, submissions, errors } = await setup(t)
    await visit('setup')
    await enter()
    await label('API Key').fill('fixture-only-key')
    await button('下一步').click()
    await label('并行上限').fill('6')
    const submit = button('完成初始化')
    const alert = page.getByRole('alert')
    await page.route('**' + complete, (route) => route.abort('connectionrefused'), { times: 1 })
    await page.route('**' + status, (route) => route.abort('connectionrefused'), { times: 1 })
    await submit.click()
    await expect(alert).toContainText('无法连接本机 Web API')
    await expect(label('并行上限')).toBeDisabled()
    await button('重新检查').click()
    await expect(alert).toContainText('工作空间仍待初始化')
    await expect(label('并行上限')).toHaveValue('6')
    assert.equal(submissions().length, 1)
    for (const [http, body, hint] of [
      [500, '', 'HTTP 500'],
      [200, '<html>fixture-only-key</html>', 'JSON'],
      [200, '{}', 'HTTP 200'],
    ]) {
      await page.route('**' + complete, (route) => route.fulfill({ status: http, body }), { times: 1 })
      await submit.click()
      await expect(alert).toContainText(hint)
      await expect(alert).not.toContainText('fixture-only-key')
      await expect(label('并行上限')).toHaveValue('6')
    }
    await submit.click()
    await expect(button('实时连接')).toBeVisible()
    assert.equal(new Set(submissions().map((req) => req.headers()['idempotency-key'])).size, 1)
    assert.equal(submissions().length, 5)
    assert.deepEqual(errors, [])
  },
)
