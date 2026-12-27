import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import { cache, unwrap, web, type Live } from '../api/client'
import { autoContinueKey } from '../api/liveEvents'
import { refreshChat } from '../api/turnEvents'

const path = '/sessions/{sessionId}/auto-continue'

export function AutoContinue({ sessionId }: { sessionId: string }) {
  const queryKey = autoContinueKey(sessionId)
  const params = { path: { sessionId } }
  function checked(result: Live['SessionAutoContinue']) {
    if (result.sessionId !== sessionId || typeof result.enabled !== 'boolean')
      throw new Error('会话续跑状态无效')
    return result.enabled
  }
  const state = useQuery({
    queryKey,
    staleTime: 0,
    queryFn: ({ signal }) => unwrap(web.GET(path, { params, signal })).then(checked),
  })
  const saving = useIsMutating({ mutationKey: queryKey }) > 0
  const save = useMutation({
    mutationKey: queryKey,
    mutationFn: (enabled: boolean) =>
      unwrap(web.PUT(path, { params, body: { enabled }, signal: AbortSignal.timeout(30000) })).then(
        checked,
      ),
    onMutate: () => cache.cancelQueries({ queryKey }),
    onSuccess: (enabled) => cache.setQueryData(queryKey, enabled),
    onSettled: () => {
      // A lost response can still mean a committed change. Reconcile without repeating the PUT.
      void cache.invalidateQueries({ queryKey })
      void cache.invalidateQueries({ queryKey: ['rooms'] })
      void refreshChat(sessionId)
    },
  })
  const enabled = save.isPending ? save.variables : state.data
  const disabled = saving || state.isFetching || enabled === undefined
  const hint = enabled
    ? '关闭后停止本会话的自动回复。手动回复和后台任务会继续。'
    : '对整个会话生效。空闲时开启会立即触发一轮，之后随任务状态变化自动继续。'
  if (state.isError && !saving)
    return (
      <button
        className="link continue-retry"
        disabled={state.isFetching}
        onClick={() => void state.refetch()}
      >
        续跑状态未知 · 重试
      </button>
    )
  return (
    <>
      <label className="switch-line auto-continue" title={hint} aria-busy={saving || state.isFetching}>
        自动续跑
        <input
          type="checkbox"
          role="switch"
          aria-label="自动续跑"
          aria-description={hint}
          disabled={disabled}
          checked={enabled === true}
          onChange={(e) => {
            const next = e.currentTarget.checked
            if (!disabled && state.data !== next) save.mutate(next)
          }}
        />
      </label>
      {save.isError && (
        <small role="alert" className="continue-error">
          未收到续跑设置确认，请核对开关状态。
          <button type="button" className="link" onClick={() => save.reset()}>
            知道了
          </button>
        </small>
      )}
    </>
  )
}
