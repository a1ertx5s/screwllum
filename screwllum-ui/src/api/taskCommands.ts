import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  ApiError,
  cache,
  unwrap,
  versionHeaders,
  web,
  changeTask,
  mockMode,
  type S,
  type Task,
  type Live,
} from './client'
import { refreshTask } from './liveEvents'
import { refreshExecution, updateTask } from './executionEvents'
import { useStream } from './events'
type Action = Exclude<Live['Task']['actions'][number], 'configure'>
type Command = { action: Action; header: ReturnType<typeof versionHeaders>; reason?: string }

export function useTaskCommands(task: Task | undefined, done: () => void, failed: () => void) {
  const { taskId = '', sessionId = '', version = 0 } = task ?? {}
  const [notice, show] = useState('')
  const [retry, retain] = useState<Command>()
  const command = useMutation({
    mutationFn: ({ action, header, reason }: Command) => {
      if (!task || !task.actions.includes(action)) throw new Error('当前操作已不可用')
      if (mockMode) return changeTask(task, action)
      const params = { path: { taskId }, header }
      const signal = AbortSignal.timeout(30000)
      if (action === 'end')
        return unwrap(web.POST('/tasks/{taskId}/end', { params, signal, body: { reason } }))
      return unwrap(web.POST(`/tasks/{taskId}/${action}`, { params, signal }))
    },
    onSuccess: async (result) => {
      if (mockMode) {
        done()
        await updateTask(result)
        if (useStream.getState().status !== 'online') await refreshExecution(taskId)
        return
      }
      cache.setQueryData<S['TaskDetail']>(['task', taskId], (d) =>
        d && d.task.version <= result.version ? { ...d, task: result } : d,
      )
      done()
      retain(undefined)
      show('')
      await refreshTask(taskId, sessionId)
    },
    onError: async (error, attempt) => {
      if (mockMode) {
        await refreshExecution(taskId)
        return
      }
      failed()
      const problem = error instanceof ApiError ? error.problem : undefined
      const uncertain = !(error instanceof ApiError) || error.status >= 500
      retain(uncertain ? attempt : undefined)
      const message =
        problem?.code === 'VERSION_CONFLICT'
          ? '版本已变化（v' + problem.currentVersion + '），请核对后重新操作。'
          : problem?.code === 'STALE_OPTIONS'
            ? '请重新确认业务授权与配置。'
            : problem?.code === 'STATE_CHANGED'
              ? '任务状态已变化，请重新确认。'
              : error.message
      show(message)
      await refreshTask(taskId, sessionId)
      if (uncertain) {
        try {
          const current = await unwrap(web.GET('/tasks/{taskId}', { params: { path: { taskId } } }))
          cache.setQueryData<Live['TaskDetail']>(['task', taskId], (d) =>
            d && d.task.version > current.task.version ? d : current,
          )
          if (current.task.version !== version) {
            retain(undefined)
            show('任务状态已更新，请核对最新结果。')
          } else show('未收到操作回执，可重试同一次操作。')
        } catch {
          show('无法确认操作结果，请恢复连接后重试。')
        }
      }
    },
  })
  function send(action: Action, reason = '') {
    if (command.isPending) return
    show('')
    const note = action === 'end' ? reason.trim() || undefined : undefined
    const header = versionHeaders(version)
    command.mutate(
      retry?.action === action &&
        retry.reason === note &&
        retry.header['If-Match'] === header['If-Match']
        ? retry
        : { action, header, reason: note },
    )
  }

  return { send, isPending: command.isPending, notice: mockMode ? command.error?.message : notice }
}
