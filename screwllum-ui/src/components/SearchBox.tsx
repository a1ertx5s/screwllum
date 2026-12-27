import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useInfiniteQuery } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { web, unwrap, type S } from '../api/client'
import { navigation } from '../pages/navigation'
import { QueryState } from './ui/common'

const destinations = {
  session: ['会话', 'sessions'],
  task: ['任务', 'tasks'],
  document: ['知识', 'wiki'],
  engagement: ['授权', 'access'],
  approval: ['审批', 'reviews'],
  finding: ['发现', 'issues'],
  evidence: ['证据', 'library'],
  settings: ['设置', 'settings'],
  node: ['节点', 'tasks'],
  fact: ['事实', 'tasks'],
  report: ['报告', 'reports'],
} as const
function path(r: S['SearchHit']) {
  if (r.type === 'node' || r.type === 'fact')
    return '/tasks/' + r.taskId + '?' + r.type + '=' + encodeURIComponent(r.id)
  return (
    '/' +
    destinations[r.type][1] +
    '/' +
    encodeURIComponent(r.type === 'report' ? (r.taskId ?? r.id) : r.id)
  )
}
export function SearchBox() {
  const [value, set] = useState('')
  const query = value.trim().toLowerCase()
  const hits = useInfiniteQuery({
    queryKey: ['search', query],
    staleTime: 0,
    enabled: !!query,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      unwrap(web.GET('/search', { signal, params: { query: { query, cursor: pageParam, limit: 30 } } })),
    getNextPageParam: (last) => last.nextCursor,
  })
  const shortcuts = [['tasks/new', '新建任务'], ['sessions/new', '新建会话'], ...navigation].filter(
    ([id, label]) => (id + label).includes(query),
  )
  return (
    <>
      <input
        className="field"
        aria-label="搜索工作空间"
        autoFocus
        maxLength={120}
        placeholder="搜索任务、记录、知识文档…"
        value={value}
        onChange={(e) => set(e.target.value)}
      />
      {shortcuts.map(([id, label]) => (
        <Link className="list-row" to={'/' + id} key={id}>
          {label}
          <ChevronRight />
        </Link>
      ))}
      {query &&
        (!hits.data ? (
          <QueryState query={hits} />
        ) : (
          <>
            {hits.data.pages
              .flatMap((page) => page.items)
              .map((r) => (
                <Link className="list-row" key={path(r)} to={path(r)}>
                  <span>
                    <strong>{r.title}</strong>
                    <small>
                      {destinations[r.type][0]} · {r.id}　{r.snippet}
                    </small>
                  </span>
                  <ChevronRight />
                </Link>
              ))}
            {hits.hasNextPage && (
              <button
                className="link accent"
                disabled={hits.isFetchingNextPage}
                onClick={() => hits.fetchNextPage()}
              >
                更多结果
              </button>
            )}
            {!hits.data.pages[0].total && !shortcuts.length && <p className="state">没有匹配的记录</p>}
          </>
        ))}
    </>
  )
}
