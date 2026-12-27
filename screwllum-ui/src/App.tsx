import { useCursor } from './components/ui/Pager'
import { loadNotifications, readNotifications } from './api/notifications'
import { markNotificationsRead } from './api/businessEvents'
import { StreamStatus } from './components/StreamStatus'
import { SearchBox } from './components/SearchBox'
import { TaskStates } from './pages/TaskStates'
import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { NavLink, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Bell, ChevronRight, CircleHelp, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react'
import { cache, mockMode, useOverview } from './api/client'
import { Modal, QueryState, useNarrow } from './components/ui/common'
import { Dashboard } from './pages/Dashboard'
import { Tasks } from './pages/Workspace'
import { Reviews } from './pages/Reviews'
import { Library, Issues } from './pages/Archive'
import { useSettings } from './api/workspace'
import { settingsLabels, navigation } from './pages/navigation'
const Sessions = lazy(() => import('./pages/Sessions').then((m) => ({ default: m.Sessions })))
const TaskDetail = lazy(() => import('./pages/TaskDetail').then((m) => ({ default: m.TaskDetail })))
const NewTask = lazy(() => import('./pages/NewTask').then((m) => ({ default: m.NewTask })))
const Access = lazy(() => import('./pages/Access').then((m) => ({ default: m.Access })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))
const Wiki = lazy(() => import('./pages/Wiki').then((m) => ({ default: m.Wiki })))
const Reports = lazy(() => import('./pages/Reports').then((m) => ({ default: m.Reports })))

type Panel = '搜索工作空间' | '通知' | '使用帮助' | '操作员信息' | '重置演示数据'
function detailLabel(section: string, id: string, title: string) {
  switch (section) {
    case 'tasks':
      return id === 'states' ? '状态演示' : id === 'new' || id === 'demo' ? '新建任务' : '任务详情'
    case 'sessions':
      return id === 'new' ? '新建会话' : '会话详情'
    case 'reviews':
      return '审批详情'
    case 'access':
      return id === 'new' ? '新建授权' : '授权详情'
    case 'library':
      return '证据详情'
    case 'issues':
      return '发现详情'
    case 'wiki':
      return id === 'import' ? '导入文档' : id === 'new' ? '新建文档' : '文档详情'
    case 'reports':
      return '报告详情'
    case 'settings':
      return id === 'preferences' ? '界面与通知' : (settingsLabels[id] ?? title)
    default:
      return title
  }
}
export function App() {
  const loc = useLocation()
  const narrow = useNarrow()
  const [collapsed, toggle] = useState(false)
  const [mobile, setMobile] = useState(false)
  const [panel, show] = useState<Panel>()
  const summary = useOverview()
  const settings = useSettings()
  const prefs = settings.data?.preferences
  useLayoutEffect(() => {
    document.documentElement.classList.toggle('no-motion', prefs?.motion === false)
  }, [prefs?.motion])
  const [unreadOnly, filterNotifications] = useState(false)
  const hidden = mockMode
    ? []
    : [
        ...(prefs?.notifyReview === false ? ['approval'] : []),
        ...(prefs?.notifyIssue === false ? ['finding'] : []),
        ...(prefs?.notifyExpiry === false ? ['expiry'] : []),
      ]
  const pager = useCursor(panel === '通知' ? JSON.stringify([unreadOnly, hidden]) : 'closed')
  const filtered = !mockMode && panel === '通知' && unreadOnly
  const cursor = !mockMode && panel === '通知' ? pager.cursor : undefined
  const summaryNotes = useQuery({
    queryKey: hidden.length ? ['notifications', 'visible', hidden] : ['notifications'],
    queryFn: ({ signal }) => loadNotifications(signal, hidden),
  })
  const paged = useQuery({
    queryKey: ['notifications', filtered, cursor, hidden],
    enabled: !!cursor || filtered,
    queryFn: ({ signal }) => loadNotifications(signal, hidden, filtered, cursor),
  })
  const notes = cursor || filtered ? paged : summaryNotes
  const mark = useMutation({
    mutationFn: (ids: string[] | 'all') => readNotifications(ids, hidden),
    onMutate: () => new Map(notes.data?.items.map((n) => [n.notificationId, n.version])),
    onSuccess: (result, _, versions) => {
      if (mockMode) return markNotificationsRead(result, versions)
      if (filtered && cursor && panel === '通知') pager.reset()
      return cache.invalidateQueries({ queryKey: ['notifications'] })
    },
    onError: () => cache.invalidateQueries({ queryKey: ['notifications'] }),
  })
  const [, section, id] = loc.pathname.split('/')
  const title = navigation.find(([path]) => section === path)?.[1] ?? '工作空间'
  useEffect(() => {
    show(undefined)
    filterNotifications(false)
    setMobile(false)
    document.title = title + ' · Screwllum'
  }, [loc, title])
  const builder = loc.pathname === '/tasks/new' && !!loc.state?.taskList
  const page = ['access', 'issues', 'library', 'reports'].includes(section) ? section : loc.pathname
  useEffect(() => {
    if (page !== '/tasks' && !builder) window.scrollTo(0, 0)
  }, [page, builder])
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show('搜索工作空间')
      }
      if (e.key === 'Escape') setMobile(false)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  const expanded = narrow ? mobile : !collapsed
  const link = ([path, label, Icon]: (typeof navigation)[number]) => {
    const pending = prefs?.badge !== false && path === 'reviews' ? summary.data?.pendingApprovals : 0
    const count = pending ? pending + ' 项待审批' : undefined
    return (
      <NavLink
        to={'/' + path}
        aria-label={label}
        aria-description={count}
        data-tip={count ? label + ' · ' + count : label}
        key={path}
        className="nav"
      >
        <Icon />
        <span className="nav-label">{label}</span>
        {!!pending && <span className="badge orange ml-auto">{pending}</span>}
      </NavLink>
    )
  }
  return (
    <div
      className={
        'app ' +
        (section === 'sessions' ? 'session-mode ' : '') +
        (collapsed ? 'collapsed ' : '') +
        (mobile ? 'mobile-open' : '')
      }
    >
      {mobile && <button className="veil" aria-label="关闭菜单" onClick={() => setMobile(false)} />}
      <aside id="workspace-sidebar" className="side" aria-label="侧边栏">
        <div className="brand">
          <Link to="/dash" className="row" aria-label="Screwllum" data-tip="返回工作台">
            <img src="/logo.svg" width="35" alt="" />
            <span className="nav-label">Screwllum</span>
          </Link>
          <button className="icon mobile" aria-label="收起侧栏" onClick={() => setMobile(false)}>
            <X />
          </button>
        </div>
        <nav aria-label="工作空间">
          <div className="side-extra">
            <small>工作空间</small>
          </div>
          {navigation.slice(0, -1).map(link)}
        </nav>
        <div className="side-extra">
          {prefs?.recents !== false && (
            <div className="recent">
              <small>最近会话</small>
              {!mockMode && summary.data?.recentSessions.length === 0 && <small>暂无会话</small>}
              {summary.data?.recentSessions.map((s) => (
                <Link key={s.sessionId} to={'/sessions/' + s.sessionId} className="nav" title={s.title}>
                  <i
                    className={
                      'dot ' +
                      (summary.data?.recentTasks.some(
                        (t) => t.sessionId === s.sessionId && t.status === 'active',
                      )
                        ? 'online'
                        : '')
                    }
                  />
                  <span className="truncate">{s.title}</span>
                  <small>{s.taskIds.length}</small>
                </Link>
              ))}
            </div>
          )}
        </div>
        <div className="side-extra side-art">
          <img src="/land.svg" alt="" />
        </div>
        <div className="side-end">
          {link(navigation[9])}
          <button
            className="nav"
            aria-label="使用帮助"
            data-tip="使用帮助"
            onClick={() => show('使用帮助')}
          >
            <CircleHelp />
            <span className="nav-label">使用帮助</span>
          </button>
          <div className="side-extra">
            {mockMode ? (
              <button className="env apart" onClick={() => show('重置演示数据')}>
                <span className="row">
                  <i className="dot online" />
                  本地演示
                </span>
                <span className="row">
                  重置数据 <ChevronRight />
                </span>
              </button>
            ) : (
              <div className="env apart">
                Web API <span>本机工作区</span>
              </div>
            )}
          </div>
        </div>
      </aside>
      <header className="bar apart">
        <div className="row crumbs">
          <button
            className="icon"
            aria-label="切换侧边栏"
            aria-expanded={expanded}
            aria-controls="workspace-sidebar"
            title={expanded ? '收起侧边栏' : '展开侧边栏'}
            onClick={() => (narrow ? setMobile(!mobile) : toggle(!collapsed))}
          >
            {expanded ? <PanelLeftClose /> : <PanelLeftOpen />}
          </button>
          <span className="sep" />
          <Link
            to={(section === 'tasks' && id && loc.state?.taskList) || (id ? '/' + section : '/dash')}
          >
            {id ? title : '工作空间'}
          </Link>
          <ChevronRight />
          <strong>{id ? detailLabel(section, id, title) : title}</strong>
        </div>
        <div className="row controls">
          <button className="search row" aria-label="搜索工作空间" onClick={() => show('搜索工作空间')}>
            <Search />
            <span>搜索工作空间...</span>
            <kbd>⌘ K</kbd>
          </button>
          <StreamStatus />
          <button className="icon bell" aria-label="通知" onClick={() => show('通知')}>
            <Bell />
            {prefs?.badge !== false && !!summaryNotes.data?.unreadCount && <i />}
          </button>
          <span className="sep" />
          <button aria-label="操作员信息" onClick={() => show('操作员信息')}>
            <img className="rounded-full" src="/avatar.svg" width="34" alt="" />
          </button>
        </div>
      </header>
      <main className="content">
        <Suspense fallback={<div className="state">正在加载…</div>}>
          <Routes location={builder ? loc.state.taskList : undefined}>
            <Route
              path="/"
              element={
                settings.isPending ? (
                  <div className="state">正在载入工作空间…</div>
                ) : (
                  <Navigate to={'/' + (prefs?.start ?? 'dash')} replace />
                )
              }
            />
            <Route path="/dash" element={<Dashboard />} />
            <Route path="/tasks" element={<Tasks />} />
            {mockMode && (
              <>
                <Route path="/tasks/states/:scene" element={<TaskStates />} />
                <Route
                  path="/tasks/demo"
                  element={<Navigate replace state={loc.state} to="/tasks/new?demo=walkthrough" />}
                />
                <Route path="/task/0" element={<Navigate replace to="/tasks/TSK-2026-048" />} />
              </>
            )}
            {!mockMode && <Route path="/tasks/demo" element={<Navigate replace to="/tasks" />} />}
            <Route path="/tasks/new" element={<NewTask key={loc.search} />} />
            <Route path="/tasks/:taskId" element={<TaskDetail key={loc.pathname + loc.search} />} />
            <Route path="/sessions/:sessionId?" element={<Sessions />} />
            <Route path="/reviews/:approvalId?" element={<Reviews />} />
            <Route path="/library/:recordId?" element={<Library />} />
            <Route path="/issues/:recordId?" element={<Issues />} />
            <Route path="/reports/:recordId?" element={<Reports />} />
            <Route path="/access/:recordId?" element={<Access />} />
            <Route path="/wiki/:recordId?" element={<Wiki />} />
            <Route path="/settings/tasks" element={<Navigate replace to="/settings/defaults" />} />
            <Route path="/settings/:tab?" element={<Settings />} />
            <Route
              path="*"
              element={
                !mockMode ? (
                  <Navigate replace to="/dash" />
                ) : (
                  <div className="state">
                    <h1>没有找到该页面</h1>
                    <Link className="btn primary" to="/dash">
                      返回工作台
                    </Link>
                  </div>
                )
              }
            />
          </Routes>
          {builder && <NewTask key={loc.search} />}
        </Suspense>
      </main>
      {panel && (
        <Modal title={panel} close={() => show(undefined)}>
          {panel === '搜索工作空间' && <SearchBox />}
          {panel === '使用帮助' && !mockMode && (
            <div className="stack">
              <p>按 Ctrl / ⌘ + K 搜索会话、任务、资料与设置。在系统设置中管理服务商和模型分配。</p>
              <p>在 AI 会话中新建会话并上传资料。同一份附件可以用于该会话下的多个任务。</p>
              <p>
                进入任务中心新建任务，可在表单内登记业务授权。创建后保存为草稿。可在任务详情与 Pi
                对话、开始任务、查看节点记录，在审批中心处理待办。
              </p>
              <p>
                点击任务统计卡片查看历史记录，在证据库核对归档文件。复核安全发现后可在报告中心生成或更新报告，下载指定版本。
              </p>
              <p>点击顶栏的实时连接查看同步状态。断线后会自动尝试恢复。</p>
            </div>
          )}
          {panel === '使用帮助' && mockMode && (
            <div className="stack">
              <p>按 Ctrl / ⌘ + K 查找会话、任务、节点、资料和设置，按 Esc 关闭窗口。</p>
              <p>
                在任务详情点击统计卡片可查阅任务数据，点击节点可浏览只读执行过程。使用右侧 Pi Engine
                对话向当前任务发送消息。
              </p>
              {mockMode && <p>当前为本地模拟，刷新保留数据，关闭标签页后清空。</p>}
            </div>
          )}
          {panel === '操作员信息' && (
            <Link to="/settings" className="list-row">
              <span>
                操作员<small>系统设置</small>
              </span>
              <ChevronRight />
            </Link>
          )}
          {panel === '通知' &&
            (notes.data ? (
              <>
                <div className="apart notification-summary">
                  <span aria-live="polite">
                    共 {notes.data.total} 条 · {notes.data.unreadCount} 条未读
                  </span>
                  <button
                    className={'btn ' + (unreadOnly ? 'soft' : '')}
                    aria-pressed={unreadOnly}
                    onClick={() => filterNotifications(!unreadOnly)}
                  >
                    只看未读
                  </button>
                </div>
                {notes.data.items
                  .filter((n) => !unreadOnly || !n.read)
                  .map((n) => (
                    <Link
                      key={n.notificationId}
                      className="list-row"
                      to={
                        { approval: '/reviews/', finding: '/issues/', expiry: '/access/' }[n.kind] +
                        n.target.id
                      }
                      onClick={() => {
                        if (!n.read) mark.mutate([n.notificationId])
                      }}
                    >
                      <span>
                        {n.title}
                        <small>
                          {n.target.id} · {n.kind === 'approval' ? '审批' : n.target.label}
                        </small>
                      </span>
                      <small className={'badge ' + (n.read ? 'gray' : 'blue')}>
                        {n.read ? '已读' : '未读'}
                      </small>
                    </Link>
                  ))}
                {!notes.data.items.length ? (
                  <p className="state">{unreadOnly ? '暂无未读通知' : '暂无通知'}</p>
                ) : unreadOnly && !notes.data.unreadCount ? (
                  <p className="state">暂无未读通知</p>
                ) : null}
                {!mockMode && pager.controls(notes.data.nextCursor)}
                <div className="apart">
                  <Link className="link accent" to="/settings/notifications">
                    通知偏好
                  </Link>
                  {!!notes.data.unreadCount && (
                    <button
                      className="btn"
                      disabled={mark.isPending}
                      onClick={() =>
                        mark.mutate(
                          !mockMode && (cursor || notes.data.nextCursor)
                            ? 'all'
                            : notes.data.items.filter((n) => !n.read).map((n) => n.notificationId),
                        )
                      }
                    >
                      全部标为已读
                    </button>
                  )}
                </div>
                {mark.error && <p role="alert">{mark.error.message}</p>}
              </>
            ) : (
              <QueryState query={notes} />
            ))}
          {panel === '重置演示数据' && (
            <div className="stack">
              <p>清空当前标签页的模拟改动和草稿，恢复初始任务与会话。</p>
              <button
                className="btn primary"
                onClick={async () => {
                  ;(await import('./mocks/handlers')).resetMocks()
                  sessionStorage.removeItem('screwllum.drafts')
                  for (const key of Object.keys(sessionStorage))
                    if (key.startsWith('screwllum.ui.')) sessionStorage.removeItem(key)
                  location.hash = '/dash'
                  location.reload()
                }}
              >
                确认重置
              </button>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}
