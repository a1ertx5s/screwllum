import { refreshEvidence, syncFinding } from '../api/businessEvents'
import { useStream } from '../api/events'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Check, ChevronRight, FileText, History, Star, X } from 'lucide-react'
import { downloadFile, resultWrite } from '../api/results'
import { choices } from '../api/paging'
import { web, cache, unwrap, mockMode, ApiError, type S } from '../api/client'
import { simulation, readLocal, writeLocal, toggleId } from '../api/workspace'
import { TaskLink, Timestamp, DownloadButton } from './Catalog'
import { QueryState, Modal } from './ui/common'
import { sizeText } from './Attachments'
import { risks } from '../pages/Dashboard'

export const fileTypes = { snapshot: '快照', document: '文档', log: '日志', structured: '结构化数据' }
export const verdicts = { candidate: '待验证', verified: '已验证', rejected: '已驳回' }
export const riskTones = {
  critical: 'critical',
  high: 'red',
  medium: 'orange',
  low: 'blue',
  info: 'gray',
}
type Evidence = S['Evidence']
type Finding = S['Finding']
type Props = { id: string; close: () => void }
export function Risk({ level }: { level: Finding['severity'] }) {
  return (
    <span className={'badge ' + riskTones[level]}>
      <i className="dot" />
      {risks[level]}
    </span>
  )
}
export function VerdictTag({ status }: { status: Finding['status'] }) {
  return (
    <span className={'badge ' + { candidate: 'orange', verified: 'green', rejected: 'gray' }[status]}>
      {verdicts[status]}
    </span>
  )
}
export function Bookmark({ entry: e }: { entry: Evidence }) {
  const { evidenceId, taskId, version } = e
  const mark = useMutation({
    mutationFn: () => {
      const body = { starred: !e.starred }
      return resultWrite('bookmark.' + evidenceId, [version, body], (header) =>
        unwrap(
          web.PUT('/evidence/{evidenceId}/bookmark', {
            params: { path: { evidenceId }, header: { ...header, 'If-Match': '"' + version + '"' } },
            body,
            signal: mockMode ? undefined : AbortSignal.timeout(30000),
          }),
        ),
      )
    },
    onSuccess: (next) => {
      if (!mockMode)
        cache.setQueryData<Evidence>(['evidence', evidenceId], (current) =>
          current && current.version > next.version ? current : next,
        )
    },
    onSettled: () => refreshEvidence(taskId, [evidenceId]),
  })
  const label = e.starred ? '取消收藏' : '收藏证据'
  return (
    <div className="bookmark">
      <button
        className="icon"
        aria-label={label + ' ' + e.evidenceId}
        title={label}
        aria-pressed={e.starred}
        disabled={mark.isPending}
        onClick={() => mark.mutate()}
      >
        <Star fill={e.starred ? 'currentColor' : 'none'} />
      </button>
      {mark.error && (
        <small role="alert">
          {mark.error instanceof ApiError && mark.error.status === 412
            ? '收藏状态已变化，已请求最新记录。'
            : mark.error.message}
        </small>
      )}
    </div>
  )
}
export function EvidenceBody({
  entry: e,
  back,
  embedded,
}: {
  entry: Evidence
  back?: () => void
  embedded?: boolean
}) {
  const [mode, simulate] = useState('')
  const [finding, inspect] = useState<string>()
  const id = e.evidenceId
  const params = { path: { evidenceId: id } }
  const preview = useQuery({
    ...(!mockMode && { staleTime: 0 }),
    queryKey: ['evidence-preview', id, mode],
    queryFn: ({ signal }) =>
      unwrap(web.GET('/evidence/{evidenceId}/preview', { params, headers: simulation(mode), signal })),
  })
  const data = preview.data
  const ready = data?.state === 'ready' && !preview.error
  return (
    <div className="stack catalog-dialog">
      <div className="apart wrap">
        <div className="row">
          <span className="tile blue">
            <FileText />
          </span>
          <div>
            <h2>{e.title}</h2>
            <small>
              {fileTypes[e.type]} · {e.file.name} · {sizeText(e.file.bytes)}
            </small>
          </div>
        </div>
        <div className="row">
          {!embedded && <Bookmark entry={e} />}
          {(ready || !mockMode) && (
            <Link className="btn" to={'/wiki/new?evidenceId=' + e.evidenceId}>
              整理为知识
            </Link>
          )}
          {e.downloadable &&
            (mockMode ? ready : data?.state !== 'missing' && data?.state !== 'expired') && (
              <DownloadButton
                label="下载归档副本"
                name={e.file.name}
                get={() =>
                  downloadFile(web.GET('/evidence/{evidenceId}/file', { params, parseAs: 'blob' }))
                }
              />
            )}
        </div>
      </div>
      <div className="catalog-meta">
        <div>
          <small>关联任务</small>
          <TaskLink id={e.taskId} />
        </div>
        <div>
          <small>采集来源</small>
          {e.source} · <Timestamp value={e.collectedAt} />
        </div>
        <div className="hash-value">
          <small>SHA-256 · {e.file.bytes} 字节</small>
          <code>{e.file.sha256}</code>
        </div>
      </div>
      <div className="apart wrap">
        <h3>{mockMode ? '脱敏预览' : '文件预览'}</h3>
        {mockMode && e.state === 'ready' && (
          <label className="row preview-mode">
            本地预览情景
            <select
              aria-label="本地预览情景"
              value={mode}
              onChange={(evt) => simulate(evt.target.value)}
            >
              <option value="">正常</option>
              <option value="hidden">正文不可见</option>
              <option value="expired">来源失效</option>
              <option value="unsupported">无法预览</option>
            </select>
          </label>
        )}
      </div>
      {ready ? (
        <>
          <pre className="preview archive-text">{data.text}</pre>
          {data.truncated && <small>仅展示部分内容</small>}
        </>
      ) : preview.error || data ? (
        <p className="notice" role="status">
          {preview.error?.message ?? data?.reason ?? '此记录暂无预览。'}
        </p>
      ) : (
        <QueryState query={preview} />
      )}
      <section>
        <h3>关联发现 · {e.findingIds.length}</h3>
        {e.findingIds.map((fid) =>
          back ? (
            <small className="catalog-reference" key={fid}>
              {fid}
            </small>
          ) : (
            <button key={fid} className="list-row" onClick={() => inspect(fid)}>
              <strong>{fid} · 查看发现与复核记录</strong>
              <ChevronRight />
            </button>
          ),
        )}
      </section>
      {back && (
        <button className="btn" onClick={back}>
          返回发现
        </button>
      )}
      {finding && <FindingDialog id={finding} close={() => inspect(undefined)} />}
    </div>
  )
}
export function EvidenceDialog({ id, close, fromFinding }: { fromFinding?: boolean } & Props) {
  const info = useQuery({
    ...(!mockMode && { staleTime: 0 }),
    queryKey: ['evidence', id],
    queryFn: () => unwrap(web.GET('/evidence/{evidenceId}', { params: { path: { evidenceId: id } } })),
  })
  return (
    <Modal wide title={'证据详情 · ' + id} close={close}>
      {info.data ? (
        <EvidenceBody entry={info.data} back={fromFinding ? close : undefined} />
      ) : (
        <QueryState query={info} />
      )}
    </Modal>
  )
}

