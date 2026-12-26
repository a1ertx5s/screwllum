import { http } from 'msw'
import type { S } from '../api/client'
import {
  base,
  db,
  now,
  json,
  fail,
  conflict,
  matches,
  paramsOf,
  page,
  writeOnce,
  inRange,
  includesSearch,
} from './store'

type Grant = S['Engagement']
type Input = S['EngagementInput']
function effective(grant: Grant, disabled = grant.status === 'disabled'): Grant {
  const day = now().slice(0, 10)
  const status = disabled
    ? 'disabled'
    : day < grant.validFrom
      ? 'scheduled'
      : day > grant.validTo
        ? 'expired'
        : Date.parse(grant.validTo) - Date.parse(day) <= 7 * 86400000
          ? 'expiring'
          : 'active'
  const reason = {
    scheduled: '尚未生效',
    expired: '已过期',
    disabled: '已停用',
    active: null,
    expiring: null,
  }[status]
  const taskIds = db.tasks.filter((t) => t.engagementId === grant.engagementId).map((t) => t.taskId)
  return { ...grant, status, reason, usable: !reason, taskIds }
}
export function grants() {
  const latest = new Map<string, Grant>()
  for (const { snapshot: s } of db.grantHistory)
    if (!latest.has(s.engagementId)) latest.set(s.engagementId, effective(s))
  return Array.from(latest.values()).sort(
    (a, b) => Number(b.usable) - Number(a.usable) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
  )
}
export function availableGrants(): S['EngagementOption'][] {
  return grants().map(
    ({
      engagementId,
      name,
      version,
      validFrom,
      validTo,
      scope,
      policy,
      exclusions,
      usable,
      reason,
    }) => ({
      snapshot: { engagementId, name, version, validFrom, validTo, scope, policy, exclusions },
      usable,
      reason,
    }),
  )
}
function validDate(s: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().startsWith(s)
  )
}
function valid(g: Input) {
  const field = (value: string, max: number) =>
    typeof value === 'string' && value.trim() && value.length <= max
  return (
    field(g.name, 80) &&
    field(g.owner, 80) &&
    field(g.scope, 2000) &&
    (!g.target || field(g.target, 500)) &&
    (!g.note || field(g.note, 500)) &&
    Array.isArray(g.exclusions) &&
    g.exclusions.every((e) => field(e, 200)) &&
    ['confirm_write', 'read_only'].includes(g.policy) &&
    validDate(g.validFrom) &&
    validDate(g.validTo) &&
    g.validFrom <= g.validTo
  )
}
function record(next: Grant, action: S['EngagementChange']['action']) {
  const snapshot = effective(
    next,
    action === 'disabled' || (action === 'edited' && next.status === 'disabled'),
  )
  db.grantHistory.unshift({ snapshot, action, actor: '操作员', occurredAt: snapshot.updatedAt })
  return snapshot
}
const find = (id: unknown) => grants().find((e) => e.engagementId === id)
const invalid = () => fail(422, '请核对授权名称、负责人、范围、策略和有效期。', 'VALIDATION_FAILED')
export const engagementHandlers = [
  http.get(base + '/engagements', ({ request }) => {
    const q = paramsOf(request)
    return json(
      page(
        grants().filter(
          (e) =>
            (!q.get('status') || e.status === q.get('status')) &&
            inRange(q, e.validFrom, e.validTo) &&
            includesSearch(q, e.name, e.engagementId, e.scope, e.owner, e.target),
        ),
      ),
    )
  }),
  http.get(base + '/engagements/:id', ({ params }) => {
    const grant = find(params.id)
    return grant ? json(grant) : fail()
  }),
  http.get(base + '/engagements/:id/history', ({ params }) => {
    const entries = db.grantHistory.filter((c) => c.snapshot.engagementId === params.id)
    return entries.length ? json(page(entries)) : fail()
  }),
  http.post(base + '/engagements', async ({ request }) => {
    const input = (await request.json()) as Input
    return writeOnce(request, input, (commit) => {
      if (!valid(input)) return invalid()
      const engagementId =
        'AUTH-' +
        String(1 + Math.max(...grants().map((g) => Number(g.engagementId.slice(5))))).padStart(3, '0')
      return commit(
        record(
          {
            ...input,
            engagementId,
            version: 1,
            taskIds: [],
            status: 'active',
            usable: true,
            reason: null,
            updatedAt: now(),
          },
          'created',
        ),
        201,
      )
    })
  }),
  http.put(base + '/engagements/:id', async ({ request, params }) => {
    const input = (await request.json()) as Input
    return writeOnce(request, input, (commit) => {
      const g = find(params.id)
      if (!g) return fail()
      if (!matches(g.version, request)) return conflict(g.version)
      if (!valid(input)) return invalid()
      return commit(
        record(
          {
            ...g,
            target: undefined,
            note: undefined,
            ...input,
            engagementId: g.engagementId,
            status: g.status,
            version: g.version + 1,
            updatedAt: now(),
          },
          'edited',
        ),
      )
    })
  }),
  http.put(base + '/engagements/:id/enabled', async ({ request, params }) => {
    const body = (await request.json()) as S['Enabled']
    return writeOnce(request, body, (commit) => {
      const g = find(params.id)
      if (!g) return fail()
      if (!matches(g.version, request)) return conflict(g.version)
      if (typeof body.enabled !== 'boolean') return invalid()
      if (body.enabled === (g.status !== 'disabled')) return commit(g)
      return commit(
        record(
          { ...g, version: g.version + 1, updatedAt: now() },
          body.enabled ? 'enabled' : 'disabled',
        ),
      )
    })
  }),
]
