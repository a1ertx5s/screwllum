import { useLayoutEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Clock,
  CodeXml,
  Globe,
  Inbox,
  Layers,
  List,
  MessageSquareText,
  Pencil,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react'
import { TaskActions } from '../components/TaskActions'
import { api, mockMode, unwrap, useTasks, type Task, type S } from '../api/client'
import { readLocal, toggleId, useRooms, writeLocal } from '../api/workspace'
import { Pi, QueryState, Status, statusText } from '../components/ui/common'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useCatalog } from '../components/Catalog'
import { kinds } from './taskKinds'

export const states = [
  'active',
  'draft',
  'paused',
  'completed',
  'closing',
  'cancelled',
  'failed',
] as const

function draftRoute() {
  const prefix = mockMode ? 'new-task.' : 'live-task.'
  const key = readLocal(mockMode ? 'last-task-draft' : 'live-last-task-draft', prefix)
  if (key.startsWith(prefix) && readLocal(key, null)) return '/tasks/new?' + key.slice(prefix.length)
  return readLocal(prefix, null) ? '/tasks/new' : ''
}

function Brief({ items, draft }: { items: Task[]; draft: string }) {
  const { search } = useLocation()
  const running = items.filter((t) => t.status === 'active').length
  const ready = items.filter((t) => t.status === 'draft').length
  const count = items.reduce((sum, t) => sum + t.pendingApprovals, 0)
  const task = items.find((t) => t.pendingApprovals)
  const approvalId = task?.pendingApprovalIds[0]
  const approval = useQuery({
    queryKey: ['approval', approvalId],
    enabled: !!approvalId,
    queryFn: () =>
      unwrap(api.GET('/approvals/{approvalId}', { params: { path: { approvalId: approvalId! } } })),
  }).data
  return (
    <section className="card task-brief">
      <img src="/task-brief.svg" className="brief-art" alt="" />
      <div className="row">
        <Pi size={27} />
        Pi 任务简报
        {mockMode && !draft && (
          <Link className="btn" state={{ taskList: '/tasks' + search }} to="/tasks/demo">
            体验运行流程 <Play />
          </Link>
        )}
      </div>
      <h2>
        {running ? (
          <>
            <b>{running}</b> 个任务运行中
          </>
        ) : (
          '暂无运行中的任务'
        )}
        {ready > 0 && (
          <>
            ，<b>{ready}</b> 个待开始
          </>
        )}
        {count > 0 && (
          <>
            ，<b>{count}</b> 项待审批
          </>
        )}
      </h2>
      <div className="brief-mini">
        运行中 <b>{running}</b>　未开始 <b>{ready}</b>　待审批 <b>{count}</b>
      </div>
      <div className="row brief-line">
        {task ? (
          <span>
            <span>{task.name} · </span>
            {approval ? approval.initiator + ' 请求' + approval.title : task.lastActivity}
          </span>
        ) : (
          <span>
            审批已全部处理，{items.filter((t) => t.status === 'completed').length} 个任务已归档。
          </span>
        )}
        <Link className="link" to={approvalId && count === 1 ? '/reviews/' + approvalId : '/reviews'}>
          {count ? (count === 1 ? '去审批' : '查看审批') : '审批记录'}
          <ChevronRight />
        </Link>
      </div>
    </section>
  )
}

