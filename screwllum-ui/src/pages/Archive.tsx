import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useState } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import {
  Braces,
  Check,
  ChevronRight,
  Database,
  FileText,
  Layers,
  LayoutGrid,
  List,
  ScrollText,
} from 'lucide-react'
import { downloadFile } from '../api/results'
import { useCursor } from '../components/ui/Pager'
import { api, cache, web, mockMode, unwrap, type S } from '../api/client'
import {
  Empty,
  Header,
  Filters,
  Tabs,
  TasksFilter,
  TaskLink,
  Timestamp,
  useCatalog,
  DownloadButton,
} from '../components/Catalog'
import {
  Bookmark,
  EvidenceDialog,
  fileTypes,
  FindingDialog,
  Risk,
  riskTones,
  verdicts,
  VerdictTag,
} from '../components/ArchiveDetails'
import { QueryState } from '../components/ui/common'
import { sizeText } from '../components/Attachments'
import { risks } from './Dashboard'

type FileType = S['Evidence']['type']
const icons = { snapshot: Layers, document: FileText, log: ScrollText, structured: Braces }
const colors = { snapshot: 'blue', document: 'green', log: 'purple', structured: 'orange' }
const fileStates = { ready: '可预览', unsupported: '无法预览', missing: '已移除', expired: '来源失效' }
const fileFilters: Record<string, string> = mockMode
  ? { '': '全部证据', linked: '关联发现', starred: '已收藏' }
  : { '': '全部证据', linked: '关联发现', unlinked: '未关联' }
