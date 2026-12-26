import { kinds } from './taskKinds'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ChevronRight,
  ClipboardList,
  ShieldCheck,
  SlidersHorizontal,
  Paperclip,
} from 'lucide-react'
import { api, cache, ApiError, unwrap, mockMode, type S } from '../api/client'
import {
  readLocal,
  writeLocal,
  simulation,
  useRooms,
  useAttachments,
  useOptions,
} from '../api/workspace'
import { Modal, QueryState } from '../components/ui/common'
import { GrantEditor } from './Access'
import { AttachmentChoices } from '../components/Attachments'
import { ConfigEditor, ConfigSummary, overrides } from '../components/Config'

type Draft = {
  sessionId: string
  name: string
  objective: string
  kind: S['Task']['kind']
  sourceMessageId?: string
  attachmentIds: string[]
  engagementId: string
  custom: S['ConfigOverrides']
  pending?: S['NewTask']
}
export function NewTask() {
  const [params] = useSearchParams()
  const rooms = useRooms(),
    options = useOptions()
  const source = params.get('sourceMessageId'),
    id = params.get('sessionId') ?? ''
  const messages = useQuery({
    queryKey: ['messages', id, 'all'],
    enabled: !!source && !!id,
    queryFn: () =>
      unwrap(
        api.GET('/sessions/{sessionId}/messages', {
          params: { path: { sessionId: id }, query: { scope: 'all', limit: 100 } },
        }),
      ),
  })
  if (!options.data) return <QueryState query={options} />
  if (!rooms.data) return <QueryState query={rooms} />
  if (source && id && !messages.data) return <QueryState query={messages} />
  const origin = messages.data?.items.find((m) => m.messageId === source && m.role === 'user')
  const demo = params.has('demo')
  const key = 'new-task.' + params.toString()
  return (
    <Editor
      key={key}
      storageKey={key}
      options={options.data}
      rooms={rooms.data.items}
      source={origin}
      initial={{
        sessionId: id,
        kind: 'general',
        sourceMessageId: origin?.messageId,
        attachmentIds: origin?.attachmentIds ?? [],
        name: demo ? '归档资料复核' : '',
        objective: origin?.text.slice(0, 500) ?? (demo ? '整理已归档记录并核对审计摘要。' : ''),
        engagementId:
          params.get('engagementId') ??
          (demo
            ? options.data.engagements.find((e) => e.usable && e.snapshot.policy === 'confirm_write')
                ?.snapshot.engagementId
            : undefined) ??
          options.data.engagements.find((e) => e.usable)?.snapshot.engagementId ??
          '',
        custom: {},
      }}
      warning={
        source && !origin
          ? '找不到原消息，请重新填写目标。'
          : (origin?.text.length ?? 0) > 500
            ? '已带入原消息前 500 字，请核对目标。'
            : ''
      }
    />
  )
}

