import { choices } from './paging'
import createClient from 'openapi-fetch'
import { QueryClient, useQuery } from '@tanstack/react-query'
import type { components, paths } from './schema'
import type { components as Mvp, paths as MvpPaths } from './mvp-schema'

export type S = components['schemas']
export type Task = S['Task']
export type Live = Mvp['schemas']
export const mockMode = import.meta.env.MODE !== 'live' && import.meta.env.VITE_MOCK !== 'false'
export const apiBase: string =
  typeof window === 'undefined'
    ? 'http://localhost/api'
    : mockMode || import.meta.env.DEV
      ? '/api'
      : import.meta.env.VITE_API_BASE || '/api'
// SSE uses EventSource. Keep the HTTP surface limited to the frozen MVP.
const routes = {
  GET: [
    '/dashboard',
    '/settings',
    '/notifications',
    '/sessions',
    '/sessions/{sessionId}',
    '/sessions/{sessionId}/attachments',
    '/sessions/{sessionId}/attachments/{attachmentId}/preview',
    '/tasks',
    '/tasks/create-options',
    '/tasks/{taskId}',
    '/task-requests/{clientRequestId}',
    '/sessions/{sessionId}/messages',
    '/sessions/{sessionId}/turns/{turnId}',
    '/tasks/{taskId}/execution',
    '/tasks/{taskId}/nodes/{nodeId}/events',
    '/approvals',
    '/approvals/{approvalId}',
  ],
  POST: [
    '/sessions',
    '/engagements',
    '/sessions/{sessionId}/attachments',
    '/tasks',
    '/sessions/{sessionId}/messages',
    '/sessions/{sessionId}/turns/{turnId}/stop',
    '/sessions/{sessionId}/turns/{turnId}/retry',
    '/tasks/{taskId}/start',
    '/tasks/{taskId}/pause',
    '/tasks/{taskId}/resume',
    '/tasks/{taskId}/end',
    '/approvals/{approvalId}/decision',
  ],
} as const satisfies Record<string, readonly (keyof MvpPaths)[]>
type WebRoute = (typeof routes)[keyof typeof routes][number]
const allowed = Object.entries(routes).flatMap(([method, paths]) =>
  paths.map((path) => ({ method, pattern: new RegExp('^' + path.replace(/\{\w+\}/g, '[^/]+') + '$') })),
)
const options = {
  baseUrl: apiBase,
  fetch: (request: Request) => {
    if (!mockMode) {
      const base = new URL(apiBase, location.href)
      const url = new URL(request.url)
      const prefix = base.pathname.replace(/\/$/, '')
      if (
        base.origin !== url.origin ||
        !url.pathname.startsWith(prefix + '/') ||
        !allowed.some(
          ({ method, pattern }) =>
            request.method === method && pattern.test(url.pathname.slice(prefix.length)),
        )
      )
        return Promise.reject(new Error('当前 Web API 尚未开放此操作'))
    }
    if (typeof window !== 'undefined' && !navigator.onLine && request.method !== 'GET')
      return Promise.reject(new Error('网络离线，操作未提交。恢复连接后请重新确认。'))
    return globalThis.fetch(request)
  },
}
export const api = createClient<paths>(options)
export const web = createClient<Pick<MvpPaths, WebRoute>>(options)
export const cache = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: false },
    mutations: { retry: false, networkMode: 'always' },
  },
})

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: Live['Problem'],
  ) {
    super(
      mockMode
        ? problem.message
        : [
            problem.message,
            problem.fields?.map((f) => f.field + ' · ' + f.reason).join('，'),
            problem.requestId,
          ]
            .filter(Boolean)
            .join(' · '),
    )
  }
}

export async function unwrap<T>(
  request: Promise<
    { response: Response; data: T; error?: never } | { response: Response; error: Live['Problem'] }
  >,
): Promise<NonNullable<T>> {
  const result = await request
  if ('error' in result && result.error) throw new ApiError(result.response.status, result.error)
  if ('data' in result && result.data != null) return result.data
  throw new Error('未收到有效的响应')
}

export const mutationHeaders = () => ({ 'Idempotency-Key': crypto.randomUUID() })
export const versionHeaders = (version: number) => ({
  ...mutationHeaders(),
  'If-Match': '"' + version + '"',
})

export function useOverview() {
  return useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) => unwrap(web.GET('/dashboard', { signal })),
  })
}
export function useSession(sessionId: string) {
  return useQuery<Live['SessionDetail']>({
    queryKey: ['session', sessionId],
    staleTime: mockMode ? undefined : 0,
    refetchInterval: (q) => (!mockMode && q.state.data?.activeTurn ? 4000 : false),
    enabled: !!sessionId,
    queryFn: ({ signal }) =>
      unwrap(web.GET('/sessions/{sessionId}', { params: { path: { sessionId } }, signal })),
  })
}
export function useTasks() {
  return useQuery({
    queryKey: ['tasks'],
    queryFn: async ({ signal }) => {
      if (mockMode) return unwrap(api.GET('/tasks', { params: { query: { limit: 100 } }, signal }))
      return choices((cursor) =>
        unwrap(
          web.GET('/tasks', { params: { query: { sort: 'created_desc', limit: 100, cursor } }, signal }),
        ),
      )
    },
  })
}

export async function changeTask(task: Task, action: 'start' | 'pause' | 'resume' | 'end') {
  const params = { path: { taskId: task.taskId }, header: versionHeaders(task.version) }
  if (action === 'end') return unwrap(api.POST('/tasks/{taskId}/end', { params, body: {} }))
  return unwrap(api.POST(`/tasks/{taskId}/${action}`, { params }))
}
