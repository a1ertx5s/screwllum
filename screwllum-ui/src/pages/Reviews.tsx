import { refreshReviews } from '../api/liveEvents'
import { useCursor } from '../components/ui/Pager'
import { syncApproval } from '../api/businessEvents'
import { useStream } from '../api/events'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  Check,
  ChevronRight,
  Clock,
  Download,
  FileText,
  Inbox,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import {
  api,
  web,
  ApiError,
  cache,
  unwrap,
  versionHeaders,
  useTasks,
  useSession,
  mockMode,
  type Live,
} from '../api/client'
import { simulation, readLocal, writeLocal } from '../api/workspace'
import { Modal, QueryState } from '../components/ui/common'

const labels = {
  pending: '待审批',
  approved: '已批准',
  denied: '已拒绝',
  expired: '已过期',
  cancelled: '已撤回',
}
const tones = { pending: 'orange', approved: 'green', denied: 'red', expired: 'gray', cancelled: 'gray' }
type State = keyof typeof labels
const formatTime = (time: string) =>
  new Date(time).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  })
function Badge({ status }: { status: State }) {
  return (
    <span className={'badge ' + tones[status]}>
      <i className="dot" />
      {labels[status]}
    </span>
  )
}
function Countdown({ approval: a, received }: { approval: Live['Approval']; received: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(
    0,
    Math.ceil((Date.parse(a.expiresAt) - Date.parse(a.serverTime) - Math.max(0, now - received)) / 1000),
  )
  return (
    <div className="apart notice">
      <span className="row">
        <Clock />
        剩余 {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
      </span>
      <span>到期自动跳过此项</span>
    </div>
  )
}

function ReviewDetail({ id, onConfirm }: { id: string; onConfirm: () => void }) {
  const info = useQuery({
    queryKey: ['approval', id],
    staleTime: mockMode ? undefined : 0,
    queryFn: ({ signal }) =>
      unwrap(web.GET('/approvals/{approvalId}', { params: { path: { approvalId: id } }, signal })),
  })
  const a = info.data
  const thread = useLocation().state?.thread
  const session = useSession(a?.sessionId ?? '')
  const [decision, setDecision] = useState<Live['Decision']['decision']>()
  const [scenario, setScenario] = useState('')
  const key = (mockMode ? 'approval.' : 'live-approval.') + id
  const [note, edit] = useState(() => readLocal(key, ''))
  const [notice, show] = useState('')
  const confirmation = useRef<{ header: ReturnType<typeof versionHeaders>; body: Live['Decision'] }>(
    undefined,
  )
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (mockMode || a?.status !== 'pending') return
    const remaining =
      Date.parse(a.expiresAt) - Date.parse(a.serverTime) - (Date.now() - info.dataUpdatedAt)
    setExpired(remaining <= 0)
    const timer = setTimeout(
      () => {
        setExpired(true)
        setDecision(undefined)
        void cache.invalidateQueries({ queryKey: ['approval', id] })
        void refreshReviews()
      },
      Math.min(2147483647, Math.max(remaining + 100, 1000)),
    )
    return () => clearTimeout(timer)
  }, [a, id, info.dataUpdatedAt])
  const task = session.data?.tasks.find((t) => t.taskId === a?.taskId)
  useEffect(() => {
    if (a && a.status !== 'pending') {
      writeLocal(key, null)
      if (decision) {
        setDecision(undefined)
        show('请求已结束，本次决定未提交。')
      }
    }
  }, [a, decision, key])
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        web.POST('/approvals/{approvalId}/decision', {
          params: { path: { approvalId: id }, header: confirmation.current!.header },
          headers: mockMode ? simulation(scenario) : undefined,
          body: confirmation.current!.body,
          signal: mockMode ? undefined : AbortSignal.timeout(30000),
        }),
      ),
    onSuccess: (result) => {
      setDecision(undefined)
      confirmation.current = undefined
      if (!mockMode) {
        cache.setQueryData(['approval', id], result)
        void refreshReviews()
      } else if (useStream.getState().status !== 'online') void syncApproval(result)
      else cache.setQueryData(['approval', id], result)
      writeLocal(key, null)
      show('决定已提交。')
    },
    onError: (error) => {
      setDecision(undefined)
      if (!mockMode && error instanceof ApiError) {
        if (error.status < 500) confirmation.current = undefined
        const { currentApproval, currentVersion, code } = error.problem
        if (code === 'APPROVAL_CLOSED' && currentApproval) {
          cache.setQueryData(['approval', id], currentApproval)
          void refreshReviews()
          show('审批已结束，已同步最新决定。')
          return
        }
        if (code === 'VERSION_CONFLICT') {
          show('审批版本已变化（v' + currentVersion + '），请核对后重新确认。')
          return
        }
      }
      show(error.message)
    },
    onSettled: (_, error) => {
      if (error) return cache.invalidateQueries({ queryKey: ['approval', id] })
    },
  })
  if (!a) return <QueryState query={info} />
  const status = a.status
  return (
    <article className="card pad stack review-detail">
      <div className="apart">
        <div className="row">
          <span className={'tile ' + tones[status]}>
            <Inbox />
          </span>
          <div>
            <h2>{a.title}</h2>
            <small>
              {id}　·　{a.initiator}　·　v{a.version}
            </small>
          </div>
        </div>
        <Badge status={status} />
      </div>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      <div className="review-meta">
        <div>
          <small>关联任务 · {a.taskId}</small>
          <Link className="link accent" aria-label={'查看任务 ' + a.taskId} to={'/tasks/' + a.taskId}>
            查看任务 {a.taskId}
            <ChevronRight />
          </Link>
          <small>{task?.name}</small>
          {thread?.taskId === a.taskId && (
            <Link
              className="link accent"
              to={'/tasks/' + a.taskId + '?node=' + encodeURIComponent(thread.nodeId)}
              state={{ followNode: true }}
            >
              返回节点对话
              <ChevronRight />
            </Link>
          )}
        </div>
        <div>
          {!mockMode && thread?.taskId !== a.taskId && (
            <Link
              className="link accent"
              to={'/tasks/' + a.taskId + '?node=' + encodeURIComponent(a.nodeId)}
            >
              查看执行节点 <ChevronRight />
            </Link>
          )}
          <small>所属会话</small>
          <Link className="link accent" to={'/sessions/' + a.sessionId}>
            {session.data?.session.title ?? a.sessionId}
            <ChevronRight />
          </Link>
        </div>
        <div>
          <small>申请时间</small>
          {formatTime(a.createdAt)}
        </div>
        <div>
          <small>截止时间</small>
          {formatTime(a.expiresAt)}
        </div>
      </div>
      <div>
        <div className="apart wrap">
          <span className="row">
            <FileText />
            {a.scope}
          </span>
          <Link
            className="link accent"
            to={
              mockMode
                ? '/access/' + a.engagementId + '?version=' + a.engagementVersion
                : '/tasks/' + a.taskId + '#grant'
            }
          >
            <ShieldCheck />
            {a.engagementId} · v{a.engagementVersion}
          </Link>
        </div>
        <pre className="preview">{a.preview}</pre>
      </div>
      {status === 'pending' ? (
        <>
          <Countdown approval={a} received={info.dataUpdatedAt} />
          {!mockMode && (
            <small>
              服务器时间 {formatTime(a.serverTime)} · 北京时间{expired ? ' · 正在确认到期状态' : ''}
            </small>
          )}
          <label>
            处理意见（选填）
            <textarea
              rows={3}
              value={note}
              maxLength={260}
              placeholder="写下决定的理由，供后续复核…"
              onChange={(e) => {
                edit(e.target.value)
                writeLocal(key, e.target.value)
              }}
            />
          </label>
          <div className="apart wrap">
            <small>意见自动暂存，提交后进入历史记录。</small>
            <div className="row">
              {(['denied', 'approved'] as const).map((d) => (
                <button
                  key={d}
                  className={'btn ' + (d === 'approved' ? 'primary' : 'danger')}
                  disabled={save.isPending || expired}
                  onClick={() => {
                    onConfirm()
                    setScenario('')
                    show('')
                    const previous = confirmation.current
                    const body = { decision: d, note: note.trim() || undefined }
                    const header = versionHeaders(a.version)
                    if (
                      mockMode ||
                      previous?.body.decision !== d ||
                      previous.body.note !== body.note ||
                      previous.header['If-Match'] !== header['If-Match']
                    )
                      confirmation.current = { header, body }
                    setDecision(d)
                  }}
                >
                  {d === 'approved' ? (
                    <>
                      <Check />
                      批准
                    </>
                  ) : (
                    <>
                      <X />
                      拒绝
                    </>
                  )}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : (
        a.result && (
          <section className="resolution">
            <h3>
              {labels[status]} ·{' '}
              {a.result.source === 'withdrawn' ? '任务结束撤回' : (a.result.actor ?? '系统到期关闭')}
            </h3>
            <small>{formatTime(a.result.decidedAt)}</small>
            <p>{a.result.note || '未填写意见'}</p>
            <small>
              {a.result.effect}
              {task?.status === 'paused' ? '，任务仍保持暂停。' : ''}
            </small>
          </section>
        )
      )}
      {decision && !expired && status === 'pending' && (
        <Modal
          title="确认审批决定"
          close={() => {
            if (!save.isPending) setDecision(undefined)
          }}
        >
          <div className="stack">
            <strong>
              {a.approvalId} · {a.title}
            </strong>
            <p>
              {decision === 'approved' ? '批准后允许当前步骤继续。' : '拒绝后跳过当前步骤。'}
              提交后无法更改。{task?.status === 'paused' ? '任务仍将保持暂停。' : ''}
            </p>
            {note.trim() && <p className="preview">{note}</p>}
            {mockMode && (
              <label>
                本地演示情景
                <select value={scenario} onChange={(e) => setScenario(e.target.value)}>
                  <option value="">正常提交</option>
                  <option value="expired">提交时已过期</option>
                  <option value="approved">他人先批准</option>
                  <option value="denied">他人先拒绝</option>
                </select>
              </label>
            )}
            <div className="apart">
              <button className="btn" disabled={save.isPending} onClick={() => setDecision(undefined)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={save.isPending}
                onClick={() => {
                  save.mutate()
                }}
              >
                确认{decision === 'approved' ? '批准' : '拒绝'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </article>
  )
}

export function Reviews() {
  const { approvalId } = useParams()
  const [url] = useSearchParams()
  const [params, update] = useState(url)
  useLayoutEffect(() => update(url), [url])
  const navigate = useNavigate()
  const [processed, remember] = useState<string>()
  const status = (params.get('status') ?? '') as State | ''
  const search = params.get('query') ?? ''
  const filters = {
    taskId: '任务编号',
    sessionId: '会话编号',
    nodeId: '节点编号',
    engagementId: '授权编号',
    from: '起始日',
    to: '截止日',
  }
  const get = (key: string) => params.get(key)?.trim() || undefined
  const activeFilters = Object.keys(filters).filter((k) => get(k)).length
  const [expanded, expand] = useState<boolean>()
  const showFilters = expanded ?? activeFilters > 0
  const from = get('from'),
    to = get('to')
  const invalid = !mockMode && !!from && !!to && from > to
  const pager = useCursor(params.toString(), () => {
    remember(undefined)
    if (approvalId) navigate({ pathname: '/reviews', search: params.toString() }, { replace: true })
  })
  const query = {
    status: status || undefined,
    query: search.trim() || undefined,
    ...(!mockMode && {
      taskId: get('taskId'),
      sessionId: get('sessionId'),
      nodeId: get('nodeId'),
      engagementId: get('engagementId'),
      from,
      to,
      cursor: pager.cursor,
    }),
  }
  const list = useQuery({
    queryKey: ['approvals', query],
    enabled: !invalid,
    queryFn: ({ signal }) =>
      unwrap(
        web.GET('/approvals', { params: { query: { ...query, limit: mockMode ? 100 : 20 } }, signal }),
      ),
  })
  const tasks = useTasks()
  const exportData = useMutation({
    mutationFn: async () => {
      const result = await unwrap(api.GET('/approvals/export', { params: { query }, parseAs: 'blob' }))
      const url = URL.createObjectURL(result)
      const el = document.createElement('a')
      el.href = url
      el.download = 'approvals.json'
      el.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
  })
  const id = approvalId ?? processed ?? list.data?.items[0]?.approvalId
  function change(k: string, v: string) {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    remember(undefined)
    update(next)
    navigate({ pathname: '/reviews', search: next.toString() }, { replace: true })
  }

  return (
    <div className="stack reviews-page">
      <div className="apart wrap">
        <div>
          <h1>审批中心</h1>
          <small>按截止时间处理待办，核对任务范围与决定记录。</small>
        </div>
        {mockMode ? (
          <div className="row">
            <Link to="/tasks/new?demo=1" className="btn">
              <Plus />
              新建演示任务
            </Link>
            <button className="btn" disabled={exportData.isPending} onClick={() => exportData.mutate()}>
              <Download />
              导出记录
            </button>
          </div>
        ) : (
          <button
            className={'btn' + (showFilters || activeFilters ? ' soft' : '')}
            aria-expanded={showFilters}
            aria-label="更多筛选"
            onClick={() => expand(!showFilters)}
          >
            <SlidersHorizontal />
            更多筛选{activeFilters > 0 && <span className="badge blue">{activeFilters}</span>}
          </button>
        )}
      </div>
      {exportData.error && <p role="alert">{exportData.error.message}</p>}
      <div className="card apart wrap approval-filters">
        <SwitchGroup className="row wrap">
          {(['', ...Object.keys(labels)] as (State | '')[]).map((s) => (
            <button
              key={s}
              className={status === s ? 'blue' : ''}
              aria-pressed={status === s}
              onClick={() => change('status', s)}
            >
              {s ? labels[s] : '全部'}
            </button>
          ))}
        </SwitchGroup>
        <div className="finder">
          <Search />
          <input
            placeholder="搜索编号、文件或任务"
            value={search}
            onChange={(e) => change('query', e.target.value)}
          />
        </div>
      </div>
      {!mockMode && showFilters && (
        <div className="card pad live-review-filters pane-enter">
          {Object.entries(filters).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type={['from', 'to'].includes(key) ? 'date' : 'search'}
                value={params.get(key) ?? ''}
                onChange={(e) => change(key, e.target.value)}
              />
            </label>
          ))}
          <button
            className="btn"
            onClick={() => {
              remember(undefined)
              expand(false)
              update(new URLSearchParams())
              navigate('/reviews', { replace: true })
            }}
          >
            清空筛选
          </button>
          {invalid && <p role="alert">起始日不能晚于截止日（北京时间）</p>}
        </div>
      )}
      <div className="review-grid">
        <section className="card queue">
          <div className="apart">
            <h2>审批队列</h2>
            <span className="badge gray">{list.data?.total ?? 0}</span>
          </div>
          {!invalid && !list.data && <QueryState query={list} />}
          {list.data?.items.map((a) => (
            <Link
              to={'/reviews/' + a.approvalId + '?' + params.toString()}
              className={id === a.approvalId ? 'picked' : ''}
              key={a.approvalId}
            >
              <div className="apart">
                <strong>{a.title}</strong>
                <Badge status={a.status} />
              </div>
              <small>{tasks.data?.items.find((t) => t.taskId === a.taskId)?.name ?? a.taskId}</small>
              <small className="apart">
                <span>
                  {a.approvalId} · {a.initiator}
                </span>
                <span className={a.status === 'pending' ? 'warning' : ''}>
                  {a.status === 'pending'
                    ? formatTime(a.expiresAt).slice(-8, -3) + ' 截止'
                    : formatTime(a.createdAt).slice(0, -3)}
                </span>
              </small>
            </Link>
          ))}
          {list.data?.total === 0 && <p className="state">暂无匹配记录</p>}
          {!mockMode && list.data && pager.controls(list.data.nextCursor)}
        </section>
        {id ? (
          <ReviewDetail key={id} id={id} onConfirm={() => remember(id)} />
        ) : (
          <div className="state card">请从队列选择一条请求</div>
        )}
      </div>
    </div>
  )
}
