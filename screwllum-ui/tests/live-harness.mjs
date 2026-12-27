import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'
import { createHarness } from '../../packages/web-api/dist/test/scripted-harness.js'

export function seedLegacyModels(home) {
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
}

export async function openLive(t, options) {
  const h = await createHarness(options)
  let vite, browser
  const original = process.env.VITE_API_BASE
  t.after(async () => {
    await browser?.close()
    await vite?.close()
    await h.close()
    if (original === undefined) delete process.env.VITE_API_BASE
    else process.env.VITE_API_BASE = original
  })
  process.env.VITE_API_BASE = h.base + '/api'
  vite = await createServer({
    mode: 'live',
    server: { host: '127.0.0.1', port: 0, open: false, hmr: false },
    logLevel: 'error',
    cacheDir: h.workspace.path('vite'),
  })
  await vite.listen()
  const url = vite.resolvedUrls.local[0]
  browser = await chromium.launch({ channel: process.env.PW_CHANNEL || 'chrome' })
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  const errors = [],
    requests = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    if (req.url().includes('/api/')) requests.push(req)
  })
  page.setDefaultTimeout(8000)
  const shot = async (name) => {
    if (process.env.LIVE_SHOTS)
      await page.screenshot({
        path: join(process.env.LIVE_SHOTS, name + '.png'),
        animations: 'disabled',
      })
  }
  return {
    h,
    url,
    page,
    errors,
    requests,
    shot,
    button: (name) => page.getByRole('button', { name, exact: true }),
    visit: (path) => page.goto(url + '#/' + path),
    label: (name) => page.getByLabel(name, { exact: true }),
    receipt: (path) =>
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(path)),
  }
}
