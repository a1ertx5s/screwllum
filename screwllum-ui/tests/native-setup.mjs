import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startWebServer } from '../../apps/server/dist/src/index.js'

// Exercise the compiled UI with the actual server and an isolated local profile.
// No Docker, model credentials, Vite dev proxy or user workspace required.
test(
  'native setup · stop the service, reconnect, save three roles and restart',
  {
    timeout: 90000,
  },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'Screwllum 初始化 测试-'))
    const staticDir = resolve(process.env.SETUP_TEST_DIST || join(import.meta.dirname, '..', 'dist'))
    const start = (port = 0) => startWebServer({ home, staticDir, host: '127.0.0.1', port })
    let service, browser
    t.after(async () => {
      await browser?.close()
      await service?.close()
      await rm(home, { recursive: true, force: true, maxRetries: 3 })
    })
    service = await start()
    const url = new URL(service.url)
    browser = await chromium.launch({
      channel: process.env.PW_CHANNEL || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    })
    const page = await browser.newPage()
    page.setDefaultTimeout(10000)
    const errors = []
    const writes = []
    page.on('pageerror', (error) => errors.push(error.name))
    page.on('request', (request) => {
      if (request.url().endsWith('/api/setup/complete'))
        writes.push(request.headers()['idempotency-key'])
    })
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === url.origin ? route.continue() : route.abort(),
    )
    const field = (name) => page.getByLabel(name, { exact: true })
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.goto(url.href)
    await field('服务商名称').fill('本机模型')
    await field('接口地址').fill('http://127.0.0.1:3456/v1')
    await field('API Key').fill('fixture-native-only')
    for (const [index, id] of ['demo/chat', 'demo/plan', 'demo/execute'].entries()) {
      if (index) await button('添加模型').click()
      await field('模型编号').nth(index).fill(id)
    }
    await button('下一步').click()
    await button('按模块分配').click()
    await field('Planner').selectOption('local-gateway/demo/plan')
    await field('Worker').selectOption('local-gateway/demo/execute')

    await service.close()
    service = undefined
    await button('完成初始化').click()
    await expect(page.getByRole('alert')).toContainText('无法连接本机 Web API')
    service = await start(Number(url.port))
    await button('重新检查').click()
    await expect(button('完成初始化')).toBeEnabled()
    await expect(page.getByRole('alert')).toContainText('已重新连接')
    await expect(field('Worker')).toHaveValue('local-gateway/demo/execute')
    assert.equal(writes.length, 1)
    await button('完成初始化').click()
    await expect(page).toHaveURL(url.href + '#/dash')
    assert.equal(writes.length, 2)
    assert(writes[0] && writes[0] === writes[1])
    assert.deepEqual(errors, [])
    await page.close()
    await service.close()
    service = undefined
    service = await start()
    const status = await (await fetch(new URL('/api/setup/status', service.url))).json()
    assert.equal(status.needsSetup, false)
    assert.equal(status.availableModelCount, 3)
    const settings = await (await fetch(new URL('/api/settings', service.url))).json()
    assert.equal(settings.allocation.mode, 'separate')
    assert.deepEqual(settings.allocation.assignment, {
      shared: 'local-gateway/demo/chat',
      pi: 'local-gateway/demo/chat',
      planner: 'local-gateway/demo/plan',
      worker: 'local-gateway/demo/execute',
    })
    const config = JSON.parse(await readFile(join(home, 'pi', 'models.json'), 'utf8'))
    assert.equal(config.providers['local-gateway'].models.length, 3)
    assert(config.providers['local-gateway'].apiKey === 'fixture-native-only')
    assert(!JSON.stringify(settings).includes('fixture-native-only'))
  },
)
