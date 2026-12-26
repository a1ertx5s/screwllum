import { useQuery } from '@tanstack/react-query'
import { api, unwrap, mockMode } from './client'

export function useRooms(query = '', state: 'all' | 'open' | 'archived' = 'open') {
  return useQuery({
    queryKey: ['rooms', state, query],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET('/sessions', {
          params: { query: { state, limit: 100, query: query.trim() || undefined } },
          signal,
        }),
      ),
  })
}
export function useAttachments(sessionId: string) {
  return useQuery({
    queryKey: ['attachments', sessionId],
    enabled: !!sessionId,
    queryFn: ({ signal }) =>
      unwrap(
        api.GET('/sessions/{sessionId}/attachments', {
          params: { path: { sessionId }, query: { limit: 100 } },
          signal,
        }),
      ),
  })
}
export function useOptions() {
  return useQuery({
    queryKey: ['create-options'],
    queryFn: () => unwrap(api.GET('/tasks/create-options')),
  })
}
export function simulation(scenario: string) {
  return mockMode && scenario ? { 'X-Demo-Result': scenario } : undefined
}
export function readLocal<T>(key: string, initial: T): T {
  try {
    const stored = sessionStorage.getItem('screwllum.ui.' + key)
    return stored ? JSON.parse(stored) : initial
  } catch {
    return initial
  }
}
export function writeLocal(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem('screwllum.ui.' + key)
    else sessionStorage.setItem('screwllum.ui.' + key, JSON.stringify(value))
  } catch {
    /* use current component state when storage is unavailable */
  }
}
export function toggleId(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => unwrap(api.GET('/settings')) })
}
export function useDocuments(
  query: {
    query?: string
    categoryId?: string
    tag?: string
    archived?: boolean
    starred?: boolean
    taskId?: string
    findingId?: string
    evidenceId?: string
  } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ['knowledge', query],
    enabled,
    queryFn: ({ signal }) =>
      unwrap(api.GET('/knowledge/documents', { params: { query: { ...query, limit: 100 } }, signal })),
  })
}
