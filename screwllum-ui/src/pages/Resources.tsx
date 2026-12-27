import { useState, useRef, useLayoutEffect } from 'react'
import { Link } from 'react-router-dom'
import { useCursor } from '../components/ui/Pager'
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
import { web, mockMode, unwrap, type Live, type S } from '../api/client'
import { clock, Modal, QueryState } from '../components/ui/common'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import {
  Bookmark,
  EvidenceBody,
  FindingBody,
  FindingRecord,
  fileTypes,
  verdicts,
} from '../components/ArchiveDetails'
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
  fact?: S['Fact']
  evidence?: S['Evidence']
  finding?: S['Finding']
}
const confidence = { observed: '已观察', inferred: '推断' }
const sources = {
  target_response: '目标响应',
  tool_output: '工具输出',
  third_party_intel: '第三方资料',
  operator_input: '操作员输入',
  inference: '推断',
}
const kinds = {
  task: '任务',
  node: '节点',
  approval: '审批',
  intent: '意图',
  evidence: '证据',
  finding: '发现',
  report: '报告',
  note: '备注',
}
const filters = {
  intents: statuses,
  facts: confidence,
  activity: kinds,
  library: fileTypes,
  issues: verdicts,
}
type View = {
  query: string
  filter: string
  id?: string
  from?: string
  to?: string
  nodeId?: string
  round?: string
  source?: string
}
const blank: View = { query: '', filter: '' }
function selected<T extends object>(options: T, value?: string) {
  return value && Object.hasOwn(options, value) ? (value as keyof T) : undefined
}

// Only activity is needed on the overview. Request other history when opened.
export function useExecutionRecords(
  taskId: string,
  tab: DataKey = 'activity',
  view = blank,
  cursor?: string,
  enabled = true,
) {
  const path = { taskId }
  const page = { limit: mockMode ? 100 : 20, query: view.query.trim() || undefined, cursor }
  const byNode = { ...page, nodeId: view.nodeId || undefined, round: Number(view.round) || undefined }
  const intentQuery = { ...byNode, status: selected(statuses, view.filter) }
  const factQuery = {
    ...byNode,
    confidence: selected(confidence, view.filter),
    source: selected(sources, view.source),
  }
  const activityQuery = {
    ...page,
    kind: selected(kinds, view.filter),
    from: view.from || undefined,
    to: view.to || undefined,
  }
  function options(kind: DataKey, query: object) {
    return {
      enabled: mockMode || (enabled && tab === kind),
      ...(!mockMode && { staleTime: 0 }),
      queryKey: mockMode ? [kind, taskId] : ['taskRecords', taskId, kind, query],
    }
  }
  const intents = useQuery({
    ...options('intents', intentQuery),
    queryFn: ({ signal }) =>
      unwrap(web.GET('/tasks/{taskId}/intents', { params: { path, query: intentQuery }, signal })),
  })
  const facts = useQuery({
    ...options('facts', factQuery),
    queryFn: ({ signal }) =>
      unwrap(web.GET('/tasks/{taskId}/facts', { params: { path, query: factQuery }, signal })),
  })
  const activity = useQuery({
    ...options('activity', activityQuery),
    queryFn: ({ signal }) =>
      unwrap(web.GET('/tasks/{taskId}/activity', { params: { path, query: activityQuery }, signal })),
  })
  return { intents, facts, activity }
}
type Records = ReturnType<typeof useExecutionRecords>

