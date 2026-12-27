import { useState, useRef, useLayoutEffect } from 'react'
import { Link } from 'react-router-dom'
import { recentLimit } from '../api/liveExecution'
import { Timestamp } from '../components/Catalog'
import { NodeConversation } from '../components/NodeConversation'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowLeft,
  Bot,
  ChevronRight,
  ClipboardList,
  Database,
  Flag,
  Layers,
  MessageSquareText,
  Search,
} from 'lucide-react'
import { api, mockMode, unwrap, type S } from '../api/client'
import { clock, Modal, QueryState } from '../components/ui/common'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { Bookmark, EvidenceBody, FindingBody, fileTypes, verdicts } from '../components/ArchiveDetails'
import { Issues, Library } from './Archive'
const categories = [
  ['intents', '执行意图', ClipboardList],
  ['library', '采集证据', Database],
  ['facts', '事实记录', Layers],
  ['issues', '安全发现', Flag],
  ['activity', '任务活动', Activity],
] as const
export type DataKey = (typeof categories)[number][0]
const statuses = {
  done: '已完成',
  blocked: '待审批',
  ready: '准备就绪',
  running: '执行中',
  pending: '等待调度',
  exhausted: '已耗尽',
  failed: '失败',
  cancelled: '已取消',
}
type Row = {
  id: string
  title: string
  summary: string
  label: string
  nodeId?: string
  round?: number
  time: string
  links?: S['ResourceRef'][]
  intent?: S['Intent']
  evidence?: S['Evidence']
  finding?: S['Finding']
}
// In live mode these disabled queries only observe the bounded SSE records.
// There are no corresponding GET routes in the MVP.
export function useExecutionRecords(taskId: string) {
  const params = { path: { taskId }, query: { limit: 100 } }
  const intents = useQuery({
    enabled: mockMode,
    queryKey: ['intents', taskId],
    queryFn: ({ signal }) => unwrap(api.GET('/tasks/{taskId}/intents', { params, signal })),
  })
  const facts = useQuery({
    enabled: mockMode,
    queryKey: ['facts', taskId],
    queryFn: ({ signal }) => unwrap(api.GET('/tasks/{taskId}/facts', { params, signal })),
  })
  const activity = useQuery({
    enabled: mockMode,
    queryKey: ['activity', taskId],
    queryFn: ({ signal }) => unwrap(api.GET('/tasks/{taskId}/activity', { params, signal })),
  })
  return { intents, facts, activity }
}
type Records = ReturnType<typeof useExecutionRecords>
export function canInspect(records: Records, key: DataKey) {
  if (mockMode) return true
  if (key === 'library' || key === 'issues') return false
  return !!records[key].data?.items.length
}

