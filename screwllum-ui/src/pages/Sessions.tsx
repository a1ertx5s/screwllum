import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Archive,
  ArrowUpRight,
  ChevronRight,
  Clock,
  Ellipsis,
  FileText,
  MessagesSquare,
  PanelRight,
  Paperclip,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react'
import {
  api,
  cache,
  unwrap,
  useSession,
  mutationHeaders,
  versionHeaders,
  mockMode,
  type S,
  type Task,
} from '../api/client'
import { useOptions, useRooms, useAttachments } from '../api/workspace'
import { Pi, Modal, QueryState, Status, useNarrow } from '../components/ui/common'
import { Chat } from '../components/Chat'
import { Attachments, PreviewFile, sizeText } from '../components/Attachments'
import { ConfigSummary } from '../components/Config'

function TaskCard({
  task,
  focus,
  files,
  open,
}: {
  task: Task
  focus: boolean
  files: S['Attachment'][]
  open: () => void
}) {
  const taskId = task.taskId
  const exec = useQuery({
    queryKey: ['execution', taskId],
    queryFn: () => unwrap(api.GET('/tasks/{taskId}/execution', { params: { path: { taskId } } })),
  })
  const count = files.filter((f) => f.taskIds.includes(taskId)).length
  const b = exec.data?.budget
  return (
    <div className={'context-card ' + (focus ? 'focus' : '')}>
      <div className="apart">
        <small className={focus ? 'row accent' : 'row'}>
          {focus ? (
            <>
              <Sparkles />
              Pi 当前关注
            </>
          ) : (
            taskId
          )}
        </small>
        <Status task={task} />
      </div>
      <Link className="apart" to={'/tasks/' + taskId}>
        <strong>{task.name}</strong>
        <ArrowUpRight />
      </Link>
      <small>
        {task.engagementId} · {focus ? taskId : task.phase}
      </small>
      <div className="row">
        <progress value={task.progress} max={100} />
        <small>{task.progress}%</small>
      </div>
      {b && (
        <div className="apart">
          <small>
            轮次 {b.usedTurns} / {b.limits.turns}
          </small>
          <small>
            工具调用 {b.usedCalls} / {b.limits.calls}
          </small>
        </div>
      )}
      {task.pendingApprovalIds.map((id) => (
        <Link className="link warning" to={'/reviews/' + id} key={id}>
          <Clock />
          等待审批 · {id}
        </Link>
      ))}
      {!!count && (
        <button className="link accent" onClick={open}>
          <Paperclip />
          引用 {count} 份附件
        </button>
      )}
    </div>
  )
}
function TaskContext({ taskId, tab }: { taskId: string; tab: string }) {
  const info = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => unwrap(api.GET('/tasks/{taskId}', { params: { path: { taskId } } })),
  })
  if (!info.data) return <QueryState query={info} />
  const { task, engagement: e, config } = info.data
  return (
    <section className="context-card">
      <strong>{task.name}</strong>
      {tab === '授权' ? (
        <>
          <Link className="link accent" to={'/access/' + e.engagementId + '?version=' + e.version}>
            {e.name}
            <ArrowUpRight />
          </Link>
          <small>
            {e.engagementId} · v{e.version} · {e.policy === 'read_only' ? '仅读取' : '写入前确认'}
          </small>
          <span>{e.scope}</span>
          <small>排除项　{e.exclusions.join('、') || '无'}</small>
          <small>
            {e.validFrom} 至 {e.validTo}
          </small>
        </>
      ) : (
        <>
          <small>
            {config.source === 'custom' ? '本任务覆盖' : '继承默认值'} · v{config.defaultsVersion}
          </small>
          <ConfigSummary config={config} />
          <Link to={'/tasks/' + taskId} className="link accent">
            任务详情 <ChevronRight />
          </Link>
        </>
      )}
    </section>
  )
}
function SessionDefaults({ focus }: { focus?: string }) {
  const options = useOptions()
  if (!options.data) return <QueryState query={options} />
  return (
    <section className="context-card">
      <strong>会话模型与调度</strong>
      <small>Pi Engine 调度 Planner 和 Worker</small>
      <span>当前关注 · {focus ?? '暂无关注任务'}</span>
      <small>新任务默认配置 · v{options.data.defaults.defaultsVersion}</small>
      <ConfigSummary config={options.data.defaults} models={options.data.models} />
      <Link className="link accent" to="/settings/models">
        模型分配
      </Link>
      <Link className="link accent" to="/settings/defaults">
        任务默认值
      </Link>
    </section>
  )
}
function Context({
  room,
  tab,
  select,
  close,
}: {
  room: S['SessionDetail']
  tab: string
  select: (tab: string) => void
  close: () => void
}) {
  const { session: s, tasks } = room
  const files = useAttachments(s.sessionId)
  const [preview, show] = useState<S['Attachment']>()
  const active = s.state === 'open'
  return (
    <div className="context-inner">
      <div className="apart context-head">
        <h2>会话上下文</h2>
        <button className="icon" aria-label="收起会话上下文" onClick={close}>
          <PanelRight />
        </button>
      </div>
      <SwitchGroup>
        {['任务', '附件', '授权', '设置'].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>
            {t}
          </button>
        ))}
      </SwitchGroup>
      <div key={s.sessionId + tab} className="stack context-scroll pane-enter">
        {tab === '附件' ? (
          <Attachments key={s.sessionId} room={room} />
        ) : (
          <>
            {tab === '设置' && (
              <SessionDefaults focus={tasks.find((t) => t.taskId === s.activeTaskId)?.name} />
            )}
            <div className="apart">
              <strong>关联任务 · {tasks.length}</strong>
              {active && (
                <Link className="link accent" to={'/tasks/new?sessionId=' + s.sessionId}>
                  添加任务
                  <Plus />
                </Link>
              )}
            </div>
            {tab === '任务' && (
              <>
                {mockMode && active && (
                  <div className="row focus-select">
                    <Sparkles />
                    <select
                      aria-label="模拟 Pi 关注任务"
                      title="仅模拟 Pi 当前关注，不改变收件目标"
                      value={s.activeTaskId ?? ''}
                      onChange={async (e) => {
                        const target = e.target.value
                        const { simulateFocus } = await import('../mocks/sessions')
                        simulateFocus(s.sessionId, target || null)
                      }}
                    >
                      <option value="">Pi 暂无关注任务</option>
                      {tasks.map((t) => (
                        <option key={t.taskId} value={t.taskId}>
                          Pi 关注 · {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {tasks.map((t) => (
                  <TaskCard
                    task={t}
                    key={t.taskId}
                    focus={s.activeTaskId === t.taskId}
                    files={files.data?.items ?? []}
                    open={() => select('附件')}
                  />
                ))}
                <div className="apart">
                  <strong>会话附件 · {room.attachmentCount}</strong>
                  <button className="link accent" onClick={() => select('附件')}>
                    查看全部
                  </button>
                </div>
                {!!files.data?.total && (
                  <div className="context-card compact-files">
                    {files.data.items.slice(0, 3).map((f) => (
                      <button className="row file-name" key={f.attachmentId} onClick={() => show(f)}>
                        <span className="tile blue">
                          <FileText />
                        </span>
                        <span>
                          {f.file.name}
                          <small>
                            {sizeText(f.file.bytes)} ·{' '}
                            {f.taskIds.length ? f.taskIds.length + ' 个引用' : '仅此会话'}
                          </small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {preview && <PreviewFile item={preview} close={() => show(undefined)} />}
              </>
            )}
            {tab !== '任务' &&
              tasks.map((t) => <TaskContext taskId={t.taskId} key={t.taskId} tab={tab} />)}
            {!tasks.length && <small>会话暂无任务，可先与 Pi 讨论目标。</small>}
          </>
        )}
      </div>
    </div>
  )
}

export function Sessions() {
  const { sessionId } = useParams()
  const fresh = sessionId === 'new'
  const navigate = useNavigate()
  const [params, update] = useSearchParams()
  const [search, setSearch] = useState('')
  const [tab, select] = useState('任务')
  const [drawer, view] = useState<'list' | 'info'>()
  const [expanded, expand] = useState(true)
  const listButton = useRef<HTMLButtonElement>(null)
  const infoButton = useRef<HTMLButtonElement>(null)
  const drawerOpener = useRef<HTMLButtonElement | null>(null)
  const overlayContext = useNarrow('(max-width: 1220px)')
  const overlayList = useNarrow('(max-width: 780px)')
  const showInfo = overlayContext ? drawer === 'info' : expanded
  const showList = !overlayList || drawer === 'list'
  const shade = (drawer === 'info' && overlayContext) || (drawer === 'list' && overlayList)
  useLayoutEffect(() => {
    if (shade) {
      drawerOpener.current = drawer === 'info' ? infoButton.current : listButton.current
    } else if (drawerOpener.current) {
      drawerOpener.current.focus({ preventScroll: true })
      drawerOpener.current = null
    }
  }, [drawer, shade])
  const [dialog, prompt] = useState<'管理会话' | '重命名会话' | '归档会话'>()
  const [title, setTitle] = useState('')
  const all = useRooms('', 'all')
  const results = useRooms(search, 'all')
  const id = fresh
    ? ''
    : (sessionId ??
      all.data?.items.find((s) => s.state === 'open')?.sessionId ??
      all.data?.items[0]?.sessionId ??
      '')
  const detail = useSession(id)
  const room = detail.data
  const s = room?.session
  const [archived, filter] = useState<boolean>()
  const showArchive = archived ?? s?.state === 'archived'
  const list = results.data?.items.filter((x) => x.state === (showArchive ? 'archived' : 'open'))
  const target = room?.tasks.find((t) => t.taskId === params.get('task'))
  const save = useMutation({
    mutationFn: (body: S['EditSession'] | null) =>
      body
        ? unwrap(
            api.PATCH('/sessions/{sessionId}', {
              params: { path: { sessionId: id }, header: versionHeaders(s!.version) },
              body,
            }),
          )
        : unwrap(
            api.POST('/sessions', {
              params: { header: mutationHeaders() },
              body: { title: title.trim() || '新会话' },
            }),
          ),
    onSuccess: async (result, body) => {
      await cache.invalidateQueries()
      prompt(undefined)
      view(undefined)
      if (!body) setSearch('')
      filter(result.state === 'archived')
      navigate('/sessions/' + result.sessionId)
    },
    onError: () => cache.invalidateQueries(),
  })
  useEffect(() => {
    view(undefined)
  }, [overlayContext, overlayList])
  useEffect(() => {
    view(undefined)
    filter(undefined)
    prompt(undefined)
  }, [sessionId])
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !(e.target instanceof Element && e.target.closest('[role="dialog"]'))
      )
        view(undefined)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  function create() {
    setTitle('')
    save.reset()
    navigate('/sessions/new')
  }
  if (fresh)
    return (
      <div className="session-shell hide-context">
        <form
          className="new-session stack pane-enter"
          onSubmit={(e) => {
            e.preventDefault()
            if (title.trim()) save.mutate(null)
          }}
        >
          <Pi size={46} />
          <h1>新建会话</h1>
          <p className="muted">先为会话起个名字，稍后再添加任务和资料。</p>
          <label>
            会话名称
            <input
              className="field"
              autoFocus
              required
              maxLength={60}
              placeholder="例如，季度交付复核"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {save.error && <p role="alert">{save.error.message}</p>}
          <div className="row">
            <Link to="/sessions" className="btn">
              取消
            </Link>
            <button className="btn primary" disabled={!title.trim() || save.isPending}>
              <Plus />
              创建会话
            </button>
          </div>
        </form>
      </div>
    )
  const readOnly = s?.state === 'archived'
  function showContext() {
    if (overlayContext) view('info')
    else expand((value) => !value)
  }
  return (
    <div className={'session-shell ' + (expanded ? '' : 'hide-context ')}>
      <button
        className={'session-shade ' + (shade ? 'visible' : '')}
        inert={!shade}
        onClick={() => view(undefined)}
        aria-label="关闭侧栏"
      />
      <aside
        id="room-index"
        inert={!showList || (shade && drawer === 'info')}
        className={'room-index ' + (drawer === 'list' ? 'visible' : '')}
      >
        <h1>AI 会话</h1>
        <button className="btn primary" onClick={create}>
          <Plus />
          新建会话
        </button>
        <div className="finder">
          <Search />
          <input
            placeholder="搜索会话、任务、附件"
            aria-label="搜索会话、任务、附件"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <SwitchGroup>
          {[false, true].map((a) => (
            <button key={String(a)} aria-pressed={a === showArchive} onClick={() => filter(a)}>
              {a ? '已归档' : '会话'}{' '}
              {results.data?.items.filter((x) => x.state === (a ? 'archived' : 'open')).length ?? 0}
            </button>
          ))}
        </SwitchGroup>
        <SwitchGroup key={String(showArchive)} className="room-links pane-enter">
          {list ? (
            list.map((x) => (
              <Link
                className={x.sessionId === id ? 'chosen' : ''}
                aria-current={x.sessionId === id ? 'page' : undefined}
                key={x.sessionId}
                to={'/sessions/' + x.sessionId}
                onClick={() => view(undefined)}
              >
                <strong className="row">
                  {x.pinned ? <Pin /> : <MessagesSquare />}
                  <span className="truncate">{x.title}</span>
                </strong>
                <small className="apart">
                  {x.taskIds.length} 个任务 <span>{x.lastActivityAt.slice(5, 10)}</span>
                </small>
              </Link>
            ))
          ) : (
            <QueryState query={results} />
          )}
          {list?.length === 0 && (
            <small className="state">
              {search ? '没有匹配的会话' : showArchive ? '暂无已归档会话' : '暂无会话'}
            </small>
          )}
        </SwitchGroup>
        <small className="room-foot">{mockMode ? '本地演示 · 仅当前标签页' : '会话工作区'}</small>
      </aside>
      <div className="room-center" inert={shade}>
        <div className="apart session-heading">
          <div className="row">
            <button
              className="icon session-menu"
              ref={listButton}
              aria-label="会话列表"
              aria-expanded={showList}
              aria-controls="room-index"
              onClick={() => view('list')}
            >
              <MessagesSquare />
            </button>
            <h2 className="truncate">
              {s?.title ?? all.data?.items.find((r) => r.sessionId === id)?.title ?? 'AI 会话'}
            </h2>
            <span className="badge gray">
              {readOnly ? '已归档' : (room?.tasks.length ?? 0) + ' 个任务'}
            </span>
          </div>
          <div className="row">
            {s && !readOnly && (
              <Link aria-label="新建任务" className="link accent" to={'/tasks/new?sessionId=' + id}>
                <Plus />
                <span>新建任务</span>
              </Link>
            )}
            <button
              className="icon"
              aria-label="管理会话"
              disabled={!s}
              onClick={() => {
                save.reset()
                prompt('管理会话')
              }}
            >
              <Ellipsis />
            </button>
            <button
              className="icon info-toggle"
              ref={infoButton}
              aria-label="会话上下文"
              aria-expanded={showInfo}
              aria-controls="room-context"
              onClick={showContext}
            >
              <PanelRight />
            </button>
          </div>
        </div>
        {room ? (
          <Chat
            key={id}
            sessionId={id}
            task={target}
            room={room}
            readOnly={readOnly}
            changeTarget={(taskId) => update(taskId ? { task: taskId } : {})}
          />
        ) : id ? (
          <QueryState query={detail} />
        ) : (
          <div className="state">
            <button className="btn" onClick={create}>
              创建第一个会话
            </button>
          </div>
        )}
      </div>
      <aside
        id="room-context"
        inert={!showInfo}
        className={'room-context ' + (drawer === 'info' ? 'visible' : '')}
      >
        {room && (
          <Context
            key={id}
            room={room}
            tab={tab}
            select={select}
            close={() => {
              if (!overlayContext) expand(false)
              view(undefined)
            }}
          />
        )}
      </aside>
      {dialog && (
        <Modal title={dialog} close={() => prompt(undefined)}>
          {dialog === '管理会话' && s ? (
            <div>
              <button
                className="list-row"
                disabled={save.isPending}
                onClick={() => save.mutate({ pinned: !s.pinned })}
              >
                {s.pinned ? '取消置顶' : '置顶会话'}
                <Pin />
              </button>
              <button
                className="list-row"
                onClick={() => {
                  setTitle(s.title)
                  prompt('重命名会话')
                }}
              >
                重命名会话
                <Pencil />
              </button>
              {readOnly ? (
                <button className="list-row" onClick={() => save.mutate({ state: 'open' })}>
                  恢复会话
                  <RotateCcw />
                </button>
              ) : (
                <button className="list-row danger" onClick={() => prompt('归档会话')}>
                  归档会话
                  <Archive />
                </button>
              )}
            </div>
          ) : dialog === '归档会话' ? (
            <div className="stack">
              <p>归档后，历史消息与附件可回看，任务进度保持不变。恢复后可继续发送消息。</p>
              <button
                className="btn primary"
                disabled={save.isPending}
                onClick={() => save.mutate({ state: 'archived' })}
              >
                确认归档
              </button>
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                save.mutate({ title: title.trim() })
              }}
            >
              <label>
                会话名称
                <input
                  autoFocus
                  className="field"
                  maxLength={60}
                  placeholder="新会话"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <button
                className="btn primary"
                disabled={save.isPending || (dialog === '重命名会话' && !title.trim())}
              >
                保存名称
              </button>
            </form>
          )}
          {save.error && <p role="alert">{save.error.message}</p>}
        </Modal>
      )}
    </div>
  )
}
