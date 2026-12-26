import { http } from 'msw'
import type { S } from '../api/client'
import { base, db, now, json, fail, matches, conflict, writeOnce } from './store'
import { config, initialSettings, options } from './fixtures'
import { download } from './archive'
type Settings = S['Settings']
type Provider = S['Provider']
type Impact = S['ImpactInput']
const slots = ['shared', 'pi', 'planner', 'worker'] as const
const root = base + '/settings'
const invalid = (message: string) => fail(422, message, 'VALIDATION_FAILED')
export function models(providers = db.settings.providers): S['ModelOption'][] {
  return providers.flatMap((p) =>
    p.models.map((m) => ({
      modelId: m.modelId,
      label: m.name,
      providerId: p.providerId,
      available: p.enabled && m.enabled,
      reason: !p.enabled ? '服务商已停用' : m.enabled ? null : '模型已停用',
    })),
  )
}
export function defaults(): S['ResolvedConfig'] {
  const { allocation: a, defaults: budget, defaultsVersion, providers } = db.settings
  const ids = { ...config.models },
    parameters = { ...config.parameters }
  for (const role of ['pi', 'planner', 'worker'] as const) {
    const key = a.mode === 'shared' ? 'shared' : role
    ids[role] = a.assignment[key]
    parameters[role] = a.options[key]
  }
  const modelSnapshots = models()
    .filter((m) => Object.values(ids).includes(m.modelId))
    .map((m) => ({
      modelId: m.modelId,
      modelName: m.label,
      providerId: m.providerId,
      providerName: providers.find((p) => p.providerId === m.providerId)!.name,
    }))
  return {
    source: 'inherited',
    models: ids,
    parameters,
    budget,
    defaultsVersion,
    modelSnapshots,
    unavailableModelIds: [],
  }
}
function check(p: Provider): S['ProviderCheck'] {
  const fields: S['FieldError'][] = []
  const add = (field: string, reason: string) => fields.push({ field, reason })
  const others = db.settings.providers.filter((x) => x.providerId !== p.providerId)
  if (
    !p.providerId ||
    !p.name.trim() ||
    p.name.length > 80 ||
    others.some((x) => x.name === p.name.trim())
  )
    add('name', '请填写唯一的服务商名称。')
  if (!['openai_compatible', 'openai_responses', 'anthropic_messages', 'ollama'].includes(p.protocol))
    add('protocol', '请选择支持的协议。')
  if (!URL.canParse(p.endpoint) || !/^https?:\/\/[^?#@\s]+$/.test(p.endpoint) || p.endpoint.length > 512)
    add('endpoint', '请输入 HTTP(S) 基础地址，不含账号、查询串或片段。')
  if (
    p.credentialRef &&
    (!/^[\p{L}\p{N}_.:/-]{1,128}$/u.test(p.credentialRef) || /^sk-/i.test(p.credentialRef))
  )
    add('credentialRef', '只填写凭据引用名，请勿粘贴实际密钥。')
  if (!p.models.length) add('models', '至少添加一个模型。')
  const ids = new Set(models(others).map((m) => m.modelId))
  const names = new Set<string>()
  for (const m of p.models) {
    if (
      !m.modelId ||
      ids.has(m.modelId) ||
      names.has(m.name.trim()) ||
      !m.name.trim() ||
      !m.remoteName.trim()
    )
      add('models', '模型名称及远端标识不能为空，同一服务商的模型名称不可重复。')
    ids.add(m.modelId)
    names.add(m.name.trim())
  }
  return { fields, valid: !fields.length }
}
function candidate(i: Impact) {
  const current = db.settings.providers
  if (i.action === 'reset') return initialSettings().providers
  if (i.action === 'remove') return current.filter((p) => p.providerId !== i.providerId)
  if (i.action === 'save' && i.provider) {
    const next = i.provider
    return current.some((p) => p.providerId === next.providerId)
      ? current.map((p) => (p.providerId === next.providerId ? next : p))
      : [...current, next]
  }
  return current
}
function impact(i: Impact): S['SettingsImpact'] {
  const s = db.settings,
    providers = candidate(i)
  const alternatives = models(providers).filter((m) => m.available)
  const valid = (id: string) => alternatives.some((m) => m.modelId === id)
  const affectedSlots = slots.filter(
    (k) =>
      !valid(s.allocation.assignment[k]) ||
      i.action === 'reset' ||
      (i.action === 'allocate' &&
        (s.allocation.mode !== i.allocation?.mode ||
          s.allocation.assignment[k] !== i.allocation?.assignment[k] ||
          JSON.stringify(s.allocation.options[k]) !== JSON.stringify(i.allocation?.options[k]))),
  )
  const affectedTaskIds = db.tasks
    .filter((t) =>
      Object.values((db.configs[t.taskId] ?? config).models).some(
        (id) => !valid(id) && models().some((m) => m.modelId === id && m.available),
      ),
    )
    .map((t) => t.taskId)
  const blockingReasons: string[] = []
  if (!alternatives.length) blockingReasons.push('至少保留一个可用模型。')
  if (i.action === 'save' && i.provider)
    blockingReasons.push(...check(i.provider).fields.map((f) => f.reason))
  if (i.action === 'allocate' && (!i.allocation || !validAllocation(i.allocation, providers)))
    blockingReasons.push('请核对角色分配、温度和输出上限。')
  return { version: s.version, affectedSlots, affectedTaskIds, alternatives, blockingReasons }
}
function validAllocation(allocation: S['Allocation'], providers: Provider[]) {
  return (
    ['shared', 'separate'].includes(allocation.mode) &&
    slots.every((k) => {
      const p = allocation.options[k]
      return (
        p &&
        Number.isFinite(p.temperature) &&
        p.temperature >= 0 &&
        p.temperature <= 1 &&
        Number.isInteger(p.maxTokens) &&
        p.maxTokens >= 128 &&
        p.maxTokens <= 131072 &&
        models(providers).some((m) => m.available && m.modelId === allocation.assignment[k])
      )
    })
  )
}
function change(request: Request, input: unknown, apply: (s: Settings) => string | void) {
  return writeOnce(request, input, (commit) => {
    if (!matches(db.settings.version, request)) return conflict(db.settings.version)
    const next = structuredClone(db.settings)
    const error = apply(next)
    if (error) return invalid(error)
    if (!validAllocation(next.allocation, next.providers))
      return invalid('请为受影响的分配选择可用的替代模型。')
    next.version = db.settings.version + 1
    const effective = (value: Settings) =>
      JSON.stringify([value.providers, value.allocation, value.defaults])
    next.defaultsVersion =
      db.settings.defaultsVersion + Number(effective(next) !== effective(db.settings))
    next.updatedAt = now()
    db.settings = next
    return commit(next)
  })
}
function replaceProviders(request: Request, body: S['SaveProvider'] | S['RemoveProvider'], i: Impact) {
  return change(request, body, (s) => {
    const reasons = impact(i).blockingReasons
    if (reasons.length) return reasons.join(' ')
    s.providers = candidate(i)
    if (body.replacements) s.allocation.assignment = body.replacements
    return
  })
}
export const settingsHandlers = [
  http.get(root, () => json(db.settings)),
  http.get(root + '/export', () => download('settings.json', JSON.stringify(db.settings, null, 2))),
  http.post(root + '/providers/validate', async ({ request }) =>
    json(check((await request.json()) as Provider)),
  ),
  http.post(root + '/impact', async ({ request }) => json(impact((await request.json()) as Impact))),
  http.post(root + '/providers', async ({ request }) => {
    const p = (await request.json()) as Provider
    return change(request, p, (s) => {
      if (s.providers.some((x) => x.providerId === p.providerId)) return '服务商编号已存在。'
      const errors = check(p).fields
      if (errors.length) return errors.map((e) => e.reason).join(' ')
      s.providers.push(p)
    })
  }),
  http.put(root + '/providers/:id', async ({ request, params }) => {
    const body = (await request.json()) as S['SaveProvider']
    if (
      body.provider.providerId !== params.id ||
      !db.settings.providers.some((p) => p.providerId === params.id)
    )
      return fail()
    return replaceProviders(request, body, { action: 'save', provider: body.provider })
  }),
  http.post(root + '/providers/:id/remove', async ({ request, params }) => {
    const body = (await request.json()) as S['RemoveProvider']
    if (!db.settings.providers.some((p) => p.providerId === params.id)) return fail()
    return replaceProviders(request, body, { action: 'remove', providerId: String(params.id) })
  }),
  http.put(root + '/allocation', async ({ request }) => {
    const body = (await request.json()) as S['Allocation']
    return change(request, body, (s) => {
      s.allocation = body
      return
    })
  }),
  http.put(root + '/defaults', async ({ request }) => {
    const body = (await request.json()) as S['Budget']
    return change(request, body, (s) => {
      for (const key of ['workers', 'turns', 'calls'] as const)
        if (
          !Number.isInteger(body[key]) ||
          body[key] < options.bounds.min[key] ||
          body[key] > options.bounds.max[key]
        )
          return '预算超出范围。'
      s.defaults = body
    })
  }),
  http.put(root + '/preferences', async ({ request }) => {
    const body = (await request.json()) as S['Preferences']
    return change(request, body, (s) => {
      if (
        ![
          'dash',
          'sessions',
          'tasks',
          'access',
          'reviews',
          'library',
          'issues',
          'wiki',
          'reports',
          'settings',
        ].includes(body.start) ||
        !['enter', 'ctrl'].includes(body.shortcut)
      )
        return '请核对启动页和发送快捷键。'
      for (const k of Object.keys(s.preferences) as (keyof S['Preferences'])[])
        if (typeof s.preferences[k] !== typeof body[k]) return '偏好设置不完整。'
      s.preferences = body
    })
  }),
  http.post(root + '/reset', ({ request }) =>
    change(request, null, (s) => {
      Object.assign(s, initialSettings())
      return
    }),
  ),
]