function liveRows(key: keyof Records, records: Records, nodes: S['Node'][]): Row[] {
  switch (key) {
    case 'intents':
      return (records.intents.data?.items ?? [])
        .slice()
        .sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done'))
        .map((r) => ({ ...r, id: r.intentId, time: r.updatedAt, label: statuses[r.status], intent: r }))
    case 'facts':
      return (records.facts.data?.items ?? []).map((r) => ({
        ...r,
        id: r.factId,
        time: r.updatedAt,
        label: r.confidence === 'observed' ? '已观察' : '推断',
        links: [
          ...r.links,
          ...r.evidenceIds.map((id) => ({ type: 'evidence' as const, id, label: '查看支撑证据' })),
        ],
      }))
    case 'activity':
      return (records.activity.data?.items ?? []).map((r) => ({
        id: r.eventId,
        title: r.summary,
        label: r.actor,
        nodeId: mockMode ? nodes.find((n) => n.label === r.actor)?.nodeId : undefined,
        summary: r.actor + ' · ' + r.summary,
        time: r.occurredAt,
        links: r.links,
      }))
  }
}
async function archiveRows(key: DataKey, taskId: string): Promise<Row[]> {
  const scoped = { query: { taskId, limit: 100 } }
  switch (key) {
    case 'library':
      return (await unwrap(api.GET('/evidence', { params: scoped }))).items.map((r) => ({
        ...r,
        id: r.evidenceId,
        time: r.collectedAt,
        label: fileTypes[r.type],
        evidence: r,
      }))
    case 'issues':
      return (await unwrap(api.GET('/findings', { params: scoped }))).items.map((r) => ({
        ...r,
        id: r.findingId,
        time: r.createdAt,
        label: verdicts[r.status],
        finding: r,
      }))
  }
  return []
}
const refTabs: Partial<Record<S['ResourceRef']['type'], DataKey>> = {
  fact: 'facts',
  intent: 'intents',
  evidence: 'library',
  finding: 'issues',
}
type View = { query: string; filter: string; id?: string }
const blank = { query: '', filter: '' }
export function TaskData({
  data,
  records,
  models,
  followInitially,
  initial = 'intents',
  fact,
  node,
  close,
}: {
  data: S['Execution']
  records: Records
  models: S['ModelSnapshot'][]
  followInitially: boolean
  initial?: DataKey
  fact?: string
  node?: string
  close: () => void
}) {
  const [tab, select] = useState(initial)
  const [round, setRound] = useState('')
  const [search, setSearch] = useState('')
  const [process, inspect] = useState(!!node)
  const [selectedNode, choose] = useState(node)
  const offsets = useRef(new Map<string, number | null>())
  function openNode(id: string) {
    if (list.current) positions.current[tab] = list.current.scrollTop
    choose(id)
    inspect(true)
  }
  const [views, save] = useState<Partial<Record<DataKey, View>>>({ facts: { ...blank, id: fact } })
  const [detail, show] = useState(!!fact)
  const [catalog, expand] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const positions = useRef<Partial<Record<DataKey, number>>>({})
  const view: View = views[tab] ?? blank
  const taskId = data.task.taskId
  const archive = tab === 'issues' || tab === 'library'
  const archived = useQuery({
    queryKey: ['taskRecords', taskId, tab],
    queryFn: () => archiveRows(tab, taskId),
    enabled: mockMode && archive && !process,
  })
  const query = archive ? archived : records[tab]
  const rows = archive ? (archived.data ?? []) : liveRows(tab, records, data.nodes)
  const title = categories.find((c) => c[0] === tab)![1]
  const counts = {
    intents: mockMode ? data.intents : (records.intents.data?.items.length ?? 0),
    facts: mockMode ? data.facts : (records.facts.data?.items.length ?? 0),
    activity: mockMode ? data.activity : (records.activity.data?.items.length ?? 0),
    library: data.evidence,
    issues: data.findings,
  }
  const name = (r: Row) => data.nodes.find((n) => n.nodeId === r.nodeId)?.label
  const items = rows.filter(
    (r) =>
      (!view.filter || view.filter === r.label) &&
      [r.id, r.title, r.summary, r.label, name(r)].some((v) =>
        v?.toLowerCase().includes(view.query.trim().toLowerCase()),
      ),
  )
  const active = items.find((r) => r.id === view.id) ?? items[0]
  const agent = data.nodes.find((n) => n.nodeId === active?.nodeId)
  const step =
    active?.intent?.status === 'done'
      ? 3
      : ['pending', 'ready'].includes(active?.intent?.status ?? '')
        ? 1
        : 2
  function change(p: Partial<View>) {
    save({ ...views, [tab]: { ...view, ...p } })
    if (!p.id && list.current) list.current.scrollTop = 0
  }
  function switchTab(next: DataKey, id?: string) {
    if (!process && list.current) positions.current[tab] = list.current.scrollTop
    if (id) {
      save({ ...views, [next]: { ...blank, id } })
      positions.current[next] = 0
    }
    show(!!id)
    select(next)
  }
  useLayoutEffect(() => {
    if (!query.data || !list.current || process) return
    const el = list.current
    el.scrollTop = positions.current[tab] ?? 0
    if (!el.scrollTop && view.id) {
      const button = el.querySelector<HTMLElement>('[aria-pressed=true]')
      if (button && button.offsetTop + button.offsetHeight > el.clientHeight)
        el.scrollTop = button.offsetTop
    }
  }, [tab, !!query.data, process])
  const targetNode = mockMode ? (selectedNode ?? agent?.nodeId ?? 'planner') : agent?.nodeId
  const toggle = (process || targetNode) && (
    <button
      className="btn soft"
      onClick={() => (process ? inspect(false) : targetNode && openNode(targetNode))}
    >
      {process ? (
        <>
          <ArrowLeft />
          任务数据
        </>
      ) : (
        <>
          <MessageSquareText />
          执行过程
        </>
      )}
    </button>
  )
  return (
    <Modal
      title={process ? '节点执行过程' : '任务数据'}
      subtitle={data.task.name}
      tools={
        mockMode || !process ? (
          toggle
        ) : (
          <>
            <div className="row node-filters">
              <select aria-label="筛选轮次" value={round} onChange={(e) => setRound(e.target.value)}>
                <option value="">全部轮次</option>
                {[...new Set(data.nodes.map((n) => n.round))].map((r) => (
                  <option key={r} value={r}>
                    第 {r} 轮
                  </option>
                ))}
              </select>
              <input
                type="search"
                className="field"
                placeholder="搜索执行摘要"
                aria-label="搜索执行摘要"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {!node && toggle}
          </>
        )
      }
      close={close}
      wide
    >
      {process && (
        <NodeConversation
          nodes={data.nodes}
          models={models}
          round={round ? Number(round) : undefined}
          search={search.trim() || undefined}
          followInitially={followInitially}
          selected={selectedNode ?? 'planner'}
          choose={choose}
          positions={offsets}
          openRecord={(r) => {
            if (r.type === 'node') return choose(r.id)
            const next = refTabs[r.type]
            if (!next) return
            switchTab(next, r.id)
            inspect(false)
          }}
        />
      )}
      <div hidden={process} className="inspector">
        <SwitchGroup label="任务数据分类">
          {categories
            .filter(([key]) => mockMode || key in records)
            .map(([key, label, Icon]) => (
              <button
                className="row"
                key={key}
                disabled={!canInspect(records, key)}
                aria-pressed={key === tab}
                onClick={() => switchTab(key)}
              >
                <Icon />
                {label}
                <span className="badge gray">{counts[key]}</span>
              </button>
            ))}
        </SwitchGroup>
        {!mockMode && (
          <small className="recent-note">
            仅显示本页接收的实时记录，每类最多 {recentLimit} 条。刷新后从新事件开始。
          </small>
        )}
        <div className={'record-split ' + (detail ? 'show-detail' : '')}>
          <aside className="record-index">
            <div className="row">
              <label className="finder">
                <Search />
                <input
                  type="search"
                  placeholder={'搜索' + title}
                  value={view.query}
                  onChange={(e) => change({ query: e.target.value, id: undefined })}
                />
              </label>
              <select
                aria-label={title + '筛选'}
                value={view.filter}
                onChange={(e) => change({ filter: e.target.value, id: undefined })}
              >
                <option value="">
                  全部{tab === 'activity' ? '来源' : tab === 'library' ? '类型' : '状态'}
                </option>
                {[...new Set(rows.map((r) => r.label))].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </div>
            <div ref={list} className="record-list">
              {items.map((r) => (
                <div className={'record row ' + (r === active ? 'selected' : '')} key={r.id}>
                  <button
                    aria-pressed={r === active}
                    onClick={() => {
                      change({ id: r.id })
                      show(true)
                    }}
                  >
                    <span className="apart">
                      <strong>{mockMode || tab === 'activity' ? r.title : r.summary || r.title}</strong>
                      <span
                        className={
                          'badge ' +
                          (['待审批', '待验证'].includes(r.label)
                            ? 'orange'
                            : r.label === '执行中'
                              ? 'blue'
                              : r.label === '已完成'
                                ? 'green'
                                : 'gray')
                        }
                      >
                        {r.label}
                      </span>
                    </span>
                    <small>
                      {r.id}　·　{name(r) ?? clock(r.time)}
                    </small>
                  </button>
                  {r.evidence && <Bookmark entry={r.evidence} />}
                </div>
              ))}
              {mockMode && !query.data && !process ? (
                <QueryState query={query} />
              ) : !items.length ? (
                <p className="state">暂无匹配记录</p>
              ) : null}
            </div>
            <div className="catalog-foot apart">
              共 {items.length} 条
              {(tab === 'library' || tab === 'issues') && (
                <button className="link accent" onClick={() => expand(true)}>
                  更多筛选与导出
                  <ChevronRight />
                </button>
              )}
            </div>
          </aside>
          <section key={tab + active?.id} className="record-detail pane-enter">
            <button className="link record-back" onClick={() => show(false)}>
              <ArrowLeft />
              返回列表
            </button>
            {active ? (
              <div className="stack">
                <small>
                  {active.id}　·　{active.round ? '第 ' + active.round + ' 轮　·　' : ''}
                  {mockMode ? (
                    active.time.slice(0, 19).replace('T', ' ')
                  ) : (
                    <Timestamp value={active.time} />
                  )}
                </small>
                {active.evidence ? (
                  <EvidenceBody entry={active.evidence} embedded />
                ) : active.finding ? (
                  <FindingBody entry={active.finding} />
                ) : (
                  <>
                    <div className="apart">
                      <h2>{active.title}</h2>
                      <span className="badge blue">{active.label}</span>
                    </div>
                    <p>{active.summary}</p>
                    {active.intent && (
                      <>
                        <div className="record-steps">
                          {['规划分配', '执行核对', '返回结果'].map((s, i) => (
                            <div key={s}>
                              <span
                                className={
                                  'tile ' + (i < step - 1 ? 'green' : i === step - 1 ? 'blue' : 'gray')
                                }
                              >
                                {i < step - 1 ? '✓' : i + 1}
                              </span>
                              {s}
                            </div>
                          ))}
                        </div>
                        {active.intent.reason && <p className="notice">{active.intent.reason}</p>}
                      </>
                    )}
                  </>
                )}
                {agent && (
                  <div>
                    <h3>执行分工</h3>
                    <button className="list-row" onClick={() => openNode(agent.nodeId)}>
                      <span className="row">
                        <span className="tile blue">
                          <Bot />
                        </span>
                        <span>
                          <strong>
                            {agent.label} · {agent.assignment}
                          </strong>
                          <small>查看执行过程</small>
                        </span>
                      </span>
                      <ChevronRight />
                    </button>
                  </div>
                )}
                {!!active.links?.length && (
                  <div>
                    <h3>关联记录</h3>
                    {active.links.map((r) => {
                      if (!mockMode && r.type !== 'approval')
                        return (
                          <p key={r.id}>
                            {r.type === 'evidence' ? '证据编号' : r.label} · {r.id}
                          </p>
                        )
                      if (r.type === 'report' || r.type === 'approval') {
                        const to = r.type === 'report' ? '/reports/' + taskId : '/reviews/' + r.id
                        return (
                          <Link key={r.id} className="list-row" to={to}>
                            <span>
                              {r.label}
                              <small>{r.id}</small>
                            </span>
                            <ChevronRight />
                          </Link>
                        )
                      }
                      const key = refTabs[r.type]
                      return key ? (
                        <button key={r.id} className="list-row" onClick={() => switchTab(key, r.id)}>
                          <span>
                            {r.label}
                            <small>{r.id}</small>
                          </span>
                          <ChevronRight />
                        </button>
                      ) : (
                        <p key={r.id}>{r.label}</p>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : (
              <p className="state">{query.data || !mockMode ? '没有可显示的记录' : '正在加载…'}</p>
            )}
          </section>
        </div>
      </div>
      {catalog && (
        <Modal wide title={title} close={() => expand(false)}>
          {tab === 'library' ? <Library taskId={taskId} /> : <Issues taskId={taskId} />}
        </Modal>
      )}
    </Modal>
  )
}
