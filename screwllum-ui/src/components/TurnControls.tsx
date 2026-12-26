import { skipToken, useMutation, useQuery } from '@tanstack/react-query'
import { RotateCcw, Unplug } from 'lucide-react'
import { api, ApiError, mockMode, mutationHeaders, unwrap, type S } from '../api/client'
import { readTurn, refreshChat, rememberTurn, stepKey, turnKey, type Step } from '../api/turnEvents'

export function useTurnCommands(sessionId: string) {
  return useMutation({
    mutationFn: ({ action, turnId }: { action: 'stop' | 'retry'; turnId: string }) => {
      const params = { path: { sessionId, turnId }, header: mutationHeaders() }
      return action === 'stop'
        ? unwrap(api.POST('/sessions/{sessionId}/turns/{turnId}/stop', { params }))
        : unwrap(api.POST('/sessions/{sessionId}/turns/{turnId}/retry', { params }))
    },
    onSuccess: async (turn) => {
      rememberTurn(turn)
      await refreshChat(sessionId)
    },
    onError: (err) => recoverBusy(sessionId, err),
  })
}
export async function recoverBusy(sessionId: string, err: Error) {
  if (err instanceof ApiError && err.problem.activeTurnId) {
    const turn = await readTurn(sessionId, err.problem.activeTurnId).catch(() => null)
    if (turn) rememberTurn(turn)
    await refreshChat(sessionId)
  }
}

export function Generating({ message, canInterrupt }: { message: S['Message']; canInterrupt: boolean }) {
  const { sessionId, turnId } = message
  const { data: step } = useQuery<Step>({ queryKey: stepKey(sessionId, turnId), queryFn: skipToken })
  return (
    <div className="row generating">
      <span className="row" role="status">
        <i aria-hidden="true" />
        {step && step.success === undefined ? step.label : '生成中'}
      </span>
      {mockMode && canInterrupt && (
        <button
          className="link"
          onClick={async () => (await import('../mocks/turns')).interruptReply(sessionId, turnId)}
        >
          <Unplug />
          模拟中断
        </button>
      )}
    </div>
  )
}

const reasons = {
  complete: '',
  stopped: '已停止回复',
  interrupted: '回复中断',
  failed: '生成失败',
  streaming: '',
}
export function RetryReply({
  message,
  attempt,
  disabled,
  onRetry,
}: {
  message: S['Message']
  attempt: number
  disabled: boolean
  onRetry: () => void
}) {
  const { state, sessionId, turnId } = message
  const { data: turn } = useQuery<S['Turn']>({
    queryKey: turnKey(sessionId, turnId),
    queryFn: skipToken,
  })
  const count = turn?.attempt ?? attempt
  const retryable =
    turn?.status === 'queued' || turn?.status === 'streaming' || turn?.retryable !== false
  return (
    <>
      {state !== 'complete' && (
        <small className={'turn-result ' + state} title={turn?.reason ?? undefined}>
          {reasons[state]}
        </small>
      )}
      {count > 1 && <small>第 {count} 次回复</small>}
      {retryable && (
        <button className="link" disabled={disabled} onClick={onRetry}>
          <RotateCcw />
          {state === 'complete' ? '重新生成' : '重试'}
        </button>
      )}
    </>
  )
}
