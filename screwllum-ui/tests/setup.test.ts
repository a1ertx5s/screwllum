import { describe, expect, it } from 'vitest'
import {
  apiKeyError,
  allocationErrors,
  fieldErrors,
  initialSetup,
  prepareSetup,
  providerErrors,
} from '../src/api/setup'

function draft() {
  const form = initialSetup({
    needsSetup: true,
    settingsVersion: 7,
    defaultsVersion: 6,
    providerCount: 0,
    availableModelCount: 0,
    defaults: { workers: 2, turns: 45, calls: 88 },
    steps: [],
  })
  form.provider.name = '本机服务'
  form.provider.endpoint = 'https://example.test/v1'
  form.provider.models[0].modelId = ' team/chat/v1 '
  return form
}

describe('first-run settings', () => {
  it('fills all slots from the current shared selection without rewriting the draft', () => {
    const form = draft()
    form.allocation.assignment.worker = 'missing/model'
    form.allocation.options.shared = { temperature: 0, maxTokens: 128 }
    const body = prepareSetup(form)
    expect(body.defaults).toEqual({ workers: 2, turns: 45, calls: 88 })
    expect(body.provider.models[0]).toMatchObject({
      modelId: 'team/chat/v1',
      name: 'team/chat/v1',
      remoteName: 'team/chat/v1',
    })
    expect(body.provider.credentialRef).toBeNull()
    expect(new Set(Object.values(body.allocation.assignment))).toEqual(
      new Set(['local-gateway/team/chat/v1']),
    )
    expect(Object.values(body.allocation.options)).toEqual(Array(4).fill(form.allocation.options.shared))
    expect(form.allocation.assignment.worker).toBe('missing/model')
    expect(body).not.toHaveProperty('preferences')
    expect(body).not.toHaveProperty('autoApprove')
  })
  it('keeps valid per-role selections and replaces a removed model and inactive parameters', () => {
    const form = draft()
    form.provider.models.push({ modelId: 'second', name: '备用', remoteName: 'upstream', enabled: true })
    form.allocation.mode = 'separate'
    form.allocation.options.shared = { temperature: NaN, maxTokens: 0 }
    form.allocation.options.pi = { temperature: 1, maxTokens: 131072 }
    form.allocation.assignment.pi = 'local-gateway/second'
    form.allocation.assignment.planner = 'local-gateway/removed'
    const result = prepareSetup(form)
    expect(result.allocation.assignment.shared).toBe(result.allocation.assignment.pi)
    expect(result.allocation.assignment.planner).toBe('local-gateway/team/chat/v1')
    expect(result.allocation.options.shared).toEqual(form.allocation.options.pi)
    expect(allocationErrors(result)).toEqual({})
    result.defaults = { workers: 1.5, turns: 1001, calls: NaN }
    expect(Object.keys(allocationErrors(result))).toEqual([
      'defaults.workers',
      'defaults.turns',
      'defaults.calls',
    ])
  })
  it('rejects unsafe endpoint forms, duplicate upstream names', () => {
    const { provider } = prepareSetup(draft())
    expect(providerErrors(provider)).toEqual({})
    for (const address of [
      'ftp://example.test',
      'https://example.test#id',
      'https://user@example.test',
      'https://example.test?x=1',
    ]) {
      expect(providerErrors({ ...provider, endpoint: address })).toHaveProperty(['provider.endpoint'])
    }
    provider.models.push({ ...provider.models[0], name: '另一模型', modelId: 'other' })
    expect(providerErrors(provider)).toMatchObject({
      'provider.models.1.remoteName': expect.any(String),
    })
  })
  it('places the optional secret only at the setup root and omits empty values', () => {
    const form = draft()
    expect(prepareSetup(form)).not.toHaveProperty('apiKey')
    form.apiKey = ' sk-test-only '
    const result = prepareSetup(form)
    expect(result.apiKey).toBe('sk-test-only')
    expect(result.provider.credentialRef).toBeNull()
    expect(result.provider).not.toHaveProperty('apiKey')
    expect(apiKeyError('  ')).toBeTruthy()
    expect(apiKeyError('a'.repeat(2048))).toBeFalsy()
    expect(apiKeyError('a'.repeat(2049))).toBeTruthy()
    expect(fieldErrors([{ field: 'apiKey', reason: 'sk-test-only' }], 'shared').apiKey).not.toContain(
      'sk-test-only',
    )
  })
  it('maps nested and unprefixed API field paths to visible controls', () => {
    expect(
      fieldErrors(
        [
          { field: 'models[1].modelId', reason: '重复' },
          { field: 'assignment.pi', reason: '不可用' },
          { field: 'body.defaults.turns', reason: '越界' },
          { field: 'name', reason: '已占用' },
        ],
        'shared',
      ),
    ).toEqual({
      'provider.models.1.modelId': '重复',
      'allocation.assignment.shared': '不可用',
      'defaults.turns': '越界',
      'provider.name': '已占用',
    })
  })
})
