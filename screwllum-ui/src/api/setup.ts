import { unwrap, web, type Live } from './client'

export type Setup = Live['SetupCompletion']
export type Status = Live['SetupStatus']
export type Slot = keyof Live['Assignments']
export const slots = ['shared', 'pi', 'planner', 'worker'] as const
export const protocols = {
  openai_compatible: 'OpenAI Compatible',
  openai_responses: 'OpenAI Responses',
  anthropic_messages: 'Anthropic Messages',
  ollama: 'Ollama',
}
export const limits = {
  workers: [1, 8],
  turns: [3, 1000],
  calls: [1, 10000],
  temperature: [0, 1],
  maxTokens: [128, 131072],
} as const

export async function readSetup() {
  const status = await unwrap(
    web.GET('/setup/status', { cache: 'no-store', signal: AbortSignal.timeout(15000) }),
  )
  if (
    typeof status.needsSetup !== 'boolean' ||
    !Number.isSafeInteger(status.settingsVersion) ||
    !status.defaults ||
    !Array.isArray(status.steps)
  )
    throw new Error('初始化状态不完整')
  return status
}

export const emptyModel = (): Live['ProviderModel'] => ({
  modelId: '',
  name: '',
  remoteName: '',
  enabled: true,
})
export function initialSetup(status: Status): Setup {
  const params = { temperature: 0.3, maxTokens: 4096 }
  return {
    provider: {
      providerId: status.providerCount ? 'gateway-' + crypto.randomUUID().slice(0, 8) : 'local-gateway',
      name: '',
      protocol: 'openai_compatible',
      endpoint: '',
      credentialRef: null,
      enabled: true,
      models: [emptyModel()],
    },
    allocation: {
      mode: 'shared',
      assignment: { shared: '', pi: '', planner: '', worker: '' },
      options: { shared: params, pi: params, planner: params, worker: params },
    },
    defaults: status.defaults,
  }
}

export function normalizeProvider(p: Setup['provider']): Setup['provider'] {
  return {
    ...p,
    providerId: p.providerId.trim(),
    name: p.name.trim(),
    endpoint: p.endpoint.trim(),
    credentialRef: null,
    models: p.models.map((m) => ({
      ...m,
      modelId: m.modelId.trim(),
      name: m.name.trim() || m.modelId.trim(),
      remoteName: m.remoteName.trim() || m.modelId.trim(),
    })),
  }
}

export function modelKeys(p: Setup['provider']) {
  return p.models.map((m) => p.providerId + '/' + m.modelId)
}

// Keep inactive slots valid too, including after a model is renamed or removed.
export function prepareSetup(draft: Setup): Setup {
  const provider = normalizeProvider(draft.provider)
  const keys = modelKeys(provider)
  const { mode, assignment, options } = draft.allocation
  const allocation = { mode, assignment: { ...assignment }, options: { ...options } }
  for (const slot of slots) {
    const source = mode === 'shared' ? 'shared' : slot === 'shared' ? 'pi' : slot
    allocation.assignment[slot] = keys.includes(assignment[source]) ? assignment[source] : keys[0]
    allocation.options[slot] = options[source]
  }
  const apiKey = draft.apiKey?.trim()
  return { provider, allocation, defaults: draft.defaults, ...(apiKey ? { apiKey } : {}) }
}

export type Errors = Record<string, string>
export function endpointError(endpoint: string) {
  if (!URL.canParse(endpoint) || !/^https?:\/\/[^?#@\s]+$/.test(endpoint) || endpoint.length > 512)
    return '请填写 HTTP(S) 基础地址，不含账号、查询参数或片段。'
}
export function apiKeyError(value?: string) {
  if (value && (!value.trim() || value.length > 2048 || /[\r\n]/.test(value)))
    return '请填写有效的 API Key，最多 2048 个字符。'
}
export function hasCredential(p: Setup['provider']) {
  return p.credentialRef === 'pi:' + p.providerId
}
export function providerErrors(p: Setup['provider']): Errors {
  const errors: Errors = {}
  if (!p.name || p.name.length > 80) errors['provider.name'] = '请填写服务商名称，最多 80 个字符。'
  if (!p.providerId || /[\s/]/.test(p.providerId) || p.providerId.length > 128)
    errors['provider.providerId'] = '请填写编号，不能包含空格或斜杠。'
  if (!Object.hasOwn(protocols, p.protocol)) errors['provider.protocol'] = '请选择协议。'
  const invalidEndpoint = endpointError(p.endpoint)
  if (invalidEndpoint) errors['provider.endpoint'] = invalidEndpoint
  if (!p.enabled || !p.models.some((m) => m.enabled))
    errors['provider.models'] = '至少需要一个启用的模型。'
  for (const field of ['modelId', 'name', 'remoteName'] as const) {
    const seen = new Set<string>()
    p.models.forEach((m, i) => {
      const key = `provider.models.${i}.${field}`
      const value = m[field]
      const max = field === 'name' ? 80 : 128
      if (!value) errors[key] = '请填写此项。'
      else if (value.length > max) errors[key] = '最多 ' + max + ' 个字符。'
      else if (field === 'remoteName' && /\s/.test(value)) errors[key] = '上游模型标识不能包含空格。'
      else if (seen.has(value)) errors[key] = '与其他模型重复，请修改。'
      seen.add(value)
    })
  }
  return errors
}
export function allocationErrors({ provider, allocation, defaults }: Setup): Errors {
  const errors: Errors = {}
  function check(path: string, key: keyof typeof limits, value: number) {
    const [min, max] = limits[key]
    const integer = key !== 'temperature'
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))
      errors[path + '.' + key] = `请输入 ${min} 到 ${max} 之间的${integer ? '整数' : '数值'}。`
  }
  const keys = modelKeys(provider)
  for (const slot of slots) {
    if (!keys.includes(allocation.assignment[slot]))
      errors['allocation.assignment.' + slot] = '请选择有效的服务商和模型。'
    for (const k of ['temperature', 'maxTokens'] as const)
      check('allocation.options.' + slot, k, allocation.options[slot]?.[k])
  }
  for (const k of ['workers', 'turns', 'calls'] as const) check('defaults', k, defaults[k])
  return errors
}

export function fieldErrors(fields: Live['FieldError'][], mode: Live['Allocation']['mode']) {
  const errors: Errors = {}
  for (const { field, reason } of fields) {
    let path = field.replace(/\[(\d+)\]/g, '.$1').replace(/^body\./, '')
    if (/^(providerId|name|protocol|endpoint|credentialRef|models|enabled)(\.|$)/.test(path))
      path = 'provider.' + path
    if (/^(assignment|options|mode)(\.|$)/.test(path)) path = 'allocation.' + path
    if (/^(workers|turns|calls)$/.test(path)) path = 'defaults.' + path
    if (mode === 'shared')
      path = path.replace(
        /^allocation\.(assignment|options)\.(pi|planner|worker)\b/,
        'allocation.$1.shared',
      )
    else path = path.replace(/^allocation\.(assignment|options)\.shared\b/, 'allocation.$1.pi')
    errors[path] = path === 'apiKey' ? '请检查 API Key 后重新提交。' : reason
  }
  return errors
}