function ReviewEditor({
  entry: f,
  files,
  inspect,
  notice,
}: {
  entry: Finding
  files: Evidence[]
  inspect: (id: string) => void
  notice: (message: string) => void
}) {
  const key = (mockMode ? 'finding.' : 'live-finding.') + f.findingId
  const [draft, set] = useState(() => readLocal(key, { note: '', evidenceIds: f.evidenceIds }))
  const [confirmation, confirm] = useState<{ status: S['Verdict']['status']; version: number }>()
  const decision = confirmation?.status
  const [scenario, simulate] = useState('')
  const usable = files.filter((e) => !mockMode || e.state === 'ready')
  const chosen = draft.evidenceIds
  function update(next: typeof draft) {
    set(next)
    writeLocal(key, next)
  }
  const valid =
    draft.note.trim() &&
    draft.note.trim().length <= 500 &&
    chosen.length &&
    new Set(chosen).size === chosen.length &&
    chosen.every((id) => usable.some((e) => e.evidenceId === id))
  const save = useMutation({
    mutationFn: () => {
      const body = { status: decision!, note: draft.note.trim(), evidenceIds: chosen }
      const version = confirmation!.version
      return resultWrite('review.' + f.findingId, [version, body], (header) =>
        unwrap(
          web.POST('/findings/{findingId}/reviews', {
            params: {
              path: { findingId: f.findingId },
              header: { ...header, 'If-Match': '"' + version + '"' },
            },
            headers: simulation(scenario),
            signal: mockMode ? undefined : AbortSignal.timeout(30000),
            body,
          }),
        ),
      )
    },
    onSuccess: (result) => {
      writeLocal(key, null)
      if (!mockMode) {
        confirm(undefined)
        notice('复核已提交，已更新发现与报告状态。')
        return syncFinding(result)
      }
      notice('复核已提交，待办和报告状态已同步。')
      if (useStream.getState().status !== 'online') void syncFinding(result)
      else cache.setQueryData(['finding', f.findingId], result)
    },
    onError: (error) => {
      confirm(undefined)
      if (
        !mockMode &&
        error instanceof ApiError &&
        ['STATE_CHANGED', 'VERSION_CONFLICT'].includes(error.problem.code)
      ) {
        notice('复核状态或版本已变化，已重新请求最新记录。请核对结论。')
      } else notice(error.message)
    },
    onSettled: (_, error) => {
      if (error) {
        if (!mockMode) {
          void cache.invalidateQueries({ queryKey: ['taskRecords', f.taskId, 'issues'] })
          void cache.invalidateQueries({ queryKey: ['finding-list'] })
          void cache.invalidateQueries({ queryKey: ['reports'] })
          void cache.invalidateQueries({ queryKey: ['evidence-options', f.taskId] })
        }
        return cache.invalidateQueries({ queryKey: ['finding', f.findingId] })
      }
    },
  })
  function open(d: S['Verdict']['status']) {
    simulate('')
    confirm({ status: d, version: f.version })
  }
  return (
    <section className="stack review-editor">
      <div className="apart wrap">
        <h3>人工复核</h3>
        <small>草稿按发现暂存，提交前可回查证据</small>
      </div>
      <label>
        复核依据 · 已选 {chosen.length} 份
        <select
          aria-label="补充同任务证据"
          value=""
          onChange={(e) => update({ ...draft, evidenceIds: [...chosen, e.target.value] })}
        >
          <option value="" disabled>
            补充同任务证据…
          </option>
          {usable
            .filter((e) => !chosen.includes(e.evidenceId))
            .map((e) => (
              <option key={e.evidenceId} value={e.evidenceId}>
                {e.evidenceId} · {e.title}
              </option>
            ))}
        </select>
      </label>
      <div className="row wrap">
        {chosen.map((id) => (
          <div className="row proof-chip" key={id}>
            <button className="link" onClick={() => inspect(id)}>
              {id}
              {!usable.some((e) => e.evidenceId === id) ? ' · 不可用' : ''}
            </button>
            <button
              aria-label={'移除 ' + id}
              onClick={() => update({ ...draft, evidenceIds: toggleId(chosen, id) })}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
      {!chosen.length && <small role="alert">请选择至少一份同任务的可用证据。</small>}
      <label>
        复核说明
        <textarea
          aria-label="复核说明"
          value={draft.note}
          onChange={(e) => update({ ...draft, note: e.target.value })}
          required
          maxLength={500}
          rows={4}
          placeholder="说明证据与结论之间的关系，记录适用范围…"
        />
      </label>
      <div className="apart wrap">
        <small>{draft.note.length} / 500</small>
        <div className="row">
          <button
            className="btn danger"
            disabled={!valid || save.isPending}
            onClick={() => open('rejected')}
          >
            <X />
            驳回
          </button>
          <button
            className="btn primary"
            disabled={!valid || save.isPending}
            onClick={() => open('verified')}
          >
            <Check />
            验证通过
          </button>
        </div>
      </div>
      {decision && (
        <Modal
          title="确认复核结论"
          close={() => {
            if (!save.isPending) confirm(undefined)
          }}
        >
          <div className="stack catalog-dialog">
            <strong>
              {f.findingId} · {f.title}
            </strong>
            <p>将记录为「{verdicts[decision]}」，提交后不能重复复核。已生成的报告会标记为待更新。</p>
            <small>依据　{chosen.join('、')}</small>
            <p className="preview">{draft.note}</p>
            {mockMode && (
              <label>
                本地演示情景
                <select value={scenario} onChange={(e) => simulate(e.target.value)}>
                  <option value="">正常提交</option>
                  <option value="concurrent">他人已先复核</option>
                </select>
              </label>
            )}
            <div className="apart">
              <button className="btn" disabled={save.isPending} onClick={() => confirm(undefined)}>
                返回修改
              </button>
              <button className="btn primary" disabled={save.isPending} onClick={() => save.mutate()}>
                确认{decision === 'verified' ? '验证' : '驳回'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}

export function FindingBody({ entry: f }: { entry: Finding }) {
  const [proof, inspect] = useState<string>()
  const [message, notice] = useState('')
  const evidence = useQuery({
    queryKey: ['evidence-options', f.taskId],
    ...(!mockMode && { staleTime: 0 }),
    queryFn: ({ signal }) =>
      choices((cursor) =>
        unwrap(
          web.GET('/evidence', { params: { query: { taskId: f.taskId, limit: 100, cursor } }, signal }),
        ),
      ),
  })
  const candidates = evidence.data?.items
  return (
    <div className="stack catalog-dialog">
      <div className="apart wrap">
        <h2>{f.title}</h2>
        <div className="row">
          <Risk level={f.severity} />
          <VerdictTag status={f.status} />
        </div>
      </div>
      <div className="row wrap muted">
        <TaskLink id={f.taskId} />
        <small>
          登记于 <Timestamp value={f.createdAt} /> · v{f.version}
        </small>
      </div>
      {message && (
        <p role="status" className="notice">
          {message}
        </p>
      )}
      <div className="finding-columns">
        <div className="stack">
          <section className="catalog-copy">
            <h3>发现说明</h3>
            <p>{f.summary}</p>
            <h3>建议措施</h3>
            <p>{f.advice}</p>
          </section>
          <section>
            <h3>支撑证据 · {f.evidenceIds.length}</h3>
            {f.evidenceIds.map((id) => {
              const e = candidates?.find((r) => r.evidenceId === id)
              return (
                <button className="list-row" key={id} onClick={() => inspect(id)}>
                  <span className="row">
                    <span className="tile blue">
                      <FileText />
                    </span>
                    <span>
                      <strong>{e?.title ?? '归档证据'}</strong>
                      <small>
                        {id} · {e?.source ?? '查看来源'}
                      </small>
                    </span>
                  </span>
                  <ChevronRight />
                </button>
              )
            })}
          </section>
        </div>
        {f.status === 'candidate' ? (
          candidates ? (
            <ReviewEditor entry={f} files={candidates} inspect={inspect} notice={notice} />
          ) : (
            <QueryState query={evidence} />
          )
        ) : (
          <section className="review-editor stack">
            <h3 className="row">
              <History />
              复核记录
            </h3>
            {f.history.map((v) => (
              <div key={v.version} className="stack history-note">
                <div className="apart">
                  <strong>{v.actor}</strong>
                  <VerdictTag status={v.status} />
                </div>
                <small>
                  <Timestamp value={v.reviewedAt} /> · v{v.version}
                </small>
                <p>{v.note}</p>
                <div className="row wrap">
                  {v.evidenceIds.map((id) => (
                    <button className="link accent" onClick={() => inspect(id)} key={id}>
                      {id}
                      <ArrowUpRight />
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <Link className="btn" to={'/wiki/new?findingId=' + f.findingId}>
              整理为知识
            </Link>
            {f.staleReportIds.length > 0 && (
              <Link className="notice row" to={'/reports/' + f.taskId}>
                报告待更新 · 查看报告索引
                <ArrowUpRight />
              </Link>
            )}
          </section>
        )}
      </div>
      {proof && <EvidenceDialog id={proof} close={() => inspect(undefined)} fromFinding />}
    </div>
  )
}
export function FindingRecord({ id }: { id: string }) {
  const info = useQuery({
    ...(!mockMode && { staleTime: 0 }),
    queryKey: ['finding', id],
    queryFn: () => unwrap(web.GET('/findings/{findingId}', { params: { path: { findingId: id } } })),
  })
  return info.data ? <FindingBody entry={info.data} /> : <QueryState query={info} />
}
export function FindingDialog({ id, close }: Props) {
  return (
    <Modal wide title={'安全发现 · ' + id} close={close}>
      <FindingRecord id={id} />
    </Modal>
  )
}
