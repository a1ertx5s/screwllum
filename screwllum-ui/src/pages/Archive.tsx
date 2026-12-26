import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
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
import { api, unwrap, type S } from '../api/client'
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
const fileFilters = { '': '全部证据', linked: '关联发现', starred: '已收藏' }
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
    linked: filter === 'linked' || undefined,
    starred: filter === 'starred' || undefined,
    nodeId: m.value('nodeId') || undefined,
    findingId: m.value('findingId').trim() || undefined,
  }
  const totals = useQuery({
    queryKey: ['evidence-list', { taskId }],
    queryFn: () => unwrap(api.GET('/evidence', { params: { query: { taskId, limit: 100 } } })),
  })
  const all = totals.data?.items ?? []
  const list = useQuery({
    queryKey: ['evidence-list', query],
    queryFn: ({ signal }) =>
      unwrap(api.GET('/evidence', { params: { query: { ...query, limit: 100 } }, signal })),
  })
  const { items, footer } = m.slice(list.data?.items ?? [], grid ? 9 : 8)
  const download = (
    <DownloadButton
      label="导出清单"
      name="evidence.json"
      get={() => unwrap(api.GET('/evidence/export', { params: { query }, parseAs: 'blob' }))}
    />
  )
  return (
    <div className="catalog stack">
      {!taskId && (
        <>
          <Header title="证据库" subtitle="查看脱敏归档，追溯采集节点与关联发现。">
            {download}
          </Header>
          <div className="type-meters">
            {keys(fileTypes).map((k) => {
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
                    <b>{all.filter((e) => e.type === k).length}</b>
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
            counts={{
              '': all.length,
              linked: all.filter((e) => e.findingIds.length).length,
              starred: all.filter((e) => e.starred).length,
            }}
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
                <select value={m.value('nodeId')} onChange={(e) => m.change('nodeId', e.target.value)}>
                  <option value="">全部节点</option>
                  {Array.from(new Map(all.map((e) => [e.nodeId, e.source]))).map(([id, name]) => (
                    <option value={id} key={id}>
                      {name}
                    </option>
                  ))}
                </select>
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
        {!list.data ? (
          <QueryState query={list} />
        ) : !items.length ? (
          <Empty model={m} />
        ) : (
          <>
            <div
              key={grid ? 'cards' : 'list'}
              className={'catalog-list files-list pane-enter ' + (grid ? 'file-grid' : '')}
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
  const totals = useQuery({
    queryKey: ['finding-list', { taskId }],
    queryFn: () => unwrap(api.GET('/findings', { params: { query: { taskId, limit: 100 } } })),
  })
  const all = totals.data?.items ?? []
  const list = useQuery({
    queryKey: ['finding-list', query],
    queryFn: ({ signal }) =>
      unwrap(api.GET('/findings', { params: { query: { ...query, limit: 100 } }, signal })),
  })
  const { items, footer } = m.slice(list.data?.items ?? [])
  const choices = { '': '全部等级', ...risks }
  const tabs = { '': '全部发现', ...verdicts }
  const download = (
    <DownloadButton
      label="导出发现"
      name="findings.json"
      get={() => unwrap(api.GET('/findings/export', { params: { query }, parseAs: 'blob' }))}
    />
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
              const n = k ? (totals.data?.counts[k] ?? 0) : all.length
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
                      style={{ width: (all.length ? (n * 100) / all.length : 0) + '%' }}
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
            counts={Object.fromEntries(
              keys(tabs).map((k) => [k, k ? all.filter((f) => f.status === k).length : all.length]),
            )}
          />
          {taskId && download}
        </div>
        <Filters
          model={m}
          placeholder="搜索发现、证据编号或任务"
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
        {!list.data ? (
          <QueryState query={list} />
        ) : !items.length ? (
          <Empty model={m} />
        ) : (
          <>
            <div className="catalog-list findings-list">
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
