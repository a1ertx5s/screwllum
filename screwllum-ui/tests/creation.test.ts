import { describe, expect, it } from 'vitest'
import { choices, limitBudget, safePreview, taskPayload } from '../src/api/creation'

const draft = {
  clientRequestId: 'submission',
  sessionId: 'room',
  attachmentIds: ['a'],
  name: ' 复核 ',
  objective: '  核对资料  ',
  kind: 'general' as const,
  defaultsVersion: 2,
  engagementId: 'grant',
  engagementVersion: 3,
  localPaths: ['unused'],
  sourceMessageId: 'old-message',
  overrides: { models: { pi: 'unused' } },
}

describe('live creation', () => {
  it('keeps only the MVP fields and supplied budget on retry', () => {
    const request = taskPayload(draft, { turns: 5 })
    expect(request).toEqual({
      clientRequestId: 'submission',
      sessionId: 'room',
      attachmentIds: ['a'],
      name: '复核',
      objective: '核对资料',
      kind: 'general',
      defaultsVersion: 2,
      engagementId: 'grant',
      engagementVersion: 3,
      overrides: { budget: { turns: 5 } },
    })
    expect(taskPayload(request, request.overrides?.budget)).toEqual(request)
  })
  it('creates an implicit room with no reference or empty overrides', () => {
    const request = taskPayload({ ...draft, sessionId: null }, {})
    expect(request.attachmentIds).toEqual([])
    expect(request).not.toHaveProperty('overrides')
    expect(request).not.toHaveProperty('sourceMessageId')
  })
  it('intersects server bounds with the per-task envelope without changing the default options', () => {
    const bounds = {
      min: { workers: 1, turns: 3, calls: 1 },
      max: { workers: 8, turns: 200, calls: 300 },
    }
    expect(limitBudget(bounds).max).toEqual({ workers: 8, turns: 45, calls: 240 })
    expect(limitBudget(bounds, { maxTotalTurns: 600, maxTotalToolCalls: 50, maxTopups: 0 }).max).toEqual(
      { workers: 8, turns: 200, calls: 50 },
    )
    expect(bounds.max.calls).toBe(300)
  })
  it('retains all choices across opaque cursors', async () => {
    const result = await choices(async (cursor) =>
      cursor
        ? { items: ['last'], total: 2, nextCursor: null }
        : { items: ['first'], total: 2, nextCursor: 'next' },
    )
    expect(result.items).toEqual(['first', 'last'])
  })
  it('suppresses likely secrets and preserves plain text and unsupported preview reasons', () => {
    const plain = { state: 'ready' as const, text: '归档文件', truncated: true, reason: null }
    expect(safePreview(plain)).toEqual(plain)
    const unsupported = { ...plain, state: 'unsupported' as const, text: null, reason: '非文本' }
    expect(safePreview(unsupported)).toEqual(unsupported)
    for (const text of [
      'password=sample',
      '{"apiKey":"demo"}',
      'Authorization: Bearer sample',
      '密钥: demo',
    ]) {
      expect(safePreview({ ...plain, text }).text).toBeNull()
    }
  })
})
