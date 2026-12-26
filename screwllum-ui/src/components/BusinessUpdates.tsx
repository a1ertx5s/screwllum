import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, ChevronRight, Database, FileText, Flag, Inbox, Plus } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import { mockMode, useTasks } from '../api/client'
import { useStream } from '../api/events'
import { useBusinessFeed } from '../api/businessEvents'
import { Modal, QueryState, clock } from './ui/common'

const icons = { approval: Inbox, evidence: Database, finding: Flag, report: FileText }
const tones = { approval: 'orange', evidence: 'green', finding: 'purple', report: 'blue' }

function CollectDialog({ close }: { close: () => void }) {
  const tasks = useTasks()
  const active = tasks.data?.items.filter((t) => t.status === 'active') ?? []
  const [choice, choose] = useState('')
  const first = active[0]?.taskId
  useEffect(() => {
    if (first) choose((current) => current || first)
  }, [first])
  const selected = choice || first
  const available = active.some((t) => t.taskId === selected)
  const online = useStream((s) => s.status === 'online')
  const collect = useMutation({
    mutationFn: async () => {
      const { collectSample } = await import('../mocks/archive')
      if (!(await collectSample(selected))) throw new Error('任务状态已改变，请重新选择运行中的任务。')
    },
    onSuccess: close,
  })
  return (
    <Modal title="模拟采集" close={close}>
      {!tasks.data ? (
        <QueryState query={tasks} />
      ) : active.length ? (
        <div className="stack">
          <label className="stack">
            归属任务
            <select
              className="field"
              value={selected}
              onChange={(e) => {
                collect.reset()
                choose(e.target.value)
              }}
            >
              {!available && (
                <option value={selected} disabled>
                  原任务已停止，请重新选择
                </option>
              )}
              {active.map((t) => (
                <option key={t.taskId} value={t.taskId}>
                  {t.name} · {t.taskId}
                </option>
              ))}
            </select>
          </label>
          <div className="record-info">
            <strong>Worker 01 · 归档版本对照</strong>
            <p>资料清单登记为第 3 版，归档封面仍标注第 2 版。</p>
            <small>将新增 1 份模拟证据和 1 项待复核发现，仅保存在当前标签页。</small>
          </div>
          {!online && <small>等待实时连接恢复</small>}
          {collect.error && <p role="alert">{collect.error.message}</p>}
          <div className="apart">
            <button className="btn" onClick={close}>
              取消
            </button>
            <button
              className="btn primary"
              disabled={!online || collect.isPending || !available}
              onClick={() => collect.mutate()}
            >
              <Database />
              模拟入库
            </button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <p>当前没有运行中的任务。</p>
          <Link className="link accent" to="/tasks/demo">
            体验运行流程 <ChevronRight />
          </Link>
        </div>
      )}
    </Modal>
  )
}

export function BusinessUpdates() {
  const items = useBusinessFeed((s) => s.items)
  const [panel, show] = useState<'all' | 'collect'>()
  const latest = items[0]
  const online = useStream((s) => s.status === 'online')
  return (
    <section className="card business-updates" aria-label="实时动态">
      <h2 className="row">
        <Activity className="accent" />
        实时动态
      </h2>
      <div className="update-preview" aria-live="polite">
        {latest ? (
          <Link className="row pane-enter" key={latest.id + latest.label} to={latest.href}>
            <span className={'badge ' + tones[latest.kind]}>{latest.label}</span>
            <span className="truncate">{latest.text}</span>
            <small>
              {latest.taskId} · {clock(latest.time)}
            </small>
          </Link>
        ) : (
          <span className="muted">
            {online ? '审批、证据、发现和报告更新将在这里显示' : '正在同步工作空间…'}
          </span>
        )}
      </div>
      <div className="row">
        {mockMode && (
          <button className="btn soft" onClick={() => show('collect')}>
            <Plus />
            模拟采集
          </button>
        )}
        <button className="link" onClick={() => show('all')}>
          全部动态
          <ChevronRight />
        </button>
      </div>
      {panel === 'collect' && <CollectDialog close={() => show(undefined)} />}
      {panel === 'all' && (
        <Modal
          title="实时动态"
          subtitle="保留最近 12 条动态，同一条记录只显示最新状态"
          close={() => show(undefined)}
        >
          {!items.length && <div className="state">暂无新动态</div>}
          {items.map((item) => {
            const Icon = icons[item.kind]
            return (
              <Link key={item.kind + item.id} className="list-row business-item" to={item.href}>
                <span className={'tile ' + tones[item.kind]}>
                  <Icon />
                </span>
                <span className="grow">
                  <strong>{item.text}</strong>
                  <small>
                    {clock(item.time)} · {item.taskId}
                    {item.kind !== 'report' && (
                      <>
                        {' '}
                        · <span style={{ whiteSpace: 'nowrap' }}>{item.id}</span>
                      </>
                    )}
                  </small>
                </span>
                <span className={'badge ' + tones[item.kind]}>{item.label}</span>
                <ChevronRight />
              </Link>
            )
          })}
        </Modal>
      )}
    </section>
  )
}
