import { afterEach, describe, it, expect } from 'vitest'
import { cache, type Live } from '../src/api/client'
import {
  applyLiveEvent,
  mergeMessage,
  messageKey,
  rememberTurn,
  roomKey,
  turnKey,
} from '../src/api/liveEvents'

const ids = { sessionId: 'room', turnId: 'turn', taskId: 'task' }
const at = '2026-12-26T10:00:00Z'
const frame = { ...ids, occurredAt: at, nodeId: null, eventId: 'event' }
const assistant: Live['Message'] = {
  ...ids,
  messageId: 'assistant',
  role: 'assistant',
  sequence: 2,
  version: 1,
  state: 'streaming',
  text: '',
  lastIndex: 0,
  createdAt: at,
  citations: [],
  links: [],
  replyTo: null,
  attachmentIds: [],
}
const original = { pages: [{ items: [assistant], total: 1, nextCursor: null }], pageParams: [undefined] }
const delta = (index: number): Live['AssistantDeltaEvent'] => ({
  ...frame,
  type: 'assistant.delta',
  payload: { messageId: assistant.messageId, index, text: String(index) },
})
const node: Live['Node'] = {
  taskId: 'task',
  nodeId: 'planner',
  role: 'planner',
  round: 1,
  modelId: 'demo',
  version: 3,
  status: 'running',
  updatedAt: at,
  label: 'Planner',
  assignment: '整理清单',
  waitReason: null,
  approvalId: null,
}
const nodeFrame = { ...frame, turnId: null, nodeId: node.nodeId }
afterEach(() => cache.clear())
describe('MVP event projection', () => {
  it('accepts only consecutive deltas and lets a complete message replace the partial body', () => {
    const one = mergeMessage(original, delta(1))!
    expect(mergeMessage(one, delta(1))).toBe(one)
    expect(mergeMessage(one, delta(3))).toBeNull()
    expect(mergeMessage(one, { ...delta(2), turnId: 'unrelated' })).toBeNull()
    const two = mergeMessage(one, delta(2))!
    expect(two.pages[0].items[0].text).toBe('12')
    const full = mergeMessage(two, {
      ...frame,
      type: 'assistant.message',
      payload: { ...assistant, version: 4, state: 'complete', text: '完整回复', lastIndex: 2 },
    })!
    expect(full.pages[0].items[0].text).toBe('完整回复')
    expect(mergeMessage(full, delta(3))).toBe(full)
  })
  it('updates only matching scopes and marks a missing index for a new snapshot', async () => {
    const keys = [
      ['all', null],
      ['task', 'task'],
      ['session', null],
      ['task', 'other'],
    ].map((k) => [...messageKey('room'), ...k])
    keys.forEach((k) => cache.setQueryData(k, original))
    await applyLiveEvent(delta(1))
    expect(keys.map((k) => cache.getQueryData<typeof original>(k)!.pages[0].items[0].text)).toEqual([
      '1',
      '1',
      '',
      '',
    ])
    await applyLiveEvent(delta(3))
    expect(keys.map((k) => cache.getQueryState(k)?.isInvalidated)).toEqual([true, true, false, false])
  })
  it('cannot reopen a finished turn with a late queued receipt', () => {
    const turn: Live['Turn'] = {
      ...ids,
      status: 'streaming',
      version: 2,
      attempt: 1,
      retryable: false,
      userMessageId: 'user',
      assistantMessageId: 'assistant',
      reason: null,
    }
    const key = roomKey('room')
    cache.setQueryData(key, { activeTurn: null })
    rememberTurn(turn)
    expect(cache.getQueryData<Live['SessionDetail']>(key)?.activeTurn).toEqual(turn)
    rememberTurn({ ...turn, status: 'interrupted', version: 3, retryable: true })
    rememberTurn({ ...turn, status: 'queued', version: 1 })
    expect(cache.getQueryData<Live['SessionDetail']>(key)?.activeTurn).toBeNull()
    expect(cache.getQueryData(turnKey('room', 'turn'))).toMatchObject({
      status: 'interrupted',
      retryable: true,
    })
  })
  it('honors node versions and invalidates an unknown topology', async () => {
    const key = ['execution', 'task']
    cache.setQueryData(key, { nodes: [node] })
    const change = (payload: Live['Node']) =>
      applyLiveEvent({ ...nodeFrame, nodeId: payload.nodeId, type: 'execution.node_updated', payload })
    await change({ ...node, status: 'completed', version: 4 })
    await change(node)
    expect(cache.getQueryData<Live['Execution']>(key)?.nodes[0].status).toBe('completed')
    await change({ ...node, nodeId: 'worker' })
    expect(cache.getQueryState(key)?.isInvalidated).toBe(true)
  })
  it('keeps records unique, in sequence and in the correct round', async () => {
    const key = ['live-node', 'task', 'planner', 1, undefined]
    const other = ['live-node', 'task', 'planner', 2, undefined]
    for (const k of [key, other])
      cache.setQueryData(k, {
        pages: [{ items: [], nextCursor: null, total: 0 }],
        pageParams: [undefined],
      })
    for (const sequence of [2, 1, 2]) {
      const eventId = 'record-' + sequence
      await applyLiveEvent({
        ...nodeFrame,
        eventId,
        type: 'execution.message',
        payload: {
          taskId: 'task',
          nodeId: 'planner',
          eventId,
          round: 1,
          sequence,
          occurredAt: at,
          sender: 'Pi',
          receiver: 'Planner',
          kind: 'progress',
          summary: '进度',
          links: [],
        },
      })
    }
    const records = (k: unknown[]) =>
      cache.getQueryData<{ pages: Live['NodeRecordPage'][] }>(k)!.pages[0].items
    expect(records(key).map((r) => r.sequence)).toEqual([1, 2])
    expect(records(other)).toHaveLength(0)
  })
})
