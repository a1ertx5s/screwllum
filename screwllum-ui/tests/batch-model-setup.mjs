import assert from 'node:assert/strict'
import { readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { expect } from '@playwright/test'
import { openLive } from './live-harness.mjs'

const discovery = '/api/settings/providers/models'
const setup = '/api/setup/complete'
const settings = '/api/settings'
const key = 'sk-fixture-' + crypto.randomUUID()
const replacement = 'sk-replacement-' + crypto.randomUUID()
const invalid = 'sk-invalid-' + crypto.randomUUID()
const containsSecret = (value) =>
  [key, replacement, invalid].some((valueToFind) => value.includes(valueToFind))

async function fixture(t) {
  const ui = await openLive(t, {})
  const { h, page, requests, button } = ui
  const file = h.workspace.path('models.json')
  const hits = []
  const gateway = createServer((req, res) => {
    const { authorization } = req.headers
    hits.push({
      path: req.url,
      authorized: authorization === 'Bearer ' + key || authorization === 'Bearer ' + replacement,
      anonymous: !authorization,
    })
    if (!hits.at(-1).authorized) return res.writeHead(401).end()
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({
        data: [
          { id: 'lab/planner', name: '测试规划模型' },
          { id: 'lab/chat', name: '测试会话模型' },
          { id: 'lab/chat', name: '重复记录' },
          { id: 'lab/worker', name: '测试执行模型' },
        ],
      }),
    )
  })
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve))
  t.after(() => gateway.close())
  const endpoint = 'http://127.0.0.1:' + gateway.address().port + '/v1'
  let leaked = false
  page.on('console', (msg) => {
    if (containsSecret(msg.text())) leaked = true
  })
  const read = async () => (await h.api(settings)).body
  const checkSecrets = async () => {
    const storage = await page.evaluate(() =>
      JSON.stringify([sessionStorage, localStorage, location.href, document.body.innerText]),
    )
    assert(!containsSecret(storage))
    assert(!containsSecret(JSON.stringify(await read())))
    assert(!containsSecret(JSON.stringify((await h.api(settings + '/export')).body)))
    assert(!leaked)
    for (const req of requests) {
      assert(!containsSecret(req.url()))
      if (req.postData() && containsSecret(req.postData())) {
        const path = new URL(req.url()).pathname
        assert([discovery, setup].includes(path) || path.endsWith('/credential'))
        assert(!containsSecret(JSON.stringify({ ...req.postDataJSON(), apiKey: undefined })))
      }
    }
    assert.deepEqual(ui.errors, [])
  }
  const checkFile = async (providerId, expected) => {
    const providers = JSON.parse(await readFile(file, 'utf8')).providers
    assert(providers[providerId].apiKey === expected)
    const info = await stat(file)
    assert(info.isFile())
    if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o600)
  }
  const credentialWrites = () => requests.filter((r) => r.url().endsWith('/credential'))
  const approve = async () => {
    await button('校验并继续').click()
    await button('确认应用').click()
  }
  return { ...ui, endpoint, hits, file, checkSecrets, read, checkFile, approve, credentialWrites }
}

