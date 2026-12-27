import { syncJob } from '../api/businessEvents'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useState, useEffect } from 'react'
import { downloadFile, resultWrite } from '../api/results'
import { useCursor } from '../components/ui/Pager'
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArrowUpRight,
  ChevronRight,
  FileText,
  History,
  RefreshCw,
  Search,
  Files,
  CheckCircle2,
  Database,
} from 'lucide-react'
import { web, cache, unwrap, mockMode, type S } from '../api/client'
import { simulation } from '../api/workspace'
import { QueryState } from '../components/ui/common'
import { DownloadButton, Timestamp, Header } from '../components/Catalog'
import { EvidenceDialog, FindingDialog, Risk, verdicts } from '../components/ArchiveDetails'

type Head = S['ReportHead']
type Snapshot = S['ReportSnapshot']
function State({ head: h }: { head: Head }) {
  return h.stale ? (
    <span className="badge orange">待更新</span>
  ) : h.latestVersion ? (
    <span className="badge green">已生成</span>
  ) : (
    <span className="badge gray">未生成</span>
  )
}
export function Reports() {
  const { recordId } = useParams()
  const [params] = useSearchParams()
  const [query, search] = useState('')
  const [only, filter] = useState(false)
  const filters = mockMode ? {} : { query: query.trim() || undefined, stale: only || undefined }
  const pager = useCursor(JSON.stringify(filters))
  const searchParams = { ...filters, limit: mockMode ? 100 : 20, cursor: pager.cursor }
  const reports = useQuery({
    queryKey: mockMode ? ['reports'] : ['reports', searchParams],
    ...(!mockMode && { staleTime: 0 }),
    queryFn: ({ signal }) => unwrap(web.GET('/reports', { params: { query: searchParams }, signal })),
  })
  const items = reports.data?.items ?? []
  const shown = !mockMode
    ? items
    : items.filter(
        (h) =>
          (!only || h.stale) &&
          [h.taskName, h.taskId, h.reportId]
            .join(' ')
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      )
  const current = recordId ? items.find((h) => h.taskId === recordId) : shown[0]
  // Deep links must work even if the task is outside this page or filter.
  const direct = useQuery({
    queryKey: ['reports', { taskId: recordId }],
    enabled: !mockMode && !!recordId && !current && !!reports.data,
    staleTime: 0,
    queryFn: ({ signal }) =>
      unwrap(web.GET('/reports', { params: { query: { taskId: recordId, limit: 1 } }, signal })),
  })
  const selected =
    current ?? (recordId ? direct.data?.items.find((h) => h.taskId === recordId) : undefined)
  return (
    <div className="stack phase-final">
      <Header title="报告中心" subtitle="按任务回看报告快照，核对结论与归档证据。">
        <span className="row muted">
          <Files />
          {mockMode ? (
            <>
              {items.filter((h) => h.latestVersion).length} 份报告 ·{' '}
              {items.filter((h) => h.stale).length} 份待更新
            </>
          ) : (
            <>
              共 {reports.data?.total ?? '—'} 个任务
              <button className="btn" onClick={() => cache.invalidateQueries({ queryKey: ['reports'] })}>
                刷新
              </button>
            </>
          )}
        </span>
      </Header>
      <div className="report-layout">
        <aside className="card report-index">
          <div className="finder">
            <Search />
            <input
              placeholder="搜索任务或报告编号"
              value={query}
              maxLength={120}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <SwitchGroup>
            <button aria-pressed={!only} onClick={() => filter(false)}>
              全部任务
            </button>
            <button aria-pressed={only} onClick={() => filter(true)}>
              待更新
            </button>
          </SwitchGroup>
          <SwitchGroup as="nav" className="report-links" label="报告列表">
            {shown.map((h) => (
              <Link
                key={h.taskId}
                aria-current={selected?.taskId === h.taskId ? 'page' : undefined}
                to={'/reports/' + h.taskId}
              >
                <strong>{h.taskName}</strong>
                <small>{h.taskId}</small>
                <div className="apart">
                  <State head={h} />
                  <small>{h.latestVersion ? 'v' + h.latestVersion : '—'}</small>
                </div>
              </Link>
            ))}
            {!reports.data ? (
              <QueryState query={reports} />
            ) : (
              !shown.length && <p className="state">暂无匹配任务</p>
            )}
          </SwitchGroup>
          {!mockMode && reports.data && pager.controls(reports.data.nextCursor)}
        </aside>
        {selected ? (
          <Report key={selected.taskId} head={selected} initial={Number(params.get('version'))} />
        ) : !reports.data ? null : !mockMode && recordId && !direct.data ? (
          <QueryState query={direct} />
        ) : (
          <div className="card state">
            {recordId ? '任务不存在' : '请选择任务'}
            <Link className="link accent" to="/reports">
              返回报告中心
            </Link>
          </div>
        )}
      </div>
    </div>
  )
}