function Editor({
  storageKey,
  initial,
  options,
  rooms,
  source,
  warning,
}: {
  storageKey: string
  initial: Draft
  options: S['CreateOptions']
  rooms: S['Session'][]
  source?: S['Message']
  warning: string
}) {
  const navigate = useNavigate()
  const { state, search } = useLocation()
  const walkthrough = mockMode && new URLSearchParams(search).get('demo') === 'walkthrough'
  const [d, set] = useState(() => readLocal(storageKey, initial))
  const [confirm, review] = useState(!!d.pending)
  const [register, createGrant] = useState(false)
  const [cancel, ask] = useState(false)
  const [note, hint] = useState(warning)
  const [busy, working] = useState(false)
  const [scenario, simulate] = useState('')
  const [error, report] = useState('')
  const files = useAttachments(d.sessionId)
  const room = rooms.find((r) => r.sessionId === d.sessionId)
  const auth = options.engagements.find((e) => e.snapshot.engagementId === d.engagementId)
  const selected = files.data?.items.filter((f) => d.attachmentIds.includes(f.attachmentId)) ?? []
  const snapshot = auth?.snapshot
  function patch(p: Partial<Draft>) {
    const next = { ...d, ...p }
    set(next)
    writeLocal(storageKey, next)
    writeLocal('last-task-draft', storageKey)
    report('')
  }
  async function complete(result: S['TaskDetail']) {
    writeLocal(storageKey, null)
    await cache.invalidateQueries()
    navigate('/tasks/' + result.task.taskId, { replace: true, state })
  }
  async function check(request: S['NewTask']) {
    const data = await unwrap(
      api.GET('/task-requests/{clientRequestId}', {
        params: { path: { clientRequestId: request.clientRequestId } },
      }),
    )
    if (data.status === 'created' && data.result) return complete(data.result)
    if (data.status === 'not_created') {
      patch({ pending: undefined })
      report('已核对，本次任务未创建，可以重新提交。')
    } else report('请求仍在处理中，请稍后重新核对。')
  }
  async function submit() {
    if (busy) return
    working(true)
    report('')
    try {
      if (d.pending) {
        await check(d.pending)
        return
      }
      if (
        !snapshot ||
        !auth?.usable ||
        (!room && d.sessionId) ||
        selected.length !== d.attachmentIds.length
      ) {
        review(false)
        report('会话、授权或附件已变化，请重新选择。')
        return
      }
      const payload: S['NewTask'] = {
        clientRequestId: crypto.randomUUID(),
        sessionId: d.sessionId || null,
        sourceMessageId: d.sourceMessageId,
        attachmentIds: d.attachmentIds,
        name: d.name.trim(),
        objective: d.objective.trim(),
        kind: d.kind,
        engagementId: snapshot.engagementId,
        engagementVersion: snapshot.version,
        defaultsVersion: options.defaults.defaultsVersion,
        overrides: overrides(d.custom),
      }
      patch({ pending: payload })
      try {
        const result = await unwrap(
          api.POST('/tasks', {
            body: payload,
            headers: { ...simulation(scenario), ...(walkthrough ? { 'X-Demo-Walkthrough': '1' } : {}) },
          }),
        )
        await complete(result)
      } catch (e) {
        if (e instanceof ApiError && e.status < 500) {
          patch({ pending: undefined })
          review(false)
          report(e.message)
          await cache.invalidateQueries()
        } else report('未收到创建回执。请先核对结果，避免重复创建。')
      }
    } catch {
      report('无法核对创建结果，请稍后再次核对。')
    } finally {
      working(false)
      simulate('')
    }
  }
  useEffect(() => {
    if (d.pending) review(true)
  }, [d.pending])
  const back = () =>
    navigate(state?.taskList ?? (d.sessionId ? '/sessions/' + d.sessionId : '/tasks'), {
      replace: !!state?.taskList,
    })
  const form = (
    <div className="stack creation">
      <div className="apart wrap">
        <div>
          {!state?.taskList && <h1>新建任务</h1>}
          <small>
            {walkthrough
              ? '本地流程演示 · 创建后在详情页手动开始'
              : '创建后保留为未开始，确认开始后再进入执行。'}
          </small>
        </div>
        <div className="row steps">
          <span className="badge blue">1　任务配置</span>
          <ChevronRight />
          <span className={'badge ' + (confirm ? 'blue' : 'gray')}>2　核对创建</span>
        </div>
      </div>
      <form
        className="creation-grid"
        onSubmit={(e) => {
          e.preventDefault()
          if (!d.name.trim() || !d.objective.trim()) {
            report('请填写有效的名称和目标。')
            return
          }
          if (d.sessionId && !room) {
            report('所属会话已归档或不存在，请重新选择。')
            return
          }
          if (!auth?.usable) {
            report('请选择有效的业务授权。')
            return
          }
          if (selected.length !== d.attachmentIds.length) {
            report('附件已失效，请重新选择。')
            return
          }
          report('')
          review(true)
        }}
      >
        <div className="stack">
          <section className="card pad stack">
            <h2 className="row">
              <ClipboardList />
              任务信息
            </h2>
            <label>
              任务名称
              <input
                className="field"
                maxLength={60}
                required
                placeholder="为本次任务命名"
                value={d.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            <label>
              任务目标
              <textarea
                rows={4}
                maxLength={500}
                required
                placeholder="描述希望完成的工作"
                value={d.objective}
                onChange={(e) => patch({ objective: e.target.value })}
              />
            </label>
            <div className="apart">
              <small>
                {d.sourceMessageId ? '已从用户消息带入目标' : '填写内容自动保存在当前标签页'}
              </small>
              <small>{d.objective.length} / 500</small>
            </div>
            <div className="fields-two">
              <label>
                所属会话
                <select
                  value={d.sessionId}
                  onChange={(e) => {
                    patch({ sessionId: e.target.value, attachmentIds: [], sourceMessageId: undefined })
                    hint('已切换会话，原消息关联和已选附件已清空。')
                  }}
                >
                  <option value="">同时创建新会话</option>
                  {d.sessionId && !room && (
                    <option disabled value={d.sessionId}>
                      已归档或不可用，请重选
                    </option>
                  )}
                  {rooms.map((r) => (
                    <option key={r.sessionId} value={r.sessionId}>
                      {r.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                任务类型
                <select
                  value={d.kind}
                  onChange={(e) => patch({ kind: e.target.value as Draft['kind'] })}
                >
                  {options.kinds.map((k) => (
                    <option key={k} value={k}>
                      {kinds[k]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {note && <p className="notice">{note}</p>}
            {room && (
              <AttachmentChoices
                key={room.sessionId}
                sessionId={room.sessionId}
                value={d.attachmentIds}
                change={(attachmentIds) => patch({ attachmentIds })}
              />
            )}
          </section>
          <section className="card pad stack">
            <h2 className="row">
              <SlidersHorizontal />
              模型与预算
            </h2>
            <ConfigEditor options={options} value={d.custom} change={(custom) => patch({ custom })} />
          </section>
        </div>
        <aside className="stack">
          <section className="card pad stack">
            <h2 className="row">
              <ShieldCheck />
              业务授权
            </h2>
            <select
              aria-label="业务授权"
              value={d.engagementId}
              onChange={(e) => patch({ engagementId: e.target.value })}
            >
              {!auth && (
                <option value={d.engagementId} disabled>
                  请选择有效授权
                </option>
              )}
              {options.engagements.map(({ snapshot: s, usable, reason }) => (
                <option key={s.engagementId} value={s.engagementId} disabled={!usable}>
                  {s.name}
                  {!usable ? ' · ' + reason : ''}
                </option>
              ))}
            </select>
            {!auth?.usable && (
              <p className="notice">{auth?.reason ?? '没有选中可用授权'}，请切换或前往授权管理登记。</p>
            )}
            {snapshot && (
              <div className="stack text-sm">
                <p>{snapshot.scope}</p>
                <small>
                  {snapshot.engagementId} · v{snapshot.version}
                </small>
                <small>
                  {snapshot.validFrom} 至 {snapshot.validTo}
                </small>
                <small>排除项　{snapshot.exclusions.join('、') || '无'}</small>
                <span className="badge blue">
                  {snapshot.policy === 'read_only' ? '仅读取' : '写入前需审批'}
                </span>
              </div>
            )}
            <button type="button" className="link accent" onClick={() => createGrant(true)}>
              登记新授权
            </button>
            <Link to="/access" className="link">
              查看授权管理 <ChevronRight />
            </Link>
          </section>
          <section className="card pad stack">
            <h2>本次配置</h2>
            <ConfigSummary config={options.defaults} custom={d.custom} models={options.models} />
            <small className="row">
              <Paperclip />
              已选择 {d.attachmentIds.length} 份附件
            </small>
            {error && !confirm && <p role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}>
              核对并创建任务 <ChevronRight />
            </button>
            <button type="button" className="link" onClick={() => ask(true)}>
              <ArrowLeft />
              取消创建
            </button>
          </section>
        </aside>
      </form>
      {cancel && (
        <Modal title="离开新建任务？" close={() => ask(false)}>
          <div className="stack">
            <p>放弃填写会清除当前表单，已上传到会话的附件会保留。</p>
            <div className="row wrap">
              <button className="btn" onClick={() => ask(false)}>
                继续编辑
              </button>
              <button className="btn" onClick={back}>
                保留草稿
              </button>
              <button
                className="btn danger"
                onClick={() => {
                  writeLocal(storageKey, null)
                  back()
                }}
              >
                放弃填写
              </button>
            </div>
          </div>
        </Modal>
      )}
      {register && (
        <GrantEditor
          close={() => createGrant(false)}
          done={(g) => {
            patch({ engagementId: g.engagementId })
            createGrant(false)
          }}
        />
      )}
      {confirm && (
        <Modal
          title={d.pending ? '核对创建结果' : '确认创建任务'}
          close={() => {
            if (!busy) {
              if (d.pending) back()
              else review(false)
            }
          }}
        >
          <div className="stack">
            <div>
              <h2>{d.name}</h2>
              <p className="long-copy">{d.objective}</p>
            </div>
            <div className="config-summary">
              <div className="apart">
                <small>会话</small>
                {room?.title ?? '新会话'}
              </div>
              <div className="apart">
                <small>类型</small>
                {kinds[d.kind]}
              </div>
              <div className="apart">
                <small>授权</small>
                {snapshot?.name} · v{snapshot?.version}
              </div>
              {d.sourceMessageId && (
                <small>来源消息　{source?.text.slice(0, 70) ?? d.sourceMessageId}</small>
              )}
              {selected.map((f) => (
                <small key={f.attachmentId} className="row">
                  <Paperclip />
                  {f.file.name}
                </small>
              ))}
            </div>
            <ConfigSummary config={options.defaults} custom={d.custom} models={options.models} />
            {mockMode && !d.pending && (
              <label>
                本地演示情景
                <select value={scenario} onChange={(e) => simulate(e.target.value)}>
                  <option value="">正常创建</option>
                  <option value="miss">超时 · 未创建</option>
                  <option value="lost">已创建 · 回执丢失</option>
                  <option value="stale">授权已变化</option>
                  <option value="invalid">附件失效</option>
                </select>
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            {d.pending && <small>请求编号　{d.pending.clientRequestId}</small>}
            <div className="apart">
              <button className="btn" disabled={busy} onClick={d.pending ? back : () => review(false)}>
                {d.pending ? '稍后核对' : '返回修改'}
              </button>
              <button className="btn primary" disabled={busy} onClick={submit}>
                {busy ? '处理中…' : d.pending ? '核对创建结果' : '创建任务'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
  return state?.taskList ? (
    <Modal
      drawer
      title="新建任务"
      close={() => {
        if (!busy) ask(true)
      }}
    >
      {form}
    </Modal>
  ) : (
    form
  )
}
