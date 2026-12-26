import createClient from 'openapi-fetch'
import { QueryClient, useQuery } from '@tanstack/react-query'
import type { components, paths } from './schema'

export type S = components['schemas']
export type Task = S['Task']
export const mockMode = import.meta.env.VITE_MOCK !== 'false'
export const apiBase: string =
  typeof window === 'undefined'
    ? 'http://localhost/api'
    : mockMode
      ? '/api'
      : import.meta.env.VITE_API_BASE || '/api'
export const api = createClient<paths>({
  baseUrl: apiBase,
  fetch: (request) => {
    if (typeof window !== 'undefined' && !navigator.onLine && request.method !== 'GET')
      return Promise.reject(new Error('网络离线，操作未提交。恢复连接后请重新确认。'))
    return globalThis.fetch(request)
  },
})
export const cache = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: false },
    mutations: { retry: false, networkMode: 'always' },
  },
})

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly problem: S['Problem'],
  ) {
    super(problem.message)
  }
}

export async function unwrap<T>(
  request: Promise<
    { response: Response; data: T; error?: never } | { response: Response; error: S['Problem'] }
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
    queryFn: ({ signal }) => unwrap(api.GET('/dashboard', { signal })),
  })
}
export function useSession(sessionId: string) {
  return useQuery({
    queryKey: ['session', sessionId],
    enabled: !!sessionId,
    queryFn: ({ signal }) =>
      unwrap(api.GET('/sessions/{sessionId}', { params: { path: { sessionId } }, signal })),
  })
}
export function useTasks() {
  return useQuery({
    queryKey: ['tasks'],
    queryFn: ({ signal }) => unwrap(api.GET('/tasks', { params: { query: { limit: 100 } }, signal })),
  })
}

export async function changeTask(task: Task, action: 'start' | 'pause' | 'resume' | 'end') {
  const params = { path: { taskId: task.taskId }, header: versionHeaders(task.version) }
  if (action === 'end') return unwrap(api.POST('/tasks/{taskId}/end', { params, body: {} }))
  return unwrap(api.POST(`/tasks/{taskId}/${action}`, { params }))
}