function intentRow(r: Live['Intent']): Row {
  return { ...r, id: r.intentId, time: r.updatedAt, label: statuses[r.status], intent: r }
}
function factRow(r: Live['Fact']): Row {
  return {
    ...r,
    id: r.factId,
    time: r.updatedAt,
    label: confidence[r.confidence],
    fact: r,
    links: [
      ...r.links,
      ...r.evidenceIds
        .filter((id) => !r.links.some((l) => l.type === 'evidence' && l.id === id))
        .map((id) => ({ type: 'evidence' as const, id, label: '查看支撑证据' })),
    ],
  }
}
function liveRows(key: keyof Records, records: Records, nodes: S['Node'][]): Row[] {
  switch (key) {
    case 'intents':
      const intents = records.intents.data?.items ?? []
      const sorted = mockMode
        ? intents.slice().sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done'))
        : intents
      return sorted.map(intentRow)
    case 'facts':
      return (records.facts.data?.items ?? []).map(factRow)
    case 'activity':
      return (records.activity.data?.items ?? []).map((r) => ({
        id: r.eventId,
        title: r.summary,
        label: mockMode ? r.actor : kinds[r.kind],
        nodeId: mockMode ? nodes.find((n) => n.label === r.actor)?.nodeId : undefined,
        summary: r.actor + ' · ' + r.summary,
        time: r.occurredAt,
        links: r.links,
      }))
  }
}
async function archiveRows(
  key: DataKey,
  taskId: string,
  view: View,
  cursor: string | undefined,
  signal: AbortSignal,
) {
  const query = { taskId, limit: mockMode ? 100 : 20, query: view.query.trim() || undefined, cursor }
  if (key === 'library') {
    const page = await unwrap(
      web.GET('/evidence', {
        params: { query: { ...query, type: selected(fileTypes, view.filter) } },
        signal,
      }),
    )
    return {
      ...page,
      items: page.items.map((r): Row => ({
        ...r,
        id: r.evidenceId,
        time: r.collectedAt,
        label: fileTypes[r.type],
        evidence: r,
      })),
    }
  }
  const page = await unwrap(
    web.GET('/findings', {
      params: { query: { ...query, status: selected(verdicts, view.filter) } },
      signal,
    }),
  )
  return {
    ...page,
    items: page.items.map((r): Row => ({
      ...r,
      id: r.findingId,
      time: r.createdAt,
      label: verdicts[r.status],
      finding: r,
    })),
  }
}
const refTabs: Partial<Record<S['ResourceRef']['type'], DataKey>> = {
  fact: 'facts',
  intent: 'intents',
  evidence: 'library',
  finding: 'issues',
}
export function TaskData({
  data,
  records: overview,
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
  const [views, save] = useState<Partial<Record<DataKey, View>>>({
    facts: { ...blank, query: mockMode ? '' : (fact?.slice(0, 120) ?? ''), id: fact },
  })
  const [detail, show] = useState(!!fact)
  const [catalog, expand] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const positions = useRef<Partial<Record<DataKey, number>>>({})
  const view: View = views[tab] ?? blank
  const taskId = data.task.taskId
  const archive = tab === 'issues' || tab === 'library'
  const { id: chosen, ...criteria } = view
  const invalid = !mockMode && tab === 'activity' && !!view.from && !!view.to && view.from > view.to
  const pager = useCursor(JSON.stringify([taskId, tab, criteria]), () => {
    change({ id: undefined })
    positions.current[tab] = 0
    show(false)
  })
  const criteriaForServer = mockMode ? blank : criteria
  const records = useExecutionRecords(taskId, tab, criteriaForServer, pager.cursor, !invalid && !process)
  const archived = useQuery({
    queryKey: mockMode
      ? ['taskRecords', taskId, tab]
      : ['taskRecords', taskId, tab, criteria, pager.cursor],
    ...(!mockMode && { staleTime: 0 }),
    queryFn: ({ signal }) => archiveRows(tab, taskId, criteriaForServer, pager.cursor, signal),
    enabled: archive && !process,
  })
  const query = archive ? archived : records[tab]
  const rows = archive ? (archived.data?.items ?? []) : liveRows(tab, records, data.nodes)
  const title = categories.find((c) => c[0] === tab)![1]
  const counts = {
    intents: data.intents,
    facts: data.facts,
    activity: mockMode ? data.activity : (overview.activity.data?.total ?? data.activity),
    library: data.evidence,
    issues: data.findings,
  }
  const name = (r: Row) => data.nodes.find((n) => n.nodeId === r.nodeId)?.label
  const items = !mockMode
    ? rows
    : rows.filter(
        (r) =>
          (!view.filter || view.filter === r.label) &&
          [r.id, r.title, r.summary, r.label, name(r)].some((v) =>
            v?.toLowerCase().includes(view.query.trim().toLowerCase()),
          ),
      )
  const selectedRow =
    items.find((r) => r.id === chosen) ??
    (chosen && view.query === chosen && !mockMode ? undefined : items[0])
  const recordId =
    selectedRow?.id ?? (chosen && view.query === chosen.slice(0, 120) ? chosen : undefined)
  const record = useQuery({
    queryKey: ['taskRecords', taskId, tab, 'detail', recordId],
    staleTime: 0,
    enabled: !mockMode && !process && !!recordId && (tab === 'intents' || tab === 'facts'),
    queryFn: async ({ signal }) =>
      tab === 'intents'
        ? intentRow(
            await unwrap(
              web.GET('/tasks/{taskId}/intents/{intentId}', {
                params: { path: { taskId, intentId: recordId! } },
                signal,
              }),
            ),
          )
        : factRow(
            await unwrap(
              web.GET('/tasks/{taskId}/facts/{factId}', {
                params: { path: { taskId, factId: recordId! } },
                signal,
              }),
            ),
          ),
  })
  const active = record.data ?? selectedRow
  const agent = data.nodes.find((n) => n.nodeId === active?.nodeId)
  const step =
    active?.intent?.status === 'done'
      ? 3
      : ['pending', 'ready'].includes(active?.intent?.status ?? '')
        ? 1
        : 2
  function change(p: Partial<View>) {
    save({ ...views, [tab]: { ...view, ...p } })
    if (!p.id && list.current) {
      positions.current[tab] = 0
      list.current.scrollTop = 0
    }
  }
  function switchTab(next: DataKey, id?: string) {
    if (!process && list.current) positions.current[tab] = list.current.scrollTop
    if (id) {
      save({ ...views, [next]: { ...blank, query: mockMode ? '' : id.slice(0, 120), id } })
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
          {categories.map(([key, label, Icon]) => (
            <button className="row" key={key} aria-pressed={key === tab} onClick={() => switchTab(key)}>
              <Icon />
              {label}
              <span className="badge gray">{counts[key]}</span>
            </button>
          ))}
        </SwitchGroup>
        <div className={'record-split ' + (detail ? 'show-detail' : '')}>
          <aside className="record-index">
            <div className="row">
              <label className="finder">
                <Search />
                <input
                  type="search"
                  placeholder={'搜索' + title}
                  maxLength={120}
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
                  全部
                  {tab === 'activity'
                    ? mockMode
                      ? '来源'
                      : '分类'
                    : tab === 'library'
                      ? '类型'
                      : tab === 'facts'
                        ? '置信度'
                        : '状态'}
                </option>
                {mockMode
                  ? [...new Set(rows.map((r) => r.label))].map((v) => <option key={v}>{v}</option>)
                  : Object.entries(filters[tab]).map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
              </select>
            </div>
            {!mockMode && !archive && (
              <div className="history-filters">
                {tab === 'activity' ? (
                  <>
                    <input
                      type="date"
                      aria-label="活动起始日"
                      value={view.from ?? ''}
                      onChange={(e) => change({ from: e.target.value, id: undefined })}
                    />
                    <input
                      type="date"
                      aria-label="活动截止日"
                      min={view.from}
                      value={view.to ?? ''}
                      onChange={(e) => change({ to: e.target.value, id: undefined })}
                    />
                  </>
                ) : (
                  <>
                    <select
                      aria-label="记录节点"
                      value={view.nodeId ?? ''}
                      onChange={(e) => change({ nodeId: e.target.value, id: undefined })}
                    >
                      <option value="">全部节点</option>
                      {[...new Map(data.nodes.map((n) => [n.nodeId, n.label]))].map(([id, label]) => (
                        <option value={id} key={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label="记录轮次"
                      placeholder="全部轮次"
                      type="number"
                      min="1"
                      step="1"
                      value={view.round ?? ''}
                      onChange={(e) =>
                        change({ round: e.target.validity.valid ? e.target.value : '', id: undefined })
                      }
                    />
                    {tab === 'facts' && (
                      <select
                        aria-label="事实来源"
                        value={view.source ?? ''}
                        onChange={(e) => change({ source: e.target.value, id: undefined })}
                      >
                        <option value="">全部来源</option>
                        {Object.entries(sources).map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                    )}
                  </>
                )}
              </div>
            )}
            <div ref={list} className="record-list">
              {items.map((r) => (
                <div className={'record row ' + (r.id === active?.id ? 'selected' : '')} key={r.id}>
                  <button
                    aria-pressed={r.id === active?.id}
                    onClick={() => {
                      change({ id: r.id })
                      show(true)
                    }}
                  >
                    <span className="apart">
                      <strong>
                        {mockMode || tab === 'activity' || archive ? r.title : r.summary || r.title}
                      </strong>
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
              {invalid ? (
                <p className="state" role="alert">
                  截止日不得早于起始日
                </p>
              ) : !query.data && !process ? (
                <QueryState query={query} />
              ) : !items.length ? (
                <p className="state">暂无匹配记录</p>
              ) : null}
            </div>
            {!mockMode && query.data && pager.controls(query.data.nextCursor)}
            <div className="catalog-foot apart">
              共 {mockMode ? items.length : (query.data?.total ?? '—')} 条
              {!mockMode && (
                <button
                  className="link"
                  disabled={query.isFetching || invalid}
                  onClick={() => query.refetch()}
                >
                  刷新
                </button>
              )}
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
            {record.error && <QueryState query={record} />}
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
                  mockMode ? (
                    <FindingBody entry={active.finding} />
                  ) : (
                    <FindingRecord id={active.finding.findingId} />
                  )
                ) : (
                  <>
                    <div className="apart">
                      <h2>{active.title}</h2>
                      <span className="badge blue">{active.label}</span>
                    </div>
                    <p>{active.summary}</p>
                    {!mockMode && active.fact && (
                      <small>
                        来源 · {sources[active.fact.source]}　版本 v{active.fact.version}
                      </small>
                    )}
                    {!mockMode && !!active.intent?.dependsOn.length && (
                      <div className="row wrap">
                        <small>依赖意图</small>
                        {active.intent.dependsOn.map((id) => (
                          <button
                            className="link accent"
                            key={id}
                            onClick={() => switchTab('intents', id)}
                          >
                            {id}
                          </button>
                        ))}
                      </div>
                    )}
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
                      if (r.type === 'node')
                        return (
                          <button key={r.id} className="list-row" onClick={() => openNode(r.id)}>
                            {r.label}
                            <ChevronRight />
                          </button>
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
              <p className="state">
                {query.data || query.error || invalid ? '没有可显示的记录' : '正在加载…'}
              </p>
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
