import { syncApproval } from '../api/businessEvents'
import { useStream } from '../api/events'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useEffect, useState } from 'react'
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
  X,
} from 'lucide-react'
import {
  api,
  cache,
  unwrap,
  versionHeaders,
  useTasks,
  useSession,
  mockMode,
  type S,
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
function Countdown({ approval: a, received }: { approval: S['Approval']; received: number }) {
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
    queryFn: () => unwrap(api.GET('/approvals/{approvalId}', { params: { path: { approvalId: id } } })),
  })
  const a = info.data
  const thread = useLocation().state?.thread
  const session = useSession(a?.sessionId ?? '')
  const [decision, setDecision] = useState<S['Decision']['decision']>()
  const [scenario, setScenario] = useState('')
  const key = 'approval.' + id
  const [note, edit] = useState(() => readLocal(key, ''))
  const [notice, show] = useState('')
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
        api.POST('/approvals/{approvalId}/decision', {
          params: { path: { approvalId: id }, header: versionHeaders(a!.version) },
          headers: simulation(scenario),
          body: { decision: decision!, note: note.trim() || undefined },
        }),
      ),
    onSuccess: (result) => {
      setDecision(undefined)
      if (useStream.getState().status !== 'online') void syncApproval(result)
      else cache.setQueryData(['approval', id], result)
      writeLocal(key, null)
      show('决定已提交。')
    },
    onError: (error) => {
      setDecision(undefined)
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
            to={'/access/' + a.engagementId + '?version=' + a.engagementVersion}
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
                  disabled={save.isPending}
                  onClick={() => {
                    onConfirm()
                    setScenario('')
                    show('')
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
              {a.result.actor ?? (a.result.source === 'timeout' ? '系统到期关闭' : '任务结束撤回')}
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
      {decision && status === 'pending' && (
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
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [processed, remember] = useState<string>()
  const status = (params.get('status') ?? '') as State | ''
  const search = params.get('query') ?? ''
  const query = { status: status || undefined, query: search.trim() || undefined }
  const list = useQuery({
    queryKey: ['approvals', query],
    queryFn: ({ signal }) =>
      unwrap(api.GET('/approvals', { params: { query: { ...query, limit: 100 } }, signal })),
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
    navigate({ pathname: '/reviews', search: next.toString() }, { replace: true })
  }

  return (
    <div className="stack reviews-page">
      <div className="apart wrap">
        <div>
          <h1>审批中心</h1>
          <small>按截止时间处理待办，核对任务范围与决定记录。</small>
        </div>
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
      <div className="review-grid">
        <section className="card queue">
          <div className="apart">
            <h2>审批队列</h2>
            <span className="badge gray">{list.data?.total ?? 0}</span>
          </div>
          {!list.data && <QueryState query={list} />}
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
