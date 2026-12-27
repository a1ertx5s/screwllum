import { Link } from 'react-router-dom'
import { useState } from 'react'
import { Ellipsis, Pause, Play, Square } from 'lucide-react'
import { type Live, type Task } from '../api/client'
import { useTaskCommands } from '../api/taskCommands'
import { Modal } from './ui/common'
type Action = Exclude<Live['Task']['actions'][number], 'configure'>
const labels = { start: '开始', pause: '暂停', resume: '恢复', end: '结束' }
const icons = { start: Play, pause: Pause, resume: Play, end: Square }

export function TaskActions({ task }: { task: Task }) {
  const { version } = task
  const [open, setOpen] = useState(false)
  const [ending, confirm] = useState(false)
  const [reason, setReason] = useState('')
  const actions = task.actions.filter((a): a is Action => a !== 'configure')
  const { send, notice, isPending } = useTaskCommands(
    task,
    () => {
      setOpen(false)
      confirm(false)
      setReason('')
    },
    () => confirm(false),
  )
  const controls = (
    <div className="row wrap live-actions">
      {actions.map((action) => {
        const Icon = icons[action]
        return (
          <button
            key={action}
            className={'btn ' + (action === 'end' ? 'danger' : action === 'pause' ? '' : 'primary')}
            disabled={isPending}
            onClick={() => (action === 'end' ? confirm(true) : send(action))}
          >
            <Icon />
            {labels[action]}
          </button>
        )
      })}
      {task.actions.includes('configure') && (
        <Link className="btn" to={'/tasks/' + task.taskId + '#config'}>
          任务配置
        </Link>
      )}
      {notice && <small role="alert">{notice}</small>}
    </div>
  )
  return (
    <>
      <button
        className="icon"
        title="任务操作"
        aria-label={'任务操作 · ' + task.name}
        onClick={() => setOpen(true)}
      >
        <Ellipsis />
      </button>
      {open && (
        <Modal title="任务操作" close={() => setOpen(false)}>
          <div className="stack">
            <b>{task.name}</b>
            <small>
              {task.phase} · v{version}
            </small>
            {controls}
          </div>
        </Modal>
      )}
      {ending && actions.includes('end') && (
        <Modal
          title="结束任务"
          close={() => {
            if (!isPending) confirm(false)
          }}
        >
          <div className="stack">
            <b>{task.name}</b>
            <p>结束后无法恢复，待处理的审批将一并撤回。</p>
            <label>
              结束原因（选填）
              <textarea
                maxLength={500}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <div className="apart">
              <button className="btn" disabled={isPending} onClick={() => confirm(false)}>
                取消
              </button>
              <button className="btn danger" disabled={isPending} onClick={() => send('end', reason)}>
                确认结束
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

export function Budget({ budget: b }: { budget: Live['BudgetUsage'] }) {
  return (
    <div className="live-budget">
      <div className="apart wrap">
        <b>任务预算</b>
        <small>
          并发 {b.activeWorkers} / {b.limits.workers}　已追加 {b.topups} 次
        </small>
      </div>
      {(
        [
          ['执行轮次', b.usedTurns, b.reservedTurns, b.allocatedTurns],
          ['工具调用', b.usedCalls, b.reservedCalls, b.allocatedToolCalls],
        ] as const
      ).map(([title, used, reserved, total]) => (
        <div key={title}>
          <div className="apart wrap">
            <span>{title}</span>
            <small>
              已用 {used}　预留 {reserved}　可用 {total - used - reserved} / {total}
            </small>
          </div>
          <div className="live-meter">
            <i style={{ width: (100 * used) / (total || 1) + '%' }} />
            <i style={{ width: (100 * reserved) / (total || 1) + '%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}
