import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { cache, unwrap, useOverview, web, type Live } from '../api/client'
import { refreshReviews } from '../api/liveEvents'
import { Modal } from './ui/common'

const path = '/settings/approval-mode'
const queryKey = ['approval-mode']

// This flag has its own endpoint and does not participate in settings versions or reset.
export function ApprovalMode() {
  const [confirming, confirm] = useState(false)
  const pending = useOverview().data?.pendingApprovals
  const mode = useQuery({
    queryKey,
    staleTime: 0,
    queryFn: ({ signal }) => unwrap(web.GET(path, { signal })),
  })
  const save = useMutation({
    mutationKey: queryKey,
    mutationFn: (body: Live['ApprovalSetting']) =>
      unwrap(web.PUT(path, { body, signal: AbortSignal.timeout(30000) })),
    onMutate: () => cache.cancelQueries({ queryKey }),
    onSuccess: async (result) => {
      await cache.cancelQueries({ queryKey })
      cache.setQueryData(queryKey, result)
    },
    // A lost response may still have changed the workspace. Only read back, never replay a write.
    onError: () => cache.invalidateQueries({ queryKey }),
    onSettled: () => {
      void refreshReviews()
      void cache.invalidateQueries({ queryKey: ['approval'] })
    },
  })
  const enabled = mode.data?.autoApprove
  const busy = save.isPending || mode.isFetching
  const unknown = mode.isError || typeof enabled !== 'boolean'
  function change(value: boolean) {
    confirm(false)
    if (!unknown && !busy && value !== enabled) save.mutate({ autoApprove: value })
  }
  return (
    <section className="approval-mode card" aria-label="全局审批策略" aria-busy={busy}>
      <span className={'tile ' + (enabled ? 'orange' : 'blue')}>
        <ShieldCheck />
      </span>
      <div>
        <div className="row wrap">
          <h2>全局自动审批</h2>
          <span className={'badge ' + (enabled ? 'orange' : 'gray')} role="status">
            {save.isPending
              ? '正在保存'
              : mode.isError
                ? '状态未知'
                : unknown
                  ? '正在读取'
                  : enabled
                    ? '已开启'
                    : '按会话策略'}
          </span>
        </div>
        <small id="approval-hint">
          {enabled
            ? 'Web 和 CLI 的审批请求会自动通过。关闭后，后续请求按各会话的策略处理。'
            : '开启后，当前待审批和后续请求都会自动通过，适用于 Web 和 CLI。'}
        </small>
        {mode.isError ? (
          <small role="alert">无法读取审批状态，请重试。</small>
        ) : (
          save.error && <small role="alert">未收到保存确认，请核对开关状态。{save.error.message}</small>
        )}
      </div>
      {mode.isError ? (
        <button className="btn" disabled={busy} onClick={() => void mode.refetch()}>
          重试
        </button>
      ) : (
        <label className="switch-line">
          <input
            type="checkbox"
            role="switch"
            aria-label="全局自动审批"
            aria-describedby="approval-hint"
            disabled={unknown || busy}
            checked={enabled === true}
            onChange={(e) => (e.target.checked ? confirm(true) : change(false))}
          />
        </label>
      )}
      {confirming && (
        <Modal title="开启全局自动审批？" close={() => confirm(false)}>
          <div className="stack">
            <p className="notice">
              开启后，当前所有待审批请求将立即通过。关闭开关也无法撤销已通过的审批。
            </p>
            {pending !== undefined && <strong>当前待审批 · {pending} 项</strong>}
            <p>
              后续 Web 和 CLI
              会话的请求也会自动通过。授权范围、风险限制、能力、预算和有效期检查仍然生效。
            </p>
            <div className="apart">
              <button className="btn" onClick={() => confirm(false)}>
                取消
              </button>
              <button className="btn primary" disabled={busy || unknown} onClick={() => change(true)}>
                确认开启
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
