import { BusinessUpdates } from '../components/BusinessUpdates'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  CodeXml,
  Database,
  FileText,
  Flag,
  Globe,
  Inbox,
  MessageSquareText,
  Plus,
  Sparkles,
} from 'lucide-react'
import { useTodos } from '../api/workspace'
import { api, unwrap, mockMode, useOverview, type S, type Task } from '../api/client'
import { clock, QueryState, Status, statusText } from '../components/ui/common'

function Trend() {
  const [days, setDays] = useState<7 | 14>(7)
  const query = useQuery({
    queryKey: ['trend', days],
    enabled: mockMode,
    placeholderData: keepPreviousData,
    queryFn: () => unwrap(api.GET('/dashboard/trend', { params: { query: { days } } })),
  })
  const data = query.data
  if (mockMode && !data)
    return (
      <div className="card">
        <QueryState query={query} />
      </div>
    )
  const pointsByDay = data?.points ?? []
  const max = Math.max(
    4,
    Math.ceil(Math.max(...pointsByDay.map((p) => Math.max(p.facts, p.evidence))) / 4 / 5) * 20,
  )
  const gap = 612 / Math.max(1, pointsByDay.length - 1)
  return (
    <section className="card panel trend">
      <div className="apart panel-head">
        <h2>采集趋势</h2>
        <SwitchGroup className="tabs">
          {([7, 14] as const).map((n) => (
            <button key={n} disabled={!mockMode} aria-pressed={days === n} onClick={() => setDays(n)}>
              近 {n} 天
            </button>
          ))}
        </SwitchGroup>
      </div>
      <div className="row legends">
        <i className="dot accent" />
        证据采集 <b>{data?.evidence ?? '—'}</b>
        <i className="dot online" />
        事实记录 <b>{data?.facts ?? '—'}</b>
      </div>
      {!data ? (
        <div className="trend-chart state">当前工作空间暂未提供采集趋势</div>
      ) : (
        <svg
          key={data.points.length}
          className="trend-chart pane-enter"
          viewBox="0 0 660 210"
          preserveAspectRatio="none"
          role="img"
          aria-label={'近 ' + days + ' 天证据与事实每日采集量'}
        >
          {[0, 1, 2, 3, 4].map((n) => (
            <g key={n}>
              <path stroke="#dfe7fa" strokeDasharray="4 4" d={'M34 ' + (176 - n * 41) + 'h612'} />
              <text x="2" y={180 - n * 41}>
                {(n * max) / 4}
              </text>
            </g>
          ))}
          {(['evidence', 'facts'] as const).map((k, j) => {
            const color = j ? '#18bda5' : '#4779ff'
            const points = data.points.map((p, i) => ({ x: 34 + gap * i, y: 176 - (p[k] * 164) / max }))
            const line = points
              .map(({ x, y }, i) =>
                i
                  ? 'C' + [x - gap * 0.49, points[i - 1].y, x - gap * 0.51, y, x, y].join(' ')
                  : 'M' + x + ' ' + y,
              )
              .join(' ')
            return (
              <g key={k} stroke={color}>
                <defs>
                  <linearGradient id={k} x2="0" y2="1">
                    <stop stopColor={color} stopOpacity=".18" />
                    <stop offset="1" stopColor={color} stopOpacity=".01" />
                  </linearGradient>
                </defs>
                <path d={line + 'V176H34Z'} fill={'url(#' + k + ')'} stroke="none" />
                <path d={line} fill="none" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
                {points.map(({ x, y }, i) => (
                  <circle key={i} cx={x} cy={y} r={4} fill="white" strokeWidth={2} />
                ))}
              </g>
            )
          })}
          {data.points.map((p, i) => (
            <g key={p.date}>
              <text
                x={34 + gap * i}
                textAnchor={i === data.points.length - 1 ? 'end' : 'middle'}
                y="205"
              >
                {days === 14 && i % 2 === 0 ? '' : p.date.slice(5).replace('-', '/')}
              </text>
              <rect
                x={34 + gap * i - (i === 0 ? 0 : gap / 2)}
                width={i === 0 || i === data.points.length - 1 ? gap / 2 : gap}
                height="190"
                fill="transparent"
              >
                <title>
                  {p.date}　证据 {p.evidence}　事实 {p.facts}
                </title>
              </rect>
            </g>
          ))}
        </svg>
      )}
    </section>
  )
}
function EvidenceCount({ id }: { id: string }) {
  const result = useQuery({
    queryKey: ['execution', id],
    queryFn: () => unwrap(api.GET('/tasks/{taskId}/execution', { params: { path: { taskId: id } } })),
  })
  if (!mockMode) return <span className="muted progress">{result.data?.evidence ?? '—'} 条证据</span>
  return (
    <Link className="muted progress" to={'/library?taskId=' + id}>
      {result.data?.evidence ?? '—'} 条证据
    </Link>
  )
}
function TaskRows({ tasks }: { tasks: Task[] }) {
  const summary = useOverview()
  return tasks.map((task, i) => {
    const Icon = [Globe, CodeXml, FileText][i % 3]
    return (
      <div className="list-row job" key={task.taskId}>
        <Link className="row grow" to={'/tasks/' + task.taskId}>
          <span className={'tile ' + ['blue', 'purple', 'green'][i % 3]}>
            <Icon />
          </span>
          <span className="job-title">
            <strong>{task.name}</strong>
            <small>
              {task.taskId} ·{' '}
              {summary.data?.recentSessions.find((s) => s.sessionId === task.sessionId)?.title ??
                task.engagementName}
            </small>
          </span>
        </Link>
        <Status task={task} />
        <EvidenceCount id={task.taskId} />
        <Link
          className="icon blue"
          aria-label={'与 Pi 对话 · ' + task.name}
          to={'/tasks/' + task.taskId + '?chat=1'}
        >
          <MessageSquareText />
        </Link>
      </div>
    )
  })
}
export const risks = { critical: '严重', high: '高危', medium: '中危', low: '低危', info: '提示' }
function Distribution({ values }: { values: S['SeverityCounts'] }) {
  const colors = {
    critical: '#ce345b',
    high: '#ff756b',
    medium: '#ffb448',
    low: '#628aff',
    info: '#afbed5',
  }
  const keys = (Object.keys(risks) as (keyof typeof risks)[]).filter((k) => values[k] > 0)
  const total = keys.reduce((n, k) => n + values[k], 0)
  let pct = 0
  const stops = keys.map((k) => {
    const start = pct
    pct += (100 * values[k]) / total
    return colors[k] + ' ' + start + '% ' + (pct - 0.4) + '%,white ' + (pct - 0.4) + '% ' + pct + '%'
  })
  return (
    <section className="card panel">
      <div className="apart panel-head">
        <h2>发现分布</h2>
        {mockMode && (
          <Link className="link" to="/issues">
            查看全部 <ChevronRight />
          </Link>
        )}
      </div>
      <div className="distribution">
        <div
          className="donut"
          style={{ background: total ? 'conic-gradient(' + stops.join(',') + ')' : '#e1e7f2' }}
        >
          <div>
            <b>{total}</b>
            <small>项发现</small>
          </div>
        </div>
        <div>
          {keys.map((k) => (
            <Link
              className="row"
              key={k}
              aria-disabled={!mockMode}
              tabIndex={mockMode ? 0 : -1}
              to={mockMode ? '/issues?severity=' + k : '/dash'}
              onClick={(e) => {
                if (!mockMode) e.preventDefault()
              }}
            >
              <i className="dot" style={{ color: colors[k] }} />
              {risks[k]}
              <b className="ml-auto">{values[k]}</b>
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}
export function Dashboard() {
  const query = useOverview()
  const todos = useTodos()
  const d = query.data
  if (!d) return <QueryState query={query} />
  const first = d.recentTasks[0]
  const metrics = [
    ['评估任务', d.tasks.all, ClipboardList, 'blue', 'tasks'],
    ['采集证据', d.evidence, Database, 'green', 'library'],
    ['安全发现', Object.values(d.findings).reduce((n, v) => n + v, 0), Flag, 'orange', 'issues'],
    ['知识文档', d.documents, BookOpen, 'purple', 'wiki'],
  ] as const
  const hour = Number(clock(d.asOf).slice(0, 2))
  return (
    <div className="stack dashboard">
      <section className="card hero">
        <img src="/hero.svg" alt="" />
        <div>
          <div className="row">
            <CalendarDays />
            {new Date(d.asOf).toLocaleDateString('zh-CN', {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
              weekday: 'long',
              timeZone: 'Asia/Shanghai',
            })}
          </div>
          <h1>{hour < 12 ? '上午' : hour < 18 ? '下午' : '晚上'}好，操作员</h1>
          <p>
            {first &&
              first.name + (first.status === 'active' ? '正在运行' : statusText[first.status]) + '，'}
            有 <b className="accent">{d.todos}</b> 项待办需要你处理。
          </p>
          <div className="row">
            <Link className="btn primary" to="/sessions">
              <Sparkles />
              进入 AI 会话
            </Link>
            <Link className="btn accent" to="/tasks/new">
              <Plus />
              新建任务
            </Link>
          </div>
        </div>
      </section>
      <section className="card metrics">
        {metrics.map(([name, value, Icon, color, path]) => (
          <Link
            key={path}
            aria-disabled={!mockMode && path !== 'tasks'}
            tabIndex={mockMode || path === 'tasks' ? 0 : -1}
            to={mockMode || path === 'tasks' ? '/' + path : '/dash'}
            onClick={(e) => {
              if (!mockMode && path !== 'tasks') e.preventDefault()
            }}
          >
            <span className={'tile ' + color}>
              <Icon />
            </span>
            <span>
              {name}
              <b>{value}</b>
            </span>
            {(mockMode || path === 'tasks') && <ChevronRight className="ml-auto" />}
          </Link>
        ))}
      </section>
      {mockMode && <BusinessUpdates />}
      <div className="dash-grid">
        <Trend />
        <section className="card panel todos">
          <div className="row panel-head">
            <h2>我的待办</h2>
            <span className="badge orange">{d.todos}</span>
            {!mockMode && (
              <Link className="link ml-auto" to="/reviews?status=pending">
                全部待审批 <ChevronRight />
              </Link>
            )}
          </div>
          {todos.data ? (
            todos.data.items.map(({ kind, target, title }, i) => {
              const Icon = kind === 'approval' ? Inbox : kind === 'expiry' ? CalendarDays : Flag
              return (
                <Link
                  key={target.id}
                  className="list-row"
                  to={
                    { approval: '/reviews/', expiry: '/access/', finding: '/issues/' }[kind] + target.id
                  }
                >
                  <span
                    className={
                      'tile ' +
                      (kind === 'approval'
                        ? 'orange'
                        : kind === 'expiry'
                          ? 'blue'
                          : i % 2
                            ? 'red'
                            : 'purple')
                    }
                  >
                    <Icon />
                  </span>
                  <span className="grow">
                    <strong>{title}</strong>
                    <small>{target.label}</small>
                  </span>
                  <ChevronRight />
                </Link>
              )
            })
          ) : (
            <QueryState query={todos} />
          )}
          {d.todos === 0 && <p className="state">待办已全部处理</p>}
        </section>
        <section className="card panel">
          <div className="apart panel-head">
            <h2>最近任务</h2>
            <Link className="link" to="/tasks">
              全部任务 <ChevronRight />
            </Link>
          </div>
          <TaskRows tasks={d.recentTasks} />
          {!d.recentTasks.length && <p className="state">暂无任务</p>}
        </section>
        <Distribution values={d.findings} />
      </div>
    </div>
  )
}