test(
  'Model setup · discovery, filtering, multi-select, single submit, reuse and rotation',
  { timeout: 60000 },
  async (t) => {
    const {
      h,
      page,
      visit,
      button,
      requests,
      shot,
      label,
      endpoint,
      hits,
      file,
      read,
      checkFile,
      checkSecrets,
      approve,
      credentialWrites,
    } = await fixture(t)
    await rm(file)
    await visit('setup')
    await label('服务商名称').fill('本地测试服务')
    await label('接口地址').fill(endpoint)
    const secret = label('API Key')
    await expect(secret).toHaveAttribute('type', 'password')
    await shot('api-key-setup')
    await secret.fill(invalid)
    await button('显示 API Key').click()
    await expect(secret).toHaveAttribute('type', 'text')
    await button('隐藏 API Key').click()
    await button('获取模型列表').click()
    await expect(page.getByRole('alert')).toContainText('检查地址与 API Key')
    assert((await secret.inputValue()) === invalid)
    await expect(label('接口地址')).toHaveValue(endpoint)
    await secret.fill(key)
    await button('获取模型列表').click()
    const picker = page.getByRole('dialog', { name: '选择模型' })
    await expect(picker.getByRole('checkbox')).toHaveCount(3)
    await label('测试会话模型').check()
    await label('搜索模型').fill('planner')
    await label('测试规划模型').check()
    await label('搜索模型').clear()
    await shot('api-key-choices')
    await button('添加所选模型').click()
    await expect(label('模型编号')).toHaveCount(2)
    await expect(label('模型编号').first()).toHaveValue('lab/chat')
    assert.equal(hits.length, 2)
    assert(hits.every((r) => r.path === '/v1/models'))
    assert.equal((await read()).providers.length, 0)
    await button('下一步').click()
    await button('上一步').click()
    assert((await secret.inputValue()) === key)
    await expect(secret).toHaveAttribute('type', 'password')
    await button('下一步').click()
    await page.route(
      '**' + setup,
      (route) =>
        route.fulfill({
          status: 422,
          json: {
            code: 'VALIDATION_FAILED',
            message: 'invalid',
            fields: [{ field: 'apiKey', reason: key }],
          },
        }),
      { times: 1 },
    )
    await button('完成初始化').click()
    await expect(secret).toHaveAttribute('aria-invalid', 'true')
    assert((await secret.inputValue()) === key)
    await checkSecrets()
    await button('下一步').click()
    await button('完成初始化').click()
    await expect(page.locator('.metrics')).toBeVisible()
    const saved = await read()
    assert.equal(saved.providers[0].credentialRef, 'pi:local-gateway')
    assert.equal(saved.providers[0].models.length, 2)
    assert.equal(credentialWrites().length, 0)
    await checkFile('local-gateway', key)
    await visit('settings/providers')
    await expect(page.locator('.provider-card')).toContainText('已配置密钥')
    await button('编辑服务商').click()
    await expect(secret).toHaveValue('')
    await button('获取模型列表').click()
    await expect(label('测试会话模型')).toBeDisabled()
    const last = requests.filter((r) => r.url().endsWith(discovery)).at(-1)
    assert.deepEqual(last.postDataJSON(), {
      endpoint,
      protocol: 'openai_compatible',
      providerId: 'local-gateway',
    })
    assert(hits.at(-1).authorized)
    await picker.getByRole('button', { name: '取消' }).click()
    await label('基础地址').fill(endpoint + '/changed')
    await button('获取模型列表').click()
    await expect(page.getByRole('alert')).toContainText('检查地址')
    assert(hits.at(-1).anonymous)
    await label('基础地址').fill(endpoint)
    await secret.fill(replacement)
    await approve()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const rotated = await read()
    assert.equal(rotated.version, saved.version + 1)
    assert.equal(rotated.defaultsVersion, saved.defaultsVersion)
    assert.equal(credentialWrites().length, 1)
    await checkFile('local-gateway', replacement)
    await checkSecrets()
    assert.equal((await h.api('/api/setup/status')).body.needsSetup, false)
  },
)

test(
  'Model setup · add provider, recover lost credential receipt, preserve key when editing',
  { timeout: 55000 },
  async (t) => {
    const {
      page,
      visit,
      button,
      label,
      requests,
      shot,
      endpoint,
      read,
      checkFile,
      checkSecrets,
      approve,
      credentialWrites,
    } = await fixture(t)
    const initial = await read()
    await visit('settings/providers')
    await button('添加服务商').click()
    await label('服务商名称').fill('临时服务')
    await label('基础地址').fill(endpoint)
    await label('API Key').fill(key)
    await page.setViewportSize({ width: 390, height: 844 })
    await button('获取模型列表').click()
    await label('测试执行模型').check()
    await shot('settings-choices-mobile')
    await button('添加所选模型').click()
    await expect(label('模型名称')).toHaveValue('测试执行模型')
    await shot('settings-edit-mobile')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.route(
      '**/credential',
      async (route) => {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        await route.abort()
      },
      { times: 1 },
    )
    await approve()
    await expect(page.getByRole('alert')).toContainText('服务商配置已保存')
    await button('重试保存密钥').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    assert.equal(
      requests.filter((r) => r.method() === 'POST' && r.url().endsWith('/api/settings/providers'))
        .length,
      1,
    )
    assert.equal(credentialWrites().length, 2)
    const [first, second] = credentialWrites()
    assert.equal(first.headers()['if-match'], '"' + (initial.version + 1) + '"')
    assert(first.headers()['idempotency-key'])
    assert.equal(first.headers()['idempotency-key'], second.headers()['idempotency-key'])
    const saved = await read()
    assert.equal(saved.version, initial.version + 2)
    const id = saved.providers.find((p) => p.name === '临时服务').providerId
    await checkFile(id, key)
    const card = page.locator('.provider-card').filter({ hasText: '临时服务' })
    await expect(card).toContainText('已配置密钥')
    await card.getByRole('button', { name: '编辑服务商' }).click()
    await label('服务商名称').fill('更新名称')
    await approve()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    assert.equal(credentialWrites().length, 2)
    await checkFile(id, key)
    await checkSecrets()
  },
)