function Refresh({ name }: { name: string }) {
  return (
    <button className="btn" onClick={() => cache.invalidateQueries({ queryKey: [name] })}>
      刷新
    </button>
  )
}
function usePage<Q extends { from?: string; to?: string }>(query: Q, size: number) {
  const invalid = !mockMode && !!query.from && !!query.to && query.from > query.to
  const pager = useCursor(JSON.stringify([query, size]))
  return {
    invalid,
    options: { enabled: !invalid, ...(!mockMode && { staleTime: 0 }) },
    params: { query: { ...query, limit: mockMode ? 100 : size, cursor: pager.cursor } },
    footer: (data?: { total: number; nextCursor: string | null }) =>
      data && (
        <div className="catalog-foot apart">
          <small>共 {data.total} 条</small>
          {pager.controls(data.nextCursor)}
        </div>
      ),
  }
}
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[]
type Scope = { taskId?: string }
export function Library({ taskId }: Scope) {
  const m = useCatalog('library', taskId)
  const [related, show] = useState<string>()
  const type = (m.value('type') || undefined) as FileType | undefined
  const grid = m.value('view') === 'grid'
  const filter = m.value('filter')
  const query = {
    ...m.base,
    type,
    taskId: taskId || m.value('taskId') || undefined,
    linked: filter === 'linked' ? true : filter === 'unlinked' ? false : undefined,
    starred: mockMode
      ? filter === 'starred' || undefined
      : m.value('starred')
        ? m.value('starred') === 'true'
        : undefined,
    nodeId: m.value('nodeId') || undefined,
    findingId: m.value('findingId').trim() || undefined,
  }
  const size = grid ? 9 : 8
  const page = usePage(query, size)
  const totals = useQuery({
    enabled: mockMode,
    queryKey: ['evidence-list', { taskId }],
    queryFn: () => unwrap(api.GET('/evidence', { params: { query: { taskId, limit: 100 } } })),
  })
  const all = totals.data?.items ?? []
  // Read the server's total per type without downloading the entire archive.
  const meters = useQueries({
    queries:
      mockMode || taskId
        ? []
        : keys(fileTypes).map((type) => ({
            queryKey: ['evidence-list', { type, limit: 1 }],
            queryFn: ({ signal }: { signal: AbortSignal }) =>
              unwrap(web.GET('/evidence', { params: { query: { type, limit: 1 } }, signal })),
            staleTime: 0,
          })),
  })
  const list = useQuery({
    ...page.options,
    queryKey: ['evidence-list', page.params.query],
    queryFn: ({ signal }) => unwrap(web.GET('/evidence', { params: page.params, signal })),
  })
  const { items, footer } = mockMode
    ? m.slice(list.data?.items ?? [], size)
    : { items: list.data?.items ?? [], footer: page.footer(list.data) }
  const download = (
    <div className="row wrap">
      {!mockMode && <Refresh name="evidence-list" />}
      <DownloadButton
        label="导出清单"
        name="evidence.json"
        disabled={page.invalid}
        get={() => downloadFile(web.GET('/evidence/export', { params: { query }, parseAs: 'blob' }))}
      />
    </div>
  )
  return (
    <div className="catalog stack">
      {!taskId && (
        <>
          <Header title="证据库" subtitle="查看归档文件，追溯采集节点与关联发现。">
            {download}
          </Header>
          <div className="type-meters">
            {keys(fileTypes).map((k, i) => {
              const Icon = icons[k]
              return (
                <button
                  className="card"
                  aria-pressed={k === type}
                  key={k}
                  onClick={() => m.change('type', k === type ? '' : k)}
                >
                  <span className={'tile ' + colors[k]}>
                    <Icon />
                  </span>
                  <span>
                    {fileTypes[k]}
                    <b>
                      {mockMode
                        ? all.filter((e) => e.type === k).length
                        : (meters[i]?.data?.total ?? '—')}
                    </b>
                  </span>
                </button>
              )
            })}
          </div>
        </>
      )}
      <section className="card catalog-box">
        <div className="catalog-tabs apart wrap">
          <Tabs
            model={m}
            field="filter"
            choices={fileFilters}
            counts={
              mockMode
                ? {
                    '': all.length,
                    linked: all.filter((e) => e.findingIds.length).length,
                    starred: all.filter((e) => e.starred).length,
                  }
                : undefined
            }
          />
          <div className="row">
            {taskId && download}
            <SwitchGroup className="view-switch row">
              <button
                className="icon"
                aria-label="列表视图"
                aria-pressed={!grid}
                onClick={() => m.change('view', '')}
              >
                <List />
              </button>
              <button
                className="icon"
                aria-label="卡片视图"
                aria-pressed={grid}
                onClick={() => m.change('view', 'grid')}
              >
                <LayoutGrid />
              </button>
            </SwitchGroup>
          </div>
        </div>
        <Filters
          model={m}
          placeholder="搜索证据编号、名称或来源"
          extra={
            <>
              <label>
                来源节点
                {!mockMode ? (
                  <input
                    className="field"
                    placeholder="节点编号"
                    maxLength={128}
                    value={m.value('nodeId')}
                    onChange={(e) => m.change('nodeId', e.target.value.trim())}
                  />
                ) : (
                  <select value={m.value('nodeId')} onChange={(e) => m.change('nodeId', e.target.value)}>
                    <option value="">全部节点</option>
                    {Array.from(new Map(all.map((e) => [e.nodeId, e.source]))).map(([id, name]) => (
                      <option value={id} key={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <label>
                发现编号
                <input
                  className="field"
                  maxLength={128}
                  value={m.value('findingId')}
                  onChange={(e) => m.change('findingId', e.target.value.trim())}
                />
              </label>
            </>
          }
        >
          <TasksFilter model={m} />
          {!mockMode && (
            <select
              aria-label="收藏状态"
              value={m.value('starred')}
              onChange={(e) => m.change('starred', e.target.value)}
            >
              <option value="">全部收藏状态</option>
              <option value="true">已收藏</option>
              <option value="false">未收藏</option>
            </select>
          )}
          <select
            aria-label="证据类型"
            value={type ?? ''}
            onChange={(e) => m.change('type', e.target.value)}
          >
            <option value="">全部类型</option>
            {keys(fileTypes).map((k) => (
              <option key={k} value={k}>
                {fileTypes[k]}
              </option>
            ))}
          </select>
        </Filters>
        {page.invalid ? null : !list.data ? (
          <QueryState query={list} />
        ) : !items.length ? (
          <>
            <Empty model={m} />
            {!mockMode && footer}
          </>
        ) : (
          <>
            <div
              key={grid ? 'cards' : 'list'}
              className={
                'catalog-list files-list pane-enter ' +
                (mockMode ? '' : 'live-files ') +
                (grid ? 'file-grid' : '')
              }
            >
              {!grid && (
                <div className="catalog-row col-head">
                  <span>证据名称</span>
                  <span>关联任务</span>
                  <span>采集来源</span>
                  <span>关联发现</span>
                  <span>文件大小</span>
                  <span>收藏</span>
                </div>
              )}
              {items.map((e) => {
                const Icon = icons[e.type]
                return (
                  <article key={e.evidenceId} className="catalog-row record">
                    <button className="row catalog-title" onClick={() => m.open(e.evidenceId)}>
                      <span className={'tile ' + colors[e.type]}>
                        <Icon />
                      </span>
                      <span>
                        <strong>{e.title}</strong>
                        <small>
                          {e.evidenceId} · {fileTypes[e.type]}
                          {e.state !== 'ready' ? ' · ' + fileStates[e.state] : ''}
                        </small>
                      </span>
                    </button>
                    <TaskLink id={e.taskId} />
                    <div className="origin">
                      {e.source}
                      <small>
                        <Timestamp value={e.collectedAt} />
                      </small>
                    </div>
                    <div>
                      {e.findingIds.length ? (
                        e.findingIds.map((id) => (
                          <button className="link accent" key={id} onClick={() => show(id)}>
                            {id}
                            <ChevronRight />
                          </button>
                        ))
                      ) : (
                        <small>未关联</small>
                      )}
                    </div>
                    <small>{sizeText(e.file.bytes)}</small>
                    <Bookmark entry={e} />
                  </article>
                )
              })}
            </div>
            {footer}
          </>
        )}
      </section>
      {m.selected && <EvidenceDialog key={m.selected} id={m.selected} close={m.close} />}
      {related && <FindingDialog id={related} close={() => show(undefined)} />}
    </div>
  )
}

export function Issues({ taskId }: Scope) {
  const m = useCatalog('issues', taskId)
  const [proof, inspect] = useState<string>()
  const severity = (m.value('severity') || undefined) as S['Finding']['severity'] | undefined
  const status = (m.value('status') || undefined) as S['Finding']['status'] | undefined
  const query = {
    ...m.base,
    taskId: taskId || m.value('taskId') || undefined,
    severity,
    status,
    evidenceId: m.value('evidenceId').trim() || undefined,
  }
  const page = usePage(query, 8)
  const totals = useQuery({
    enabled: mockMode,
    queryKey: ['finding-list', { taskId }],
    queryFn: () => unwrap(api.GET('/findings', { params: { query: { taskId, limit: 100 } } })),
  })
  const all = totals.data?.items ?? []
  const list = useQuery({
    ...page.options,
    queryKey: ['finding-list', page.params.query],
    queryFn: ({ signal }) => unwrap(web.GET('/findings', { params: page.params, signal })),
  })
  const { items, footer } = mockMode
    ? m.slice(list.data?.items ?? [])
    : { items: list.data?.items ?? [], footer: page.footer(list.data) }
  const choices = { '': '全部等级', ...risks }
  const tabs = { '': '全部发现', ...verdicts }
  const counts = (mockMode ? totals.data : list.data)?.counts
  const total = counts ? Object.values(counts).reduce((sum, n) => sum + n, 0) : 0
  const download = (
    <div className="row wrap">
      {!mockMode && <Refresh name="finding-list" />}
      <DownloadButton
        label="导出发现"
        name="findings.json"
        disabled={page.invalid}
        get={() => downloadFile(web.GET('/findings/export', { params: { query }, parseAs: 'blob' }))}
      />
    </div>
  )
  return (
    <div className="catalog stack">
      {!taskId && (
        <>
          <Header title="安全发现" subtitle="核对支撑证据，记录人工复核结论与建议措施。">
            {download}
          </Header>
          <div className="risk-meters card">
            {keys(choices).map((k) => {
              const n = k ? (counts?.[k] ?? 0) : total
              return (
                <button
                  key={k}
                  aria-pressed={k === (severity ?? '')}
                  onClick={() => m.change('severity', k)}
                >
                  <span className="row">
                    <i className={'risk-dot ' + (k ? riskTones[k] : 'total')} />
                    {choices[k]}
                  </span>
                  <b>{n}</b>
                  <span className="risk-track">
                    <i
                      className={k ? riskTones[k] : 'total'}
                      style={{ width: (total ? (n * 100) / total : 0) + '%' }}
                    />
                  </span>
                </button>
              )
            })}
          </div>
        </>
      )}
      <section className="card catalog-box">
        <div className="catalog-tabs apart wrap">
          <Tabs
            model={m}
            field="status"
            choices={tabs}
            counts={
              mockMode
                ? Object.fromEntries(
                    keys(tabs).map((k) => [
                      k,
                      k ? all.filter((f) => f.status === k).length : all.length,
                    ]),
                  )
                : undefined
            }
          />
          {taskId && download}
        </div>
        <Filters
          model={m}
          placeholder={mockMode ? '搜索发现、证据编号或任务' : '搜索发现编号、标题或摘要'}
          extra={
            <label>
              证据编号
              <input
                className="field"
                value={m.value('evidenceId')}
                onChange={(e) => m.change('evidenceId', e.target.value.trim())}
                maxLength={128}
              />
            </label>
          }
        >
          <TasksFilter model={m} />
          <select
            aria-label="风险等级"
            value={severity ?? ''}
            onChange={(e) => m.change('severity', e.target.value)}
          >
            {keys(choices).map((k) => (
              <option key={k} value={k}>
                {choices[k]}
              </option>
            ))}
          </select>
        </Filters>
        {page.invalid ? null : !list.data ? (
          <QueryState query={list} />
        ) : !items.length ? (
          <>
            <Empty model={m} />
            {!mockMode && footer}
          </>
        ) : (
          <>
            <div
              className={
                mockMode ? 'catalog-list findings-list' : 'catalog-list findings-list live-findings'
              }
            >
              <div className="catalog-row col-head">
                <span>风险等级</span>
                <span>安全发现</span>
                <span>关联任务</span>
                <span>支撑证据</span>
                <span>验证状态</span>
                <span>操作</span>
              </div>
              {items.map((f) => (
                <article key={f.findingId} className="catalog-row record">
                  <Risk level={f.severity} />
                  <button className="catalog-title" onClick={() => m.open(f.findingId)}>
                    <strong>{f.title}</strong>
                    <small>
                      {f.findingId} · <Timestamp value={f.createdAt} />
                    </small>
                  </button>
                  <TaskLink id={f.taskId} />
                  <div>
                    {f.evidenceIds.map((id) => (
                      <button className="link evidence-link" key={id} onClick={() => inspect(id)}>
                        <Database />
                        {id}
                      </button>
                    ))}
                  </div>
                  <VerdictTag status={f.status} />
                  <button className="link accent" onClick={() => m.open(f.findingId)}>
                    {f.status === 'candidate' ? '去复核' : '详情'}
                    {f.status === 'candidate' ? <ChevronRight /> : <Check />}
                  </button>
                </article>
              ))}
            </div>
            {footer}
          </>
        )}
      </section>
      {m.selected && <FindingDialog key={m.selected} id={m.selected} close={m.close} />}
      {proof && <EvidenceDialog id={proof} close={() => inspect(undefined)} />}
    </div>
  )
}
