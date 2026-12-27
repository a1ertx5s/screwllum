import { test, expect } from '@playwright/test'

test('首次初始化适配手机，校验配置并在刷新后保留独立模拟工作区', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const noOverflow = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const field = (name: string) => page.getByLabel(name, { exact: true })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/?setup=1#/tasks/new')
  await expect(page.locator('h1')).toHaveText('配置模型服务商')
  await expect(page).toHaveURL(/#\/setup$/)
  await noOverflow()
  await field('服务商名称').fill('演示网关')
  await field('接口协议').selectOption('ollama')
  await field('接口地址').fill('https://user@example.test/v1?bad')
  await field('API Key').fill('x'.repeat(2049))
  await button('下一步').click()
  for (const name of ['接口地址', 'API Key', '模型编号'])
    await expect(field(name)).toHaveAttribute('aria-invalid', 'true')
  await field('API Key').clear()
  await field('接口地址').fill('http://127.0.0.1:11434')
  await field('模型编号').fill('local/test')
  await button('添加模型').click()
  await field('模型编号').last().fill('local/test')
  await button('下一步').click()
  await expect(field('模型编号').last()).toHaveAttribute('aria-invalid', 'true')
  await button('删除模型 2').click()
  await button('下一步').click()
  await expect(field('统一模型')).toHaveValue('local-gateway/local/test')
  await field('统一模型 温度').fill('2')
  await field('统一模型 最大输出 Tokens').fill('127')
  await field('并行上限').fill('9')
  await field('执行轮次').fill('2')
  await field('工具调用').fill('0')
  await button('完成初始化').click()
  await expect(page.locator('[aria-invalid=true]')).toHaveCount(5)
  await button('按模块分配').click()
  await noOverflow()
  await field('并行上限').fill('2')
  await field('执行轮次').fill('23')
  await field('工具调用').fill('100')
  await button('上一步').click()
  await expect(field('接口地址')).toHaveValue('http://127.0.0.1:11434')
  await button('下一步').click()
  await button('完成初始化').click()
  await expect(page).toHaveURL(/\?setup=1#\/dash$/)
  await page.reload()
  await expect(page.locator('.metrics')).toBeVisible()
  await page.goto('/?setup=1#/settings/providers')
  await expect(page.getByRole('main')).toContainText('演示网关')
  await page.goto('/?setup=1#/settings/defaults')
  await expect(page.locator('.fields-three input').nth(1)).toHaveValue('23')
  await page.goto('/#/settings/providers')
  await expect(page.getByRole('main')).toContainText('本地示例')
  await expect(page.getByRole('main')).not.toContainText('演示网关')
})

test('模拟初始化接口校验版本、四个复合键、幂等和已完成状态', async ({ page }) => {
  await page.goto('/?setup=1')
  await expect(page.locator('h1')).toHaveText('配置模型服务商')
  const results = await page.evaluate(async () => {
    const read = async (path: string) => (await fetch('/api/' + path)).json()
    const state = await read('setup/status')
    const mode = await read('settings/approval-mode')
    const slot = { temperature: 0.3, maxTokens: 4096 }
    const id = 'local-gateway/chat/simple'
    const body = {
      provider: {
        providerId: 'local-gateway',
        name: '演示服务',
        endpoint: 'https://models.example.test',
        protocol: 'openai_responses',
        credentialRef: null,
        enabled: true,
        models: [{ modelId: 'chat/simple', name: '示例', remoteName: 'chat/simple', enabled: true }],
      },
      allocation: {
        mode: 'shared',
        assignment: { shared: id, pi: id, planner: id, worker: 'chat/simple' },
        options: { shared: slot, pi: slot, planner: slot, worker: slot },
      },
      defaults: state.defaults,
    }
    const send = async (version: number, key: string) => {
      const r = await fetch('/api/setup/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'If-Match': '"' + version + '"',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
      })
      return r.status
    }
    const v = state.settingsVersion
    const responses = [await send(v, ''), await send(v + 1, 'version'), await send(v, 'bare')]
    body.allocation.assignment.worker = id
    responses.push(await send(v, 'retry'), await send(v, 'retry'), await send(v + 1, 'other'))
    return {
      responses,
      state,
      after: await read('setup/status'),
      mode,
      updated: await read('settings/approval-mode'),
    }
  })
  expect(results.responses).toEqual([400, 412, 422, 200, 200, 409])
  expect(results.mode).toEqual(results.updated)
  expect(results.state.needsSetup).toBe(true)
  expect(results.after).toMatchObject({
    needsSetup: false,
    settingsVersion: results.state.settingsVersion + 1,
    providerCount: 1,
  })
})

test('模拟模式可勾选模型、更新密钥，浏览器持久数据中没有明文', async ({ page }) => {
  const sample = 'sk-browser-fixture-' + crypto.randomUUID()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const secret = page.getByLabel('API Key', { exact: true })
  const noStoredSecret = async () => {
    const stored = await page.evaluate(() =>
      JSON.stringify([sessionStorage, localStorage, location.href, document.body.innerText]),
    )
    expect(stored.includes(sample)).toBe(false)
  }
  await page.goto('/?setup=1#/setup')
  await page.getByLabel('服务商名称').fill('测试网关')
  await page.getByLabel('接口地址').fill('https://models.example.test/v1')
  await secret.fill(sample)
  await button('获取模型列表').click()
  await page.getByLabel('Demo Planner').check()
  await page.getByLabel('Demo Chat').check()
  await button('添加所选模型').click()
  await expect(page.getByLabel('模型编号')).toHaveCount(2)
  await button('下一步').click()
  await button('完成初始化').click()
  await expect(page.locator('.metrics')).toBeVisible()
  await noStoredSecret()
  await page.goto('/?setup=1#/settings/providers')
  await page.reload()
  await expect(page.locator('.provider-card')).toContainText('已配置密钥')
  await button('编辑服务商').click()
  await expect(secret).toHaveValue('')
  await secret.fill(sample + '-updated')
  await button('校验并继续').click()
  await button('确认应用').click()
  await expect(page.locator('.saved')).toContainText('v3')
  await noStoredSecret()
})
