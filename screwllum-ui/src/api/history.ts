import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api, web, unwrap, mockMode } from './client'
import { messageKey } from './liveEvents'

type Scope = 'all' | 'task' | 'session'
function useMockHistory(sessionId: string, embedded?: string) {
  const result = useQuery({
    queryKey: ['messages', sessionId, embedded ?? 'all'],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET('/sessions/{sessionId}/messages', {
          params: {
            path: { sessionId },
            query: { scope: embedded ? 'task' : 'all', taskId: embedded, limit: 100 },
          },
          signal,
        }),
      ),
  })
  return {
    ...result,
    items: result.data?.items ?? [],
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: () => undefined,
  }
}

function usePagedHistory(
  sessionId: string,
  embedded: string | undefined,
  filter: Scope,
  selected?: string,
) {
  const scope = embedded ? 'task' : filter === 'task' && !selected ? 'all' : filter
  const taskId = scope === 'task' ? (embedded ?? selected) : undefined
  const result = useInfiniteQuery({
    queryKey: [...messageKey(sessionId), scope, taskId ?? null],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      unwrap(
        web.GET('/sessions/{sessionId}/messages', {
          params: { path: { sessionId }, query: { scope, taskId, cursor: pageParam, limit: 20 } },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 0,
  })
  const byId = new Map(result.data?.pages.flatMap((p) => p.items).map((m) => [m.messageId, m]))
  return { ...result, items: [...byId.values()].sort((a, b) => a.sequence - b.sequence) }
}

// The provider is fixed at build time. Both feed the same chat and scroll controls.
export const useHistory = mockMode ? useMockHistory : usePagedHistory
