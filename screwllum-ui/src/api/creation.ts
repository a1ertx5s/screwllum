import { useRef } from 'react'
import { mutationHeaders, type Live } from './client'

// Keep an identical submission's key across manual retries after a lost response.
export function useSubmissionKey() {
  const last = useRef<{ value: string; header: ReturnType<typeof mutationHeaders> } | null>(null)
  return (input: Live['NewSession'] | Live['EngagementInput']) => {
    const value = JSON.stringify(input)
    if (last.current?.value !== value) last.current = { value, header: mutationHeaders() }
    return last.current.header
  }
}

export { choices } from './paging'

export const defaultEnvelope: Live['BudgetEnvelope'] = {
  maxTotalTurns: 45,
  maxTotalToolCalls: 240,
  maxTopups: 2,
}

export function limitBudget(bounds: Live['BudgetBounds'], envelope = defaultEnvelope) {
  return {
    ...bounds,
    max: {
      ...bounds.max,
      turns: Math.min(bounds.max.turns, envelope.maxTotalTurns),
      calls: Math.min(bounds.max.calls, envelope.maxTotalToolCalls),
    },
  }
}

// Build an explicit wire object so a persisted demo configuration cannot leak
// model overrides, local paths, or a message reference into the live request.
export function taskPayload(
  input: Pick<
    Live['NewTask'],
    | 'clientRequestId'
    | 'sessionId'
    | 'attachmentIds'
    | 'name'
    | 'objective'
    | 'kind'
    | 'engagementId'
    | 'engagementVersion'
    | 'defaultsVersion'
  >,
  custom?: Live['BudgetOverrides'],
): Live['NewTask'] {
  const budget: Live['BudgetOverrides'] = {}
  for (const k of ['workers', 'turns', 'calls'] as const)
    if (custom?.[k] !== undefined) budget[k] = custom[k]
  return {
    clientRequestId: input.clientRequestId,
    sessionId: input.sessionId || null,
    attachmentIds: input.sessionId ? input.attachmentIds : [],
    name: input.name.trim(),
    objective: input.objective.trim(),
    kind: input.kind,
    engagementId: input.engagementId,
    engagementVersion: input.engagementVersion,
    defaultsVersion: input.defaultsVersion,
    ...(Object.keys(budget).length ? { overrides: { budget } } : {}),
  }
}

export function safePreview(data: Live['Preview']): Live['Preview'] {
  if (!data.text) return data
  // Do not retain even the raw query result for files with apparent credentials.
  const sensitive =
    /(?:password|passwd|secret|api[-_ ]?key|token|authorization|cookie|密码|密钥|令牌)["']?\s*[:=]|\bbearer\s+\S+|-----BEGIN .*PRIVATE KEY-----|\bsk-[\w-]{12,}/i
  return sensitive.test(data.text)
    ? { ...data, text: null, reason: '检测到可能的敏感字段，已隐藏预览内容。', truncated: false }
    : data
}