function Report({ head: h, initial }: { head: Head; initial: number }) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  function selectVersion(version?: string | number) {
    navigate(
      { pathname: '/reports/' + h.taskId, search: version ? '?version=' + version : '' },
      { replace: true },
    )
  }
  const [mode, setMode] = useState('')
  const taskId = h.taskId
  const jobId = h.jobId
  const job = useQuery<S['ReportJob']>({
    queryKey: ['report-job', jobId],
    enabled: !!jobId,
    refetchInterval: (q) =>
      !mockMode && !q.state.error && ['queued', 'running'].includes(q.state.data?.status ?? '')
        ? 800
        : false,
    ...(!mockMode && { staleTime: 0 }),
    queryFn: ({ signal }) =>
      unwrap(web.GET('/report-jobs/{jobId}', { params: { path: { jobId: jobId! } }, signal })),
  })
  useEffect(() => {
    if (mockMode || !job.data || job.data.taskId !== taskId) return
    if (job.data.status === 'succeeded' && job.data.version !== h.latestVersion) void syncJob(job.data)
  }, [job.data, taskId, h.latestVersion])
  const submit = useMutation({
    mutationFn: () =>
      resultWrite('report.' + taskId, jobId, (header) =>
        unwrap(
          web.POST('/tasks/{taskId}/reports', {
            params: { path: { taskId }, header },
            headers: simulation(mode),
            signal: mockMode ? undefined : AbortSignal.timeout(30000),
          }),
        ),
      ),
    onSuccess: (data) => {
      setMode('')
      return syncJob(data)
    },
    onError: () => cache.invalidateQueries({ queryKey: ['reports'] }),
  })
  const status = job.data?.status
  const waiting =
    submit.isPending || (!!jobId && !job.error && status !== 'failed' && status !== 'succeeded')
  const version = initial || h.latestVersion
  const reportId = h.reportId
  const snapshot = useQuery({
    queryKey: ['snapshot', reportId, version],
    enabled: !!version && !!reportId,
    queryFn: () =>
      unwrap(
        web.GET('/reports/{reportId}/versions/{version}', {
          params: { path: { reportId: reportId!, version: version! } },
        }),
      ),
  })
  const data = snapshot.data
  return (
    <div className="stack">
      <section className="card pad stack report-tools">
        <div className="apart wrap">
          <div className="row">
            <div className="tile blue">
              <FileText />
            </div>
            <div>
              <h2>{h.taskName}</h2>
              <Link className="link" to={'/tasks/' + taskId}>
                {taskId}
                <ArrowUpRight />
              </Link>
            </div>
          </div>
          <div className="row wrap">
            {mockMode && (
              <select
                aria-label="报告生成情景"
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                disabled={waiting}
              >
                <option value="">正常生成</option>
                <option value="fail">模拟生成失败</option>
              </select>
            )}
            <button
              className="btn primary"
              disabled={
                !h.canGenerate || waiting || !!job.error || (status === 'failed' && !job.data?.retryable)
              }
              onClick={() => {
                if (!initial && (h.latestVersion || !mockMode))
                  selectVersion(h.latestVersion ?? undefined)
                submit.mutate()
              }}
            >
              <RefreshCw className={waiting ? 'spinning' : ''} />
              {waiting
                ? '生成中…'
                : status === 'failed'
                  ? '重试生成'
                  : h.latestVersion
                    ? '更新报告'
                    : '生成报告'}
            </button>
          </div>
        </div>
        {!h.canGenerate && h.reason && h.latestVersion && <p className="notice">{h.reason}</p>}
        {h.stale && (
          <p className="record-info notice">
            报告待更新。任务或复核记录已变化，旧版报告保留原结论。请更新后再核对。
          </p>
        )}
        {data && h.latestVersion && version !== h.latestVersion && (
          <div className="saved apart wrap" role="status">
            <span>当前预览与导出均为 v{version}，已有新版本。</span>
            <button className="link accent" onClick={() => selectVersion()}>
              查看最新版本 v{h.latestVersion}
              <ChevronRight />
            </button>
          </div>
        )}
        {status === 'failed' && <p role="alert">{job.data?.reason}</p>}
        {waiting && (
          <p role="status" className="row report-job-state">
            <i className="dot accent" />
            {status === 'running' ? '正在生成' : '已排队'} · 正在准备新版本，离开后可返回核对进度。
          </p>
        )}
        {job.error && <QueryState query={job} />}
        {submit.error && <p role="alert">{submit.error.message}</p>}
        {!!h.latestVersion && (
          <div className="apart wrap">
            <label className="row">
              <History />
              <select
                aria-label="报告版本"
                value={version ?? ''}
                onChange={(e) => selectVersion(e.target.value)}
              >
                {Array.from({ length: h.latestVersion }, (_, index) => h.latestVersion! - index).map(
                  (v) => (
                    <option key={v} value={v}>
                      v{v}
                      {v === h.latestVersion ? ' · 最新' : ' · 历史'}
                    </option>
                  ),
                )}
              </select>
            </label>
            {data && (
              <div className="row wrap">
                {data.formats.map((format) => (
                  <DownloadButton
                    key={format}
                    label={format === 'md' ? '导出 Markdown' : '导出 JSON'}
                    name={data.reportId + '-v' + data.version + '.' + format}
                    get={() =>
                      downloadFile(
                        web.GET('/reports/{reportId}/versions/{version}/file', {
                          params: {
                            path: { reportId: data.reportId, version: data.version },
                            query: { format },
                          },
                          parseAs: 'blob',
                        }),
                      )
                    }
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </section>
      {!h.latestVersion ? (
        <section className="card state">
          <Files />
          <strong>尚未生成报告</strong>
          <p>{h.reason ?? '点击生成报告，保存当前任务的首个快照。'}</p>
        </section>
      ) : data ? (
        <Paper key={data.version} data={data} historical={data.version !== h.latestVersion} />
      ) : (
        <section className="card state">
          <QueryState query={snapshot} />
          {params.has('version') && (
            <button className="link accent" onClick={() => selectVersion()}>
              查看最新版本
            </button>
          )}
        </section>
      )}
    </div>
  )
}
function Paper({ data: s, historical }: { data: Snapshot; historical: boolean }) {
  const [finding, inspect] = useState<string>()
  const [evidence, preview] = useState<string>()
  const groups = ['verified', 'candidate', 'rejected'] as const
  return (
    <article className="card report-paper">
      <header>
        <div className="apart wrap">
          <span>{s.reportId}</span>
          <span className="badge blue">
            {historical ? '历史快照' : '报告快照'} · v{s.version}
          </span>
        </div>
        <h2>{s.task.name} · 评估报告</h2>
        <small>
          数据截至 <Timestamp value={s.asOf} />
          　·　{s.engagement.engagementId} v{s.engagement.version}　·　任务进度 {s.task.progress}%
        </small>
      </header>
      <div className="report-sections">
        {s.sections.map((x) => (
          <section key={x.title}>
            <h3>{x.title}</h3>
            <p>{x.body}</p>
          </section>
        ))}
        <div className="report-counts">
          {groups.map((status) => (
            <div key={status}>
              <span>{verdicts[status]}</span>
              <b>{s.findings.filter((f) => f.status === status).length}</b>
            </div>
          ))}
        </div>
        {groups.map((status) => {
          const rows = s.findings.filter((f) => f.status === status)
          return (
            <section key={status}>
              <h3>
                {verdicts[status]} · {rows.length}
              </h3>
              {!rows.length && <small>该版本没有此类发现</small>}
              {rows.map((f) => (
                <div key={f.findingId} className="paper-finding">
                  <div className="apart wrap">
                    <strong className="row">
                      <Risk level={f.severity} />
                      {f.title}
                    </strong>
                    <button className="link accent" onClick={() => inspect(f.findingId)}>
                      {f.findingId} · 查看当前记录
                      <ChevronRight />
                    </button>
                  </div>
                  <p>{f.summary}</p>
                  <p>建议　{f.advice}</p>
                  {f.history.map((v) => (
                    <div className="verdict-note" key={v.version}>
                      <CheckCircle2 />
                      {v.actor} · {v.note}
                    </div>
                  ))}
                  <div className="row wrap">
                    {f.evidenceIds.map((id) => (
                      <button className="link" key={id} onClick={() => preview(id)}>
                        <Database />
                        {id}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )
        })}
        <details>
          <summary>审批记录 · {s.approvals.length}</summary>
          {s.approvals.map((a) => (
            <Link key={a.approvalId} className="list-row" to={'/reviews/' + a.approvalId}>
              <span>
                {a.title}
                <small>
                  {a.approvalId} · {a.result?.note ?? a.result?.effect ?? '等待处理'}
                </small>
              </span>
              <ChevronRight />
            </Link>
          ))}
        </details>
        <details>
          <summary>证据索引 · {s.evidence.length}</summary>
          {s.evidence.map((e) => (
            <button key={e.evidenceId} className="list-row" onClick={() => preview(e.evidenceId)}>
              <span>
                {e.evidenceId} · {e.title}
                <small>
                  {e.source} · {e.file.sha256}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </details>
      </div>
      {finding && <FindingDialog id={finding} close={() => inspect(undefined)} />}
      {evidence && <EvidenceDialog id={evidence} close={() => preview(undefined)} />}
    </article>
  )
}
