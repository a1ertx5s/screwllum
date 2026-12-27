import { SwitchGroup } from './ui/SwitchGroup'
import { useLayoutEffect, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, Search, SlidersHorizontal } from 'lucide-react'
import { useTasks } from '../api/client'

export function useCatalog(
  section: 'access' | 'issues' | 'library' | 'wiki' | 'tasks',
  taskId?: string,
) {
  const [url, update] = useSearchParams()
  const navigate = useNavigate(),
    loc = useLocation()
  const { recordId } = useParams()
  // Apply consecutive input changes immediately, even while a router transition is pending.
  const [params, set] = useState(() => (taskId ? new URLSearchParams() : url))
  const [chosen, select] = useState<string>()
  useLayoutEffect(() => {
    if (!taskId) set(url)
  }, [url, taskId])
  function assign(next: URLSearchParams) {
    set(next)
    if (!taskId) update(next, { replace: true })
  }
  function change(key: string, v: string) {
    const next = new URLSearchParams(params)
    if (!['page', 'fold', 'filters'].includes(key)) next.delete('page')
    if (v) next.set(key, v)
    else next.delete(key)
    assign(next)
  }
  function open(id: string) {
    if (taskId) select(id)
    else
      navigate(
        { pathname: '/' + section + '/' + id, search: params.toString() },
        { state: { catalog: !recordId || !!loc.state?.catalog }, replace: !!recordId },
      )
  }
  function close() {
    if (taskId) select(undefined)
    else if (loc.state?.catalog) navigate(-1)
    else navigate({ pathname: '/' + section, search: params.toString() }, { replace: true })
  }
  function slice<T>(items: T[], size = 8) {
    const pages = Math.max(1, Math.ceil(items.length / size))
    const page = Math.min(pages, Math.max(1, parseInt(params.get('page') ?? '') || 1))
    const footer = (
      <div className="catalog-foot apart">
        <small>
          共 {items.length}{' '}
          {section === 'tasks' ? (value('group') === 'session' ? '个会话' : '条记录') : '条'}
        </small>
        {(pages > 1 || section === 'tasks') && (
          <div className="row">
            <button
              className="icon"
              aria-label="上一页"
              disabled={page === 1}
              onClick={() => change('page', String(page - 1))}
            >
              <ChevronLeft />
            </button>
            {page} / {pages}
            <button
              className="icon"
              aria-label="下一页"
              disabled={page === pages}
              onClick={() => change('page', String(page + 1))}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
    )
    return { items: items.slice((page - 1) * size, page * size), footer }
  }
  const value = (key: string) => params.get(key) ?? ''
  return {
    taskId,
    open,
    close,
    selected: taskId ? chosen : recordId,
    params,
    value,
    change,
    slice,
    reset: () => assign(new URLSearchParams()),
    base: {
      query: value('query').trim() || undefined,
      from: value('from') || undefined,
      to: value('to') || undefined,
    },
  }
}
export type Catalog = ReturnType<typeof useCatalog>

export function Header({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: ReactNode
}) {
  return (
    <div className="apart wrap catalog-heading">
      <div>
        <h1>{title}</h1>
        <small>{subtitle}</small>
      </div>
      {children}
    </div>
  )
}
export function Filters({
  model: m,
  placeholder,
  children,
  extra,
}: {
  model: Catalog
  placeholder: string
  children?: ReactNode
  extra?: ReactNode
}) {
  const [advanced, show] = useState<boolean>()
  const dates = !!(m.base.from || m.base.to)
  const active = dates || !!m.value('nodeId') || !!m.value('findingId') || !!m.value('evidenceId')
  const visible = advanced ?? active
  const inverted = dates && m.base.from && m.base.to && m.base.from > m.base.to
  return (
    <div className="catalog-tools">
      <div className="row wrap">
        <div className="finder">
          <Search />
          <input
            aria-label={placeholder}
            placeholder={placeholder}
            value={m.value('query')}
            maxLength={120}
            onChange={(e) => m.change('query', e.target.value)}
          />
        </div>
        {children}
        <button className="btn" aria-expanded={visible} onClick={() => show(!visible)}>
          <SlidersHorizontal />
          更多筛选{active ? ' · 已选' : ''}
        </button>
        {!!m.params.size && (
          <button className="link accent" onClick={m.reset}>
            重置
          </button>
        )}
      </div>
      {visible && (
        <div className="row wrap filter-more">
          {extra}
          <label>
            起始日
            <input
              type="date"
              value={m.value('from')}
              onChange={(e) => m.change('from', e.target.value)}
            />
          </label>
          <label>
            截止日
            <input type="date" value={m.value('to')} onChange={(e) => m.change('to', e.target.value)} />
          </label>
          {inverted && <span role="alert">截止日不得早于起始日</span>}
        </div>
      )}
    </div>
  )
}
export function TasksFilter({ model: m }: { model: Catalog }) {
  const tasks = useTasks()
  return m.taskId ? null : (
    <select
      aria-label="关联任务"
      value={m.value('taskId')}
      onChange={(e) => m.change('taskId', e.target.value)}
    >
      <option value="">全部任务</option>
      {tasks.data?.items.map((t) => (
        <option key={t.taskId} value={t.taskId}>
          {t.name}
        </option>
      ))}
    </select>
  )
}
export function TaskLink({ id }: { id: string }) {
  const task = useTasks().data?.items.find((t) => t.taskId === id)
  return (
    <Link className="catalog-task" to={'/tasks/' + id}>
      {task?.name ?? id}
    </Link>
  )
}
export function Tabs({
  model: m,
  field,
  choices,
  counts,
}: {
  model: Catalog
  field: string
  choices: Record<string, string>
  counts?: Record<string, number>
}) {
  return (
    <SwitchGroup>
      {Object.entries(choices).map(([key, label]) => (
        <button key={key} aria-pressed={m.value(field) === key} onClick={() => m.change(field, key)}>
          {label}
          {counts && <span>{counts[key]}</span>}
        </button>
      ))}
    </SwitchGroup>
  )
}
export function Empty({ model }: { model: Catalog }) {
  return (
    <div className="state">
      暂无匹配记录
      <button className="link accent" onClick={model.reset}>
        清除筛选条件
      </button>
    </div>
  )
}
export function DownloadButton({
  disabled = false,
  get,
  name,
  label,
}: {
  disabled?: boolean
  get: () => Promise<Blob>
  name: string
  label: string
}) {
  const save = useMutation({
    mutationFn: async () => {
      const blob = await get()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = blob instanceof File ? blob.name : name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1500)
    },
  })
  return (
    <div className="download-action">
      <button className="btn" disabled={disabled || save.isPending} onClick={() => save.mutate()}>
        <Download />
        {label}
      </button>
      {save.error && <small role="alert">{save.error.message}</small>}
    </div>
  )
}
export function Timestamp({ value }: { value: string }) {
  return (
    <time dateTime={value}>
      {new Date(value).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })}
    </time>
  )
}