export function taskActivity(t: Task) {
  return t.lastActivity === 'Task ' + t.taskId + ' created for engagement ' + t.engagementId + '.'
    ? '已创建任务草稿'
    : t.lastActivity
}
export function TaskRow({ task: t, room, back }: { task: Task; room?: S['Session']; back: string }) {
  const Icon =
    t.kind === 'code_audit' || t.name.includes('API') ? CodeXml : t.kind === 'web' ? Globe : BookOpen
  const path = '/tasks/' + encodeURIComponent(t.taskId)
  const state = { taskList: back }
  const time = !mockMode
    ? new Date(t.updatedAt).toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : t.updatedAt.slice(5, 10).replace('-', '/') + ' ' + t.updatedAt.slice(11, 16)
  return (
    <div className="task-line task-entry">
      <Link className="row task-primary" title={t.name} to={path} state={state}>
        <span className={'tile ' + (Icon === Globe ? 'blue' : Icon === CodeXml ? 'purple' : 'green')}>
          <Icon />
        </span>
        <span>
          <strong>{t.name}</strong>
          <small>
            {t.taskId} · {kinds[t.kind]}
          </small>
        </span>
      </Link>
      <Link
        className="row task-room"
        to={'/sessions/' + encodeURIComponent(t.sessionId)}
        title={room?.title}
      >
        <MessageSquareText />
        <span>{room?.title ?? '会话不可用'}</span>
      </Link>
      <Link
        className="task-grant"
        to={mockMode ? '/access/' + t.engagementId : path + '#grant'}
        state={state}
        title={t.engagementName}
      >
        <span>{t.engagementName}</span>
        <small>{t.engagementId}</small>
      </Link>
      <Status task={t} />
      <div className="row task-meter" title={t.progressBasis}>
        <span role="progressbar" aria-label={t.name + ' 执行进度'} aria-valuenow={t.progress}>
          <i
            style={{
              width: t.progress + '%',
              background:
                t.progress === 100
                  ? 'var(--mint)'
                  : t.status === 'paused'
                    ? 'var(--orange)'
                    : 'var(--blue)',
            }}
          />
        </span>
        {t.progress}%
      </div>
      <div className="task-pending">
        {t.pendingApprovals ? (
          <Link
            className="row"
            to={
              t.pendingApprovals === 1
                ? '/reviews/' + t.pendingApprovalIds[0]
                : '/reviews?status=pending&' + (mockMode ? 'query=' : 'taskId=') + t.taskId
            }
          >
            <Clock />
            {t.pendingApprovals} 待审批
          </Link>
        ) : (
          <span>—</span>
        )}
      </div>
      <div className="task-event" title={taskActivity(t)}>
        <span>{t.pendingApprovals ? '等待审批' : taskActivity(t)}</span>
        <small>{time}</small>
      </div>
      <div className="row task-line-actions">
        <Link
          className="icon blue"
          aria-label={'与 Pi 对话 · ' + t.name}
          title="与 Pi 对话"
          to={path + '?chat=1'}
          state={state}
        >
          <MessageSquareText />
        </Link>
        {!mockMode && t.actions.length ? (
          <TaskActions task={t} />
        ) : (
          <Link className="icon" aria-label={'任务详情 · ' + t.name} to={path} state={state}>
            <ChevronRight />
          </Link>
        )}
      </div>
    </div>
  )
}

