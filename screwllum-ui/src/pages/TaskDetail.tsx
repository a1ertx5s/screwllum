import { useState, useRef } from 'react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Database,
  Ellipsis,
  FileText,
  Flag,
  Globe,
  Layers,
  Maximize,
  MessageSquareText,
  Paperclip,
  Pause,
  Play,
  Sparkles,
} from 'lucide-react'
import { resultWrite } from '../api/results'
import { api, cache, web, mockMode, unwrap, useSession, type Live, type S } from '../api/client'
import { clock, Modal, QueryState, Status, useNarrow } from '../components/ui/common'
import { Attachments } from '../components/Attachments'
import { useTaskCommands } from '../api/taskCommands'
import { Budget } from '../components/TaskActions'
import { SessionPolicy } from './Sessions'
import { Timestamp } from '../components/Catalog'
import { TaskConfig, ConfigSummary, RoleDefaults } from '../components/Config'
import { useSettings } from '../api/workspace'
import { Chat } from '../components/Chat'
import { useStream } from '../api/events'
import { refreshExecution } from '../api/executionEvents'
import { nodeStatus } from '../components/NodeConversation'
import { TaskData, useExecutionRecords, type DataKey } from './Resources'

const sections = {
  intents: '已完成意图',
  library: '采集证据',
  facts: '记录事实',
  issues: '安全发现',
  activity: '活动记录',
}
function NodeState({ node }: { node: S['Node'] }) {
  const { title, tone } = nodeStatus(node)
  return (
    <span className={'node-state ' + tone}>
      <i className="dot" />
      {title}
    </span>
  )
}
function Graph({
  data,
  choose,
  showEvidence,
}: {
  data: S['Execution']
  choose: (id: string) => void
  showEvidence: () => void
}) {
  const workers = data.nodes.filter((n) => n.role === 'worker')
  const online = useStream((s) => s.status === 'online')
  const hub = (role: 'pi' | 'planner') => {
    const node = data.nodes.find((n) => n.role === role)
    if (!node) return null
    return (
      <button
        title={'查看 ' + node.label + ' 执行对话'}
        aria-haspopup="dialog"
        className={'hub ' + role}
        onClick={() => choose(node.nodeId)}
      >
        <img src={'/' + role + '.svg'} alt="" />
        <strong>{node.label}</strong>
        <NodeState node={node} />
      </button>
    )
  }
  return (
    <div className="graph" data-live={online}>
      <svg viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
        <path
          className={'flow ' + data.nodes.find((n) => n.role === 'pi')?.status}
          d="M104 150H278"
          stroke="#957df9"
          strokeWidth="2"
        />
        {workers.map((n, i) => {
          const y = 150 + (i - (workers.length - 1) / 2) * 94
          return (
            <g key={n.nodeId} className={'flow ' + n.status} strokeWidth="1.7" fill="none">
              <path
                d={'M300 150C400 150 375 ' + y + ' 460 ' + y}
                stroke={n.status === 'waiting' ? '#efab3c' : '#91adff'}
              />
              <path
                d={'M735 ' + y + 'C810 ' + y + ' 797 150 883 150'}
                stroke={n.status === 'waiting' ? '#efab3c' : '#58d4bc'}
              />
            </g>
          )
        })}
      </svg>
      {hub('pi')}
      {hub('planner')}
      <div className="worker-list">
        {workers.map((n) => (
          <button
            key={n.nodeId}
            title={'查看 ' + n.label + ' 执行对话'}
            aria-haspopup="dialog"
            className={'worker row ' + n.status}
            onClick={() => choose(n.nodeId)}
          >
            <span className={'tile ' + (n.status === 'waiting' ? 'orange' : 'blue')}>
              <Bot />
            </span>
            <span className="grow">
              <strong>{n.label}</strong>
              <small>{n.assignment}</small>
            </span>
            <NodeState node={n} />
          </button>
        ))}
      </div>
      <button className="hub vault" onClick={showEvidence}>
        <img src="/evidence.svg" alt="" />
        <strong>Evidence</strong>
        <small>证据库</small>
      </button>
    </div>
  )
}
const sparkLines = {
  intents: 'M2 28 Q8 26 11 24 T18 20 T26 19 T33 14 T40 10 T46 7 T53 9 T61 3',
  library: 'M2 30 L10 24 Q13 21 17 24 T25 22 L35 11 Q37 9 41 12 T51 14 L61 3',
  facts: 'M2 31 Q10 29 17 22 T24 21 T33 17 T42 13 T50 8 T61 3',
  issues: 'M2 30 Q8 23 12 27 T21 22 T30 13 T38 15 T45 8 T53 9 T61 3',
}
const cards = [
  ['intents', CheckCircle2, '#4779ff'],
  ['library', Database, '#00b28a'],
  ['facts', Layers, '#9273fb'],
  ['issues', Flag, '#ed9229'],
] as const
function TaskNote({ taskId, close }: { taskId: string; close: () => void }) {
  const [text, edit] = useState('')
  const save = useMutation({
    mutationFn: () => {
      const body = { text: text.trim() }
      return resultWrite('note.' + taskId, body, (header) =>
        unwrap(
          web.POST('/tasks/{taskId}/notes', {
            params: { path: { taskId }, header },
            body,
            signal: AbortSignal.timeout(30000),
          }),
        ),
      )
    },
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ['taskRecords', taskId, 'activity'] })
      close()
    },
  })
  return (
    <Modal
      title="添加备注"
      close={() => {
        if (!save.isPending) close()
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim() && !save.isPending) save.mutate()
        }}
      >
        <label>
          任务备注
          <textarea
            className="field"
            rows={5}
            placeholder="记录交接信息或复核结论"
            autoFocus
            maxLength={500}
            value={text}
            disabled={save.isPending}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        <div className="apart">
          <small>保存到任务活动，不会发送给 AI。</small>
          <small>{text.length} / 500</small>
        </div>
        {save.error && <p role="alert">{save.error.message}</p>}
        <div className="apart">
          <button type="button" className="btn" disabled={save.isPending} onClick={close}>
            取消
          </button>
          <button className="btn primary" disabled={!text.trim() || save.isPending}>
            保存备注
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function TaskDetail() {
  const taskId = useParams().taskId!
  const { state, hash } = useLocation()
  const [reason, setReason] = useState('')
  const narrow = useNarrow()
  const [search] = useSearchParams()
  const force = search.get('chat') === '1'
  const prefs = useSettings().data?.preferences
  const [desktopChat, setDesktopChat] = useState<boolean>()
  const [mobileChat, setMobileChat] = useState(force)
  const chat = narrow ? mobileChat : (desktopChat ?? (force || prefs?.chatOpen !== false))
  const toggle = useRef<HTMLButtonElement>(null)
  const setChat = narrow ? setMobileChat : setDesktopChat
  const [panel, set] = useState<
    DataKey | 'note' | 'attachments' | 'config' | 'graph' | 'more' | 'end' | undefined
  >(
    search.has('fact')
      ? 'facts'
      : hash === '#grant'
        ? 'more'
        : hash === '#config'
          ? 'config'
          : undefined,
  )
  const [node, choose] = useState<string | undefined>(search.get('node') || undefined)
  const [actor, filter] = useState('')
  const [copied, copy] = useState(false)
  const params = { path: { taskId } }
  const info = useQuery<S['TaskDetail']>({
    queryKey: ['task', taskId],
    staleTime: mockMode ? undefined : 0,
    queryFn: ({ signal }) =>
      mockMode
        ? unwrap(api.GET('/tasks/{taskId}', { params, signal }))
        : unwrap(web.GET('/tasks/{taskId}', { params, signal })),
    refetchInterval: (q) => (!mockMode && q.state.data?.task.status === 'closing' ? 850 : false),
  })
  const execution = useQuery<S['Execution'] | Live['Execution']>({
    queryKey: ['execution', taskId],
    staleTime: mockMode ? undefined : 0,
    queryFn: ({ signal }) =>
      mockMode
        ? unwrap(api.GET('/tasks/{taskId}/execution', { params, signal }))
        : unwrap(web.GET('/tasks/{taskId}/execution', { params, signal })),
  })
  const sessionId = info.data?.task.sessionId ?? ''
  const session = useSession(sessionId)
  const records = useExecutionRecords(taskId)
  const { activity, intents } = records
  const online = useStream((s) => s.status === 'online')
  const dataset = panel && panel in sections ? (panel as DataKey) : undefined
  const action = useTaskCommands(
    info.data?.task,
    () => {
      set(undefined)
      setReason('')
    },
    () => set(undefined),
  )
  if (!info.data) return <QueryState query={info} />
  if (!execution.data) return <QueryState query={execution} />
  if (!session.data) return <QueryState query={session} />
  const { task: t, engagement, objective, config } = info.data
  const demo = mockMode && t.phase.startsWith('本地演示 · ')
  const runningDemo = demo && t.status === 'active' && !t.pendingApprovals
  const phase = t.status === 'cancelled' ? (demo ? '本地演示 · 已提前结束' : '已提前结束') : t.phase
  const room = session.data
  const data = execution.data
  const { budget } = data
  const trigger = t.actions.includes('start')
    ? 'start'
    : t.actions.includes('pause')
      ? 'pause'
      : t.actions.includes('resume')
        ? 'resume'
        : undefined
  const metrics = {
    intents: !mockMode
      ? data.intents
      : (intents.data?.items.filter((i) => i.status === 'done').length ?? 0),
    library: data.evidence,
    facts: data.facts,
    issues: data.findings,
  }
  const graph = (
    <Graph
      data={data}
      choose={(id) => {
        set(undefined)
        choose(id)
      }}
      showEvidence={() => set('library')}
    />
  )
  const conversation = (
    <Chat
      sessionId={sessionId}
      task={t}
      room={room}
      readOnly={room.session.state === 'archived'}
      close={
        narrow
          ? undefined
          : () => {
              setChat(false)
              toggle.current?.focus({ preventScroll: true })
            }
      }
      embedded
      openNode={(id) => {
        if (narrow) setChat(false)
        choose(id)
      }}
      model={config.modelSnapshots.find((m) => m.modelId === config.models.pi)?.modelName}
    />
  )
  const close = () => set(undefined)
  return (
    <div className="stack">
      {!!config.unavailableModelIds.length && (
        <div className="notice">
          任务快照中的部分模型已不可用。
          {t.actions.includes('configure')
            ? '请在任务配置中更换模型或恢复继承。'
            : t.status === 'active'
              ? '可暂停任务后调整配置。'
              : '已保留历史模型记录。'}
        </div>
      )}
      <div className="apart wrap task-head">
        <div>
          <div className="row wrap">
            <h1>{t.name}</h1>
            <Status task={t} />
          </div>
          <div className="row wrap meta">
            <button
              className="row"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(taskId)
                  copy(true)
                  setTimeout(() => copy(false), 1800)
                } catch {
                  copy(false)
                }
              }}
            >
              {copied ? '已复制' : taskId}
              <Copy />
            </button>
            <span className="sep" />
            <Globe />
            {engagement.scope}
            <span className="sep" />
            <Clock />
            {clock(t.updatedAt)} 更新
          </div>
        </div>
        <div className="row wrap task-actions">
          <button
            ref={toggle}
            aria-expanded={chat}
            aria-controls={narrow ? undefined : 'task-chat'}
            className={'btn ' + (chat ? 'soft' : '')}
            onClick={() => setChat(!chat)}
          >
            <Sparkles />
            任务对话
          </button>
          {t.actions.includes('configure') && (
            <button className="btn" onClick={() => set('config')}>
              任务配置
            </button>
          )}
          {trigger && (
            <button
              className="btn"
              disabled={
                action.isPending ||
                (mockMode && trigger !== 'pause' && !!config.unavailableModelIds.length)
              }
              onClick={() => action.send(trigger)}
            >
              {trigger === 'pause' ? <Pause /> : <Play />}
              {trigger === 'start' && demo
                ? '开始演示'
                : { pause: '暂停任务', start: '开始任务', resume: '继续任务' }[trigger]}
            </button>
          )}
          <Link className="btn primary" to={'/reports/' + taskId}>
            <FileText />
            查看报告
          </Link>
          <button className="btn" aria-label="更多任务操作" onClick={() => set('more')}>
            <Ellipsis />
          </button>
        </div>
      </div>
      {action.notice && <p role="alert">{action.notice}</p>}
      {!mockMode && (
        <div className="apart wrap task-summary">
          <small>
            {t.status === 'draft' ? '已保存为草稿' : t.waitReason || phase} · v{t.version}
            {info.data.endedAt && (
              <>
                {' '}
                · 结束于 <Timestamp value={info.data.endedAt} />　{info.data.endReason}
              </>
            )}
          </small>
          <Link className="link accent" to={'/reviews?taskId=' + t.taskId}>
            任务审批 · {t.pendingApprovals} 待处理
          </Link>
        </div>
      )}
      <div className="card row strip">
        <Link className="row accent" to={'/sessions/' + sessionId}>
          <MessageSquareText />
          {room.session.title}
          <ArrowUpRight />
        </Link>
        <span className="sep" />
        {room.tasks.map((item) => (
          <Link
            className={'row ' + (taskId === item.taskId ? 'blue' : '')}
            key={item.taskId}
            to={'/tasks/' + item.taskId}
            state={state}
          >
            {item.name}
            {taskId === item.taskId && <small>正在查看</small>}
            {item.taskId === room.session.activeTaskId && (
              <small className="row accent">
                <Sparkles />
                Pi 关注
              </small>
            )}
          </Link>
        ))}
        <button className="row ml-auto" onClick={() => set('attachments')} aria-label="会话附件">
          <Paperclip />
          {info.data.attachmentIds.length} / {room.attachmentCount}
        </button>
      </div>
      <div className={'detail-grid ' + (chat && !narrow ? 'with-chat' : '')}>
        <div className="stack">
          <div className="card data-cards">
            {cards.map(([key, Icon, color]) => (
              <button key={key} onClick={() => set(key)}>
                <span className="row">
                  <Icon color={color} />
                  {key === 'intents' && !mockMode ? '执行意图' : sections[key]}
                </span>
                <span className="apart">
                  <span>
                    <b>{metrics[key]}</b>
                    {mockMode && key === 'intents' && ' / ' + data.intents}
                  </span>
                  <svg
                    viewBox="0 0 66 34"
                    aria-hidden="true"
                    width="62"
                    height="34"
                    style={{ visibility: metrics[key] ? 'visible' : 'hidden' }}
                  >
                    <defs>
                      <linearGradient id={'spark-' + key} x2="0" y2="1">
                        <stop stopColor={color} stopOpacity=".22" />
                        <stop offset="1" stopColor={color} stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    <path d={sparkLines[key] + 'V34H2Z'} fill={'url(#spark-' + key + ')'} />
                    <path d={sparkLines[key]} stroke={color} fill="none" strokeWidth="2" />
                    <circle cx="61" cy="3" r="2" fill={color} />
                  </svg>
                </span>
              </button>
            ))}
          </div>
          <section className="card topology">
            <div className="apart topo-head">
              <div className="row">
                <h2>执行拓扑</h2>
                <span className="badge gray">第 {data.nodes[0]?.round ?? 1} 轮</span>
              </div>
              <div className="row">
                <small className="row">
                  <i className={'dot ' + (budget.activeWorkers && online ? 'online' : '')} />
                  {online ? budget.activeWorkers + ' 个 Worker 执行中' : '等待重连'}
                </small>
                <span className="sep" />
                <button
                  className="link accent node-entry"
                  aria-haspopup="dialog"
                  onClick={() =>
                    choose(data.nodes.find((n) => n.role === 'planner')?.nodeId ?? data.nodes[0]?.nodeId)
                  }
                  disabled={!data.nodes.length}
                >
                  <MessageSquareText />
                  节点对话
                </button>
                <button className="icon" aria-label="放大拓扑" onClick={() => set('graph')}>
                  <Maximize />
                </button>
              </div>
            </div>
            <div className={'execution-progress ' + t.status} data-waiting={!!t.pendingApprovals}>
              <div className="grow">
                <div className="apart">
                  <span aria-live="polite">
                    {phase} · {t.progress}%
                  </span>
                  {runningDemo && <small>{online ? '每 8 秒自动推进' : '连接恢复后同步进度'}</small>}
                </div>
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-label="任务进度"
                  aria-valuenow={t.progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  title={t.progressBasis}
                >
                  <i style={{ transform: 'scaleX(' + t.progress / 100 + ')' }} />
                </div>
              </div>
              {runningDemo && (
                <button
                  className="btn soft"
                  disabled={!online || action.isPending}
                  onClick={async () => {
                    const { advanceWalkthrough } = await import('../mocks/tasks')
                    if (!(await advanceWalkthrough(taskId, t.version))) await refreshExecution(taskId)
                  }}
                >
                  下一步 <ChevronRight />
                </button>
              )}
            </div>
            {graph}
            <div className="apart budget">
              {(
                [
                  ['执行轮次', budget.usedTurns, budget.limits.turns],
                  ['工具调用', budget.usedCalls, budget.limits.calls],
                ] as const
              ).map(([k, n, total]) => (
                <span className="row" key={k}>
                  {k}
                  <b>
                    {n} / {total}
                  </b>
                  <meter min={0} max={total} value={n} />
                </span>
              ))}
              {t.pendingApprovals ? (
                <Link className="row" to={'/reviews/' + t.pendingApprovalIds[0]}>
                  <Clock />
                  {t.pendingApprovals} 项待审批
                  <ChevronRight />
                </Link>
              ) : (
                <span>无待审批</span>
              )}
            </div>
          </section>
          <section className="card pad">
            <div className="apart wrap">
              <h2 className="row">
                实时活动 <Activity className="accent" />
              </h2>
              <div className="row wrap">
                {!mockMode && (
                  <button className="link accent" onClick={() => set('note')}>
                    添加备注
                  </button>
                )}
                <select
                  disabled={!mockMode && !activity.data?.items.length}
                  value={actor}
                  onChange={(e) => filter(e.target.value)}
                  aria-label="活动来源"
                >
                  <option value="">全部来源</option>
                  {Array.from(new Set(activity.data?.items.map((a) => a.actor))).map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
                <button className="link" onClick={() => set('activity')}>
                  查看全部
                  <ChevronRight />
                </button>
              </div>
            </div>
            {activity.data?.items
              .filter((a) => !actor || actor === a.actor)
              .slice(0, 5)
              .map((a) => {
                const source = mockMode ? data.nodes.find((n) => n.label === a.actor) : undefined
                return (
                  <div key={a.eventId} className="row feed">
                    <small>{clock(a.occurredAt)}</small>
                    <i className="dot online" />
                    {source ? (
                      <button
                        className="row feed-node"
                        onClick={() => choose(source.nodeId)}
                        aria-haspopup="dialog"
                        aria-label={'查看 ' + a.actor + ' 执行过程'}
                      >
                        <strong>{a.actor}</strong>
                        <ArrowUpRight />
                      </button>
                    ) : (
                      <strong>{a.actor}</strong>
                    )}
                    <span>{a.summary}</span>
                  </div>
                )
              })}
            {mockMode && activity.data?.total === 0 && <p className="state">任务开始后将显示活动</p>}
            {mockMode && !activity.data && <QueryState query={activity} />}
            {!mockMode && !activity.data?.items.length && (
              <div className="row feed">
                <small>{clock(t.updatedAt)}</small>
                <i className="dot online" />
                <strong>任务</strong>
                <span>{t.status === 'draft' ? '已保存为草稿' : t.lastActivity || phase}</span>
              </div>
            )}
            {!mockMode &&
              t.pendingApprovalIds.map((id) => (
                <Link key={id} className="link accent" to={'/reviews/' + id}>
                  待审批 · {id}
                </Link>
              ))}
          </section>
        </div>
        {narrow ? (
          chat && (
            <Modal title="任务对话" wide close={() => setChat(false)}>
              {conversation}
            </Modal>
          )
        ) : (
          <aside id="task-chat" className="task-chat-panel" inert={!chat}>
            {(chat || desktopChat !== undefined) && conversation}
          </aside>
        )}
      </div>
      {(dataset || node) && (
        <TaskData
          data={data}
          records={records}
          models={config.modelSnapshots}
          followInitially={!mockMode || demo || !!state?.followNode}
          initial={dataset}
          fact={search.get('fact') ?? undefined}
          node={node}
          close={() => {
            choose(undefined)
            close()
          }}
        />
      )}
      {panel === 'note' && <TaskNote taskId={taskId} close={close} />}
      {panel === 'attachments' && (
        <Modal title="任务与会话附件" close={close}>
          <Attachments room={room} taskId={taskId} />
        </Modal>
      )}
      {panel === 'config' &&
        (t.actions.includes('configure') ? (
          <TaskConfig
            detail={info.data}
            usage={budget}
            envelope={room.session.budgetEnvelope}
            close={close}
          />
        ) : (
          <Modal title="任务模型与预算" close={close}>
            <p role="alert">当前任务状态不允许调整配置。</p>
          </Modal>
        ))}
      {panel === 'graph' && (
        <Modal title="执行拓扑" wide close={close}>
          {graph}
        </Modal>
      )}
      {panel === 'more' && (
        <Modal title="任务信息" close={close}>
          <div className="stack">
            <h3>{t.name}</h3>
            <p>{objective}</p>
            <small>
              {t.engagementName} · {t.progressBasis}
            </small>
            <section className="catalog-reference">
              <Link
                className="link accent"
                to={'/access/' + engagement.engagementId + '?version=' + engagement.version}
              >
                授权快照 · {engagement.engagementId} · v{engagement.version}
                <ArrowUpRight />
              </Link>
              <p>{engagement.scope}</p>
              <small>
                {engagement.validFrom} 至 {engagement.validTo} ·{' '}
                {engagement.policy === 'read_only' ? '仅读取' : '写入前需审批'}
              </small>
              <small>排除项　{engagement.exclusions.join('、') || '无'}</small>
            </section>
            <ConfigSummary config={config} />
            {!mockMode && (
              <>
                <RoleDefaults config={config} />
                {'allocatedTurns' in budget && <Budget budget={budget} />}
                <SessionPolicy policy={room.session} />
                <small>
                  创建于 <Timestamp value={info.data.createdAt} /> · 创建请求编号{' '}
                  {info.data.clientRequestId}
                </small>
              </>
            )}
            {info.data.sourceMessageId && (
              <Link
                className="link"
                to={'/sessions/' + sessionId + '?message=' + info.data.sourceMessageId}
              >
                查看来源消息 <ArrowUpRight />
              </Link>
            )}
            {t.actions.includes('configure') && (
              <button className="btn" onClick={() => set('config')}>
                调整模型与预算
              </button>
            )}
            {t.actions.includes('end') && (
              <button className="btn danger" onClick={() => set('end')}>
                提前结束
              </button>
            )}
          </div>
        </Modal>
      )}
      {panel === 'end' && (
        <Modal title="确认提前结束任务？" close={close}>
          <div className="stack">
            <p>将保留当前进度和已有记录，撤回未处理的审批。</p>
            {!mockMode && (
              <label>
                结束原因（选填）
                <textarea
                  rows={3}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
            <button
              className="btn danger"
              disabled={action.isPending}
              onClick={() => action.send('end', reason)}
            >
              确认结束
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
