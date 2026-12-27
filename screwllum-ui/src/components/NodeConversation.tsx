import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { useInfiniteQuery } from '@tanstack/react-query'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Cpu,
  Database,
  Flag,
  Inbox,
  Layers,
  LockKeyhole,
  MessageSquareText,
} from 'lucide-react'
import { web, mockMode, unwrap, type S } from '../api/client'
import { MessageMarkdown } from './MessageMarkdown'
import { StreamWarning } from './StreamStatus'
import { clock, Pi, QueryState } from './ui/common'
import { SwitchGroup } from './ui/SwitchGroup'
import '../styles/node-conversation.css'

type Node = S['Node']
type Resource = S['ResourceRef']
type Props = {
  round?: number
  search?: string
  nodes: Node[]
  models: S['ModelSnapshot'][]
  followInitially: boolean
  selected: string
  choose: (id: string) => void
  openRecord: (record: Resource) => void
  positions: RefObject<Map<string, number | null>>
}

const states = {
  idle: ['待开始', 'gray'],
  queued: ['等待调度', 'gray'],
  running: ['执行中', 'blue'],
  waiting: ['等待中', 'blue'],
  paused: ['已暂停', 'orange'],
  completed: ['已完成', 'green'],
  failed: ['失败', 'red'],
  cancelled: ['已停止', 'gray'],
}
export function nodeStatus(node: Node) {
  const [title, tone] = states[node.status]
  if (node.status === 'waiting') {
    if (node.approvalId) return { title: '待审批', tone: 'orange' }
    if (node.role === 'planner') return { title: '等待返回', tone }
  }
  return { title, tone }
}
function Avatar({ role }: { role?: Node['role'] }) {
  return (
    <span className={'node-art art-' + (role ?? 'worker')} aria-hidden="true">
      {role === 'pi' ? <Pi /> : role === 'planner' ? <Layers /> : <Bot />}
    </span>
  )
}
const icons = {
  intent: ClipboardList,
  fact: Layers,
  evidence: Database,
  finding: Flag,
  approval: Inbox,
  node: MessageSquareText,
}
function Reference({ record, open, node }: { record: Resource; open: Props['openRecord']; node: Node }) {
  const { type, id, label } = record
  if (!(type in icons) || (!mockMode && type !== 'approval' && type !== 'node'))
    return (
      <small>
        {label} · {id}
      </small>
    )
  const Icon = icons[type as keyof typeof icons]
  const body = (
    <>
      <Icon />
      <span>
        {id} · {label}
      </span>
      <ChevronRight />
    </>
  )
  return type === 'approval' ? (
    <Link
      className="row process-ref review-ref"
      to={'/reviews/' + id}
      state={{ thread: { taskId: node.taskId, nodeId: node.nodeId } }}
    >
      {body}
    </Link>
  ) : (
    <button className="row process-ref" onClick={() => open(record)}>
      {body}
    </button>
  )
}

function Message({
  event,
  node,
  nodes,
  openRecord,
}: Pick<Props, 'nodes' | 'openRecord'> & { event: S['NodeRecord']; node: Node }) {
  const from = nodes.find(
    (n) =>
      n.label === event.sender ||
      (!mockMode && (n.nodeId === event.sender || n.role === event.sender.toLowerCase())),
  )
  const mine = from === node
  const time = (
    <time dateTime={event.occurredAt} title={event.occurredAt}>
      {clock(event.occurredAt)}
    </time>
  )
  if (event.sender === '系统')
    return (
      <p className="process-system">
        {time}　{event.summary}
      </p>
    )
  return (
    <article className={'process-message' + (mine ? ' outgoing' : '')}>
      <Avatar role={from?.role} />
      <div>
        <div className="row process-author">
          <b>{from?.label ?? event.sender}</b>
          {mine && event.receiver !== event.sender && <span>发给 {event.receiver}</span>}
          {time}
        </div>
        <div className="process-bubble">
          <MessageMarkdown text={event.summary} />
          {event.links.map((r) => (
            <Reference key={r.type + r.id} record={r} open={openRecord} node={node} />
          ))}
        </div>
      </div>
    </article>
  )
}