export function Tasks() {
  const tasks = useTasks(),
    rooms = useRooms('', 'all')
  const { search } = useLocation()
  const { value, change, slice, reset } = useCatalog('tasks')
  const ready = !!tasks.data && !!rooms.data
  const back = '/tasks' + search
  useLayoutEffect(() => {
    if (!ready) return
    const saved = readLocal('list-position', { url: '', y: 0 })
    const before = new URL(saved.url, location.origin)
    const next = new URL(back, location.origin)
    before.searchParams.delete('fold')
    next.searchParams.delete('fold')
    if (saved.url === back) window.scrollTo(0, saved.y)
    else if (before.href !== next.href) window.scrollTo(0, 0)
    return () => writeLocal('list-position', { url: back, y: window.scrollY })
  }, [ready, back])
  if (!tasks.data) return <QueryState query={tasks} />
  if (!rooms.data) return <QueryState query={rooms} />
  const roomMap = new Map(rooms.data.items.map((r) => [r.sessionId, r]))
  const all = tasks.data.items,
    draft = draftRoute()
  const grouped = value('group') === 'session'
  const pending = value('pending') === 'true' ? '1' : value('pending'),
    sessionId = value('sessionId'),
    grant = value('grant'),
    status = value('status') === 'all' ? '' : value('status'),
    order = value('order')
  const filters = [pending, grant, order, sessionId].filter(Boolean).length
  const expanded = !!value('filters')
  const query = value('query').trim().toLowerCase()
  const folded = value('fold').split(',').filter(Boolean)
  // The mock collection is stored newest first. Updates do not change creation order.
  const rows = all.filter(
    (t) =>
      (!pending || (pending === 'false' ? !t.pendingApprovals : !!t.pendingApprovals)) &&
      (!sessionId || sessionId === t.sessionId) &&
      (!status || t.status === status) &&
      (!grant || t.engagementId === grant) &&
      [
        t.name,
        t.taskId,
        t.kind,
        kinds[t.kind],
        roomMap.get(t.sessionId)?.title,
        t.engagementId,
        t.engagementName,
      ].some((v) => v?.toLowerCase().includes(query)),
  )
  if (order === 'oldest') rows.reverse()
  if (order === 'progress') rows.sort((a, b) => b.progress - a.progress)
  if (order === 'name_asc') rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  if (order === 'updated_desc') rows.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const row = (t: Task) => (
    <TaskRow key={t.taskId} task={t} room={roomMap.get(t.sessionId)} back={back} />
  )
  const page = grouped ? slice([...new Set(rows.map((t) => t.sessionId))]) : slice(rows)
  const grants = new Map(all.map((t) => [t.engagementId, t.engagementName]))
  return (
    <div className="stack task-center">
      <div className="apart catalog-heading">
        <div>
          <h1>任务中心</h1>
          <small>跨会话查看任务进度，跟进审批与执行结果。</small>
        </div>
        <div className="row">
          <SwitchGroup className="tabs" label="任务视图">
            <button className="row" aria-pressed={!grouped} onClick={() => change('group', '')}>
              <List />
              列表
            </button>
            <button className="row" aria-pressed={grouped} onClick={() => change('group', 'session')}>
              <Layers />
              按会话
            </button>
          </SwitchGroup>
          <Link className="btn primary" state={{ taskList: back }} to={draft || '/tasks/new'}>
            {draft ? (
              <>
                <Pencil />
                继续填写
              </>
            ) : (
              <>
                <Plus />
                新建任务
              </>
            )}
          </Link>
        </div>
      </div>
      <Brief items={all} draft={draft} />
      <section className="card task-table">
        <div className="apart task-toolbar">
          <SwitchGroup className="task-states" label="任务状态">
            <button aria-pressed={!status} onClick={() => change('status', '')}>
              全部任务 <span>{all.length}</span>
            </button>
            {states.map((s, i) => {
              const count = all.filter((t) => t.status === s).length
              return i < 4 || count || s === status ? (
                <button key={s} aria-pressed={status === s} onClick={() => change('status', s)}>
                  {statusText[s]} <span>{count}</span>
                </button>
              ) : null
            })}
          </SwitchGroup>
          <div className="row task-tools">
            <label className="finder">
              <Search />
              <input
                type="search"
                aria-label="搜索任务、会话、编号、类型或授权"
                placeholder="搜索任务、会话或编号"
                value={value('query')}
                onChange={(e) => change('query', e.target.value)}
              />
            </label>
            <button
              className={'btn ' + (expanded || filters ? 'soft' : '')}
              aria-expanded={expanded}
              onClick={() => change('filters', expanded ? '' : '1')}
            >
              <SlidersHorizontal />
              筛选{filters ? ' · ' + filters : ''}
            </button>
          </div>
        </div>
        {expanded && (
          <div className="row wrap task-tools-extra pane-enter">
            {!mockMode && (
              <>
                <select
                  value={sessionId}
                  aria-label="按会话筛选"
                  onChange={(e) => change('sessionId', e.target.value)}
                >
                  <option value="">全部会话</option>
                  {rooms.data.items.map((r) => (
                    <option key={r.sessionId} value={r.sessionId}>
                      {r.title}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="待审批筛选"
                  value={pending}
                  onChange={(e) => change('pending', e.target.value)}
                >
                  <option value="">全部审批状态</option>
                  <option value="1">有待审批</option>
                  <option value="false">无待审批</option>
                </select>
              </>
            )}
            <select
              aria-label="按授权筛选"
              value={grant}
              onChange={(e) => change('grant', e.target.value)}
            >
              <option value="">全部授权</option>
              {[...grants].map(([id, name]) => (
                <option value={id} key={id}>
                  {id} · {name}
                </option>
              ))}
            </select>
            <select aria-label="排序" value={order} onChange={(e) => change('order', e.target.value)}>
              <option value="">最近创建</option>
              <option value="oldest">最早创建</option>
              {!mockMode && (
                <>
                  <option value="name_asc">名称升序</option>
                  <option value="updated_desc">最近更新</option>
                </>
              )}
              <option value="progress">进度从高到低</option>
            </select>
            <button
              className={'btn ' + (pending === '1' ? 'soft' : '')}
              aria-pressed={pending === '1'}
              onClick={() => change('pending', pending === '1' ? '' : '1')}
            >
              <Inbox />
              仅看待审批
            </button>
            {mockMode && (
              <Link className="link" state={{ taskList: back }} to="/tasks/states/empty">
                演示状态
              </Link>
            )}
            <button className="link ml-auto" onClick={reset}>
              <Undo2 />
              重置
            </button>
          </div>
        )}
        <div className="task-line task-labels">
          {['任务名称', '所属会话', '关联授权', '状态', '执行进度', '待办', '最近活动', '操作'].map(
            (s) => (
              <span key={s}>{s}</span>
            ),
          )}
        </div>
        {page.items.map((item) => {
          if (typeof item !== 'string') return row(item)
          const members = rows.filter((t) => t.sessionId === item),
            room = roomMap.get(item),
            open = !folded.includes(item)
          return (
            <section key={item}>
              <button
                className="row task-group"
                aria-expanded={open}
                onClick={() => change('fold', toggleId(folded, item).join(','))}
              >
                <ChevronDown />
                <MessageSquareText />
                <strong>
                  {room?.title ?? '会话不可用'}
                  {room?.state === 'archived' ? ' · 已归档' : ''}
                </strong>
                <small>{members.length} 个任务</small>
              </button>
              {open && members.map(row)}
            </section>
          )
        })}
        {!rows.length && (
          <div className="state">
            没有匹配的任务
            <button className="link" onClick={reset}>
              清空筛选
            </button>
          </div>
        )}
        {page.footer}
      </section>
    </div>
  )
}