function Thread({
  node,
  nodes,
  models,
  followInitially,
  positions,
  round,
  search,
  openRecord,
}: Pick<
  Props,
  'round' | 'search' | 'nodes' | 'models' | 'followInitially' | 'positions' | 'openRecord'
> & { node: Node }) {
  const { nodeId, taskId } = node
  const { tone, title } = nodeStatus(node)
  const model =
    node.modelId === 'unconfigured'
      ? '尚未配置模型'
      : (models.find((m) => m.modelId === node.modelId)?.modelName ?? node.modelId)
  const log = useRef<HTMLDivElement>(null)
  const [jump, setJump] = useState<'start' | 'end' | null>(null)
  const query = useInfiniteQuery({
    queryKey: mockMode ? ['node', taskId, nodeId] : ['live-node', taskId, nodeId, round, search],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      unwrap(
        web.GET('/tasks/{taskId}/nodes/{nodeId}/events', {
          params: {
            path: { taskId, nodeId },
            query: { cursor: pageParam, round, query: search, limit: mockMode ? undefined : 20 },
          },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor,
  })
  const pages = query.data?.pages ?? []
  const records = mockMode
    ? pages
        .slice()
        .reverse()
        .flatMap((p) => p.items)
    : [...new Map(pages.flatMap((p) => p.items).map((r) => [r.eventId, r])).values()].sort(
        (a, b) => a.sequence - b.sequence,
      )
  const positionKey = mockMode ? nodeId : JSON.stringify([nodeId, round, search])
  const [unread, setUnread] = useState(0)
  const lastSeen = useRef<number | undefined>(undefined)
  const latest = records.at(-1)?.sequence ?? 0
  const olderHeight = useRef<number | null>(null)
  // A null offset means follow new arrivals. Other positions belong to the reader.
  function remember() {
    const el = log.current!
    const overflow = el.scrollHeight - el.clientHeight
    const end = overflow - el.scrollTop < 24
    positions.current.set(positionKey, end ? null : el.scrollTop)
    if (end || lastSeen.current === undefined) lastSeen.current = latest
    setUnread(records.filter((r) => r.sequence > lastSeen.current!).length)
    setJump(overflow <= 1 ? null : end ? 'start' : 'end')
  }
  useLayoutEffect(() => {
    const el = log.current
    if (!el || !query.data) return
    const restore = () => {
      const top = positions.current.get(positionKey)
      if (olderHeight.current !== null) {
        el.scrollTop += el.scrollHeight - olderHeight.current
        olderHeight.current = null
      } else if (top !== undefined || followInitially) el.scrollTop = top ?? el.scrollHeight
      remember()
    }
    restore()
    const observer = new ResizeObserver(restore)
    observer.observe(el)
    return () => observer.disconnect()
  }, [query.data, positionKey, positions, followInitially])
  return (
    <section className="process-view pane-enter">
      <header className="apart">
        <div>
          <div className="row">
            <h2>{node.label}</h2>
            <span className={'badge ' + tone}>
              <i className="dot" />
              {title}
            </span>
          </div>
          <small className="row">
            {node.assignment}
            <i className="dot" />
            <Cpu />
            {model}
          </small>
        </div>
        <small className="process-round">第 {node.round} 轮</small>
      </header>
      <StreamWarning />
      <div
        ref={log}
        className="process-log"
        role="log"
        aria-label={node.label + ' 执行消息'}
        tabIndex={0}
        onScroll={query.data ? remember : undefined}
      >
        {!query.data ? (
          <QueryState query={query} />
        ) : (
          <>
            {mockMode && query.hasNextPage && (
              <button
                className="link accent process-earlier"
                disabled={query.isFetching}
                onClick={async () => {
                  const el = log.current!
                  olderHeight.current = el.scrollHeight
                  const next = await query.fetchNextPage()
                  if (next.isError) olderHeight.current = null
                }}
              >
                {query.isFetchingNextPage
                  ? '加载中…'
                  : query.isFetchNextPageError
                    ? '重试加载'
                    : '查看更早记录'}
              </button>
            )}
            {!records.length && (
              <div className="process-empty">
                <Avatar role={node.role} />
                {search || round
                  ? '没有匹配记录'
                  : (node.waitReason ??
                    (node.status === 'cancelled'
                      ? '本节点未执行'
                      : node.role === 'worker'
                        ? '等待 Planner 分配任务'
                        : '暂无执行消息'))}
              </div>
            )}
            {records.map((event, i) => (
              <div key={event.eventId}>
                {i > 0 && records[i - 1].round !== event.round && (
                  <p className="process-system">第 {event.round} 轮</p>
                )}
                <Message node={node} nodes={nodes} event={event} openRecord={openRecord} />
              </div>
            ))}
            {!mockMode && query.hasNextPage && (
              <button
                className="link accent process-earlier"
                disabled={query.isFetching}
                onClick={() => query.fetchNextPage()}
              >
                {query.isFetchingNextPage
                  ? '加载中…'
                  : query.isFetchNextPageError
                    ? '重试加载'
                    : '加载更多记录'}
              </button>
            )}
          </>
        )}
      </div>
      <footer className="apart">
        <span className="row">
          <LockKeyhole />
          只读{mockMode ? ' · 本地演示' : ''}
        </span>
        {node.waitReason && <span className="process-reason">{node.waitReason}</span>}
        {jump && (
          <button
            className="link accent"
            onClick={() => {
              const el = log.current!
              el.scrollTop = jump === 'start' ? 0 : el.scrollHeight
            }}
          >
            {jump === 'start' ? (
              <>
                回到开头
                <ChevronUp />
              </>
            ) : (
              <>
                {unread ? unread + ' 条新记录' : '最新记录'}
                <ChevronDown />
              </>
            )}
          </button>
        )}
      </footer>
    </section>
  )
}

export function NodeConversation({ nodes, selected, choose, ...props }: Props) {
  const node = nodes.find((n) => n.nodeId === selected) ?? nodes[0]
  if (!node) return <p className="state">暂无执行节点</p>
  return (
    <div className="process-layout">
      <aside className="node-rail">
        <div className="apart">
          <b>执行节点</b>
          <small>{nodes.length} 个</small>
        </div>
        <SwitchGroup as="nav" label="切换执行节点" className="node-tabs">
          {nodes.map((n) => {
            const { tone, title } = nodeStatus(n)
            return (
              <button
                className="row node-select"
                key={n.nodeId}
                aria-pressed={node === n}
                aria-label={n.label}
                title={n.assignment + ' · ' + title}
                onClick={() => choose(n.nodeId)}
              >
                <Avatar role={n.role} />
                <span>
                  <b>{n.label}</b>
                  <small>{n.assignment}</small>
                </span>
                <i className={'dot ' + tone} aria-label={title} />
              </button>
            )
          })}
        </SwitchGroup>
      </aside>
      <Thread
        key={JSON.stringify([node.nodeId, props.round, props.search])}
        node={node}
        nodes={nodes}
        {...props}
      />
    </div>
  )
}
