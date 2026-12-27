import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  History,
  Plus,
  ShieldCheck,
  ArrowUpRight,
  Pencil,
} from 'lucide-react'
import { useSubmissionKey } from '../api/creation'
import { choices } from '../api/paging'
import { cache, web, mockMode, unwrap, useOverview, versionHeaders, type S } from '../api/client'
import { Modal, QueryState, useNarrow } from '../components/ui/common'
import { Empty, Header, Filters, Tabs, TaskLink, Timestamp, useCatalog } from '../components/Catalog'

type Grant = S['Engagement']
type Input = S['EngagementInput']
const states = {
  active: '生效中',
  expiring: '即将到期',
  scheduled: '未生效',
  expired: '已过期',
  disabled: '已停用',
}
const tones = {
  active: 'green',
  expiring: 'orange',
  scheduled: 'purple',
  expired: 'gray',
  disabled: 'gray',
}
const policies = { read_only: '仅读取', confirm_write: '写入前需审批' }
const actions = { created: '登记', edited: '编辑', enabled: '恢复', disabled: '停用' }
const day = 86400000
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
function State({ grant: g }: { grant: Grant }) {
  return (
    <span className={'badge ' + tones[g.status]}>
      <i className="dot" />
      {states[g.status]}
    </span>
  )
}
function Timeline({ rows, today, open }: { rows: Grant[]; today: string; open: (id: string) => void }) {
  const narrow = useNarrow(),
    span = narrow ? 7 : 14
  const [weeks, shift] = useState(0)
  const first = Date.parse(today) + (7 * weeks - (narrow ? 3 : 6)) * day
  const days = Array.from({ length: span }, (_, i) => iso(first + i * day))
  return (
    <section className="card grant-calendar">
      <div className="apart wrap">
        <h2 className="row">
          <CalendarDays />
          授权时间线
        </h2>
        <div className="row">
          <small>
            {days[0]} — {days[span - 1].slice(5)}
          </small>
          <button className="icon" aria-label="上一周" onClick={() => shift(weeks - 1)}>
            <ChevronLeft />
          </button>
          <button className="btn" onClick={() => shift(0)}>
            今天
          </button>
          <button className="icon" aria-label="下一周" onClick={() => shift(weeks + 1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="cal-table">
        <div className="cal-line">
          <small>授权项目</small>
          <div className="cal-dates">
            {days.map((d) => (
              <small key={d} className={today === d ? 'today' : ''}>
                {d.slice(narrow ? 8 : 5).replace('-', '/')}
              </small>
            ))}
          </div>
        </div>
        {rows.map((g) => {
          const start = Math.max(0, (Date.parse(g.validFrom) - first) / day),
            end = Math.min(span, (Date.parse(g.validTo) - first) / day + 1)
          return (
            <button
              key={g.engagementId}
              className="cal-line"
              onClick={() => open(g.engagementId)}
              title={g.name + ' · ' + g.validFrom + ' 至 ' + g.validTo}
            >
              <strong className="truncate">{g.name}</strong>
              <span className="cal-track" style={{ backgroundSize: 100 / span + '% 100%' }}>
                {end > start && (
                  <i
                    className={tones[g.status]}
                    style={{
                      left: (100 * start) / span + '%',
                      width: (100 * (end - start)) / span + '%',
                    }}
                  />
                )}
                {days.includes(today) && (
                  <b style={{ left: (100 * (days.indexOf(today) + 0.5)) / span + '%' }} />
                )}
              </span>
            </button>
          )
        })}
        {!rows.length && <small className="state">所选条件下没有授权记录</small>}
      </div>
    </section>
  )
}
export function GrantEditor({
  original,
  close,
  done,
}: {
  original?: Grant
  close: () => void
  done: (g: Grant) => void
}) {
  const asOf = useOverview().data?.asOf
  const today = mockMode
    ? asOf?.slice(0, 10)
    : new Date(asOf ?? Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const submissionKey = useSubmissionKey()
  const [message, report] = useState('')
  const [baseVersion, accept] = useState(original?.version)
  const changed = original && baseVersion !== original.version
  const save = useMutation({
    mutationFn: (body: Input) =>
      original
        ? unwrap(
            web.PUT('/engagements/{engagementId}', {
              params: {
                path: { engagementId: original.engagementId },
                header: versionHeaders(original.version),
              },
              body,
            }),
          )
        : unwrap(web.POST('/engagements', { params: { header: submissionKey(body) }, body })),
    onSuccess: async (g) => {
      await cache.invalidateQueries()
      done(g)
    },
    onError: () => cache.invalidateQueries(),
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (changed) return
    const values = new FormData(e.currentTarget)
    const get = (key: string) => String(values.get(key) ?? '').trim()
    const { name, scope, owner, validFrom, validTo } = {
      name: get('name'),
      scope: get('scope'),
      owner: get('owner'),
      validFrom: get('validFrom'),
      validTo: get('validTo'),
    }
    const exclusions = [
      ...new Set(
        get('exclusions')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ]
    if (!name || !scope || !owner) return report('请填写名称、负责人和工作范围。')
    if (validFrom > validTo) return report('截止日不得早于起始日。')
    if (exclusions.some((s) => s.length > 200)) return report('每一条排除项最多 200 字。')
    report('')
    save.mutate({
      name,
      owner,
      scope,
      validFrom,
      validTo,
      exclusions,
      policy: get('policy') as Input['policy'],
      target: get('target') || undefined,
      note: get('note') || undefined,
    })
  }
  return (
    <Modal
      title={original ? '编辑授权' : '新建授权'}
      close={() => {
        if (!save.isPending) close()
      }}
    >
      <form className="stack catalog-dialog" onSubmit={submit}>
        <div className="fields-two">
          <label>
            授权名称
            <input
              name="name"
              className="field"
              required
              maxLength={80}
              defaultValue={original?.name}
              placeholder="项目或资料名称"
            />
          </label>
          <label>
            负责人
            <input
              name="owner"
              className="field"
              required
              maxLength={80}
              defaultValue={original?.owner}
              placeholder="团队或联系人"
            />
          </label>
        </div>
        <label>
          工作对象（选填）
          <input name="target" className="field" maxLength={500} defaultValue={original?.target} />
        </label>
        <label>
          工作范围
          <textarea
            name="scope"
            required
            maxLength={2000}
            rows={3}
            defaultValue={original?.scope}
            placeholder="明确允许处理的资料与操作边界"
          />
        </label>
        <label>
          排除项（每行一项）
          <textarea
            name="exclusions"
            defaultValue={original?.exclusions.join('\n')}
            rows={2}
            placeholder="例如未归档的原始文件"
          />
        </label>
        <div className="fields-two">
          <label>
            起始日
            <input
              name="validFrom"
              type="date"
              required
              className="field"
              defaultValue={original?.validFrom ?? today}
            />
          </label>
          <label>
            截止日
            <input
              name="validTo"
              type="date"
              required
              className="field"
              defaultValue={original?.validTo}
            />
          </label>
        </div>
        <label>
          操作策略
          <select name="policy" defaultValue={original?.policy ?? 'read_only'}>
            <option value="read_only">仅读取</option>
            <option value="confirm_write">写入前需审批</option>
          </select>
        </label>
        <label>
          授权说明（选填）
          <textarea name="note" rows={2} maxLength={500} defaultValue={original?.note} />
        </label>
        {changed && (
          <div className="stack">
            <p role="alert">编辑时授权已更新，保存前请核对其他人的变更。</p>
            <GrantHistory current={original} initial={baseVersion} />
            <button
              type="button"
              className="btn"
              onClick={() => {
                accept(original.version)
                save.reset()
              }}
            >
              已核对最新版本，继续编辑
            </button>
          </div>
        )}
        {original && (
          <small>基于 v{original.version} 保存新版本，已关联任务保留创建时的授权内容。</small>
        )}
        {(message || save.error) && <p role="alert">{message || save.error?.message}</p>}
        <div className="apart">
          <button type="button" className="btn" onClick={close} disabled={save.isPending}>
            取消
          </button>
          <button className="btn primary" disabled={changed || save.isPending}>
            {original ? '保存新版本' : '登记授权'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function GrantHistory({ current: g, initial }: { current: Grant; initial?: number }) {
  const [version, choose] = useState(initial)
  const engagementId = g.engagementId
  const history = useQuery({
    queryKey: ['grant-history', engagementId],
    queryFn: ({ signal }) =>
      choices((cursor) =>
        unwrap(
          web.GET('/engagements/{engagementId}/history', {
            params: { path: { engagementId }, query: { limit: 100, cursor } },
            signal,
          }),
        ),
      ),
  })
  if (!history.data) return <QueryState query={history} />
  const rows = history.data.items
  const old =
    rows.find((c) => c.snapshot.version === version && version !== g.version)?.snapshot ??
    rows.find((c) => c.snapshot.version !== g.version)?.snapshot
  const fields = (e: Grant) => [
    e.name,
    e.owner,
    e.target || '—',
    e.scope,
    e.exclusions.join('、') || '无',
    e.validFrom + ' 至 ' + e.validTo,
    policies[e.policy],
    e.note || '—',
    e.status === 'disabled' ? '已停用' : '已启用',
  ]
  const labels = [
    '授权名称',
    '负责人',
    '工作对象',
    '工作范围',
    '排除项',
    '有效期',
    '操作策略',
    '说明',
    '启用状态',
  ]
  return (
    <section className="history-box stack">
      <h3 className="row">
        <History />
        版本记录
      </h3>
      <div className="versions">
        {rows.map((c) => (
          <button
            key={c.snapshot.version}
            disabled={c.snapshot.version === g.version}
            aria-pressed={c.snapshot.version === old?.version}
            onClick={() => choose(c.snapshot.version)}
          >
            <strong>
              v{c.snapshot.version} · {actions[c.action]}
            </strong>
            <small>
              {c.actor} · <Timestamp value={c.occurredAt} />
            </small>
          </button>
        ))}
      </div>
      {old && (
        <div className="compare">
          <div>
            <b>对照字段</b>
            <b>v{old.version}</b>
            <b>当前 v{g.version}</b>
          </div>
          {fields(g).map((v, i) => (
            <div key={i} className={v === fields(old)[i] ? '' : 'changed'}>
              <small>{labels[i]}</small>
              <span>{fields(old)[i]}</span>
              <span>{v}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
function GrantDialog({ id, close, version }: { id: string; close: () => void; version?: number }) {
  const params = { path: { engagementId: id } }
  const info = useQuery({
    queryKey: ['grant', id],
    queryFn: () => unwrap(web.GET('/engagements/{engagementId}', { params })),
  })
  const [dialog, show] = useState<'edit' | 'toggle'>()
  const g = info.data
  const enable = g?.status === 'disabled'
  const word = enable ? '恢复' : '停用'
  const update = useMutation({
    mutationFn: () =>
      unwrap(
        web.PUT('/engagements/{engagementId}/enabled', {
          params: { ...params, header: versionHeaders(g!.version) },
          body: { enabled: enable },
        }),
      ),
    onSuccess: async () => {
      await cache.invalidateQueries()
      show(undefined)
    },
    onError: () => cache.invalidateQueries(),
  })
  return (
    <Modal title={'授权详情 · ' + id} close={close} wide>
      {g ? (
        <div className="catalog-dialog stack">
          <div className="apart wrap">
            <h2>
              {g.name} · v{g.version}
            </h2>
            <State grant={g} />
          </div>
          <div className="row wrap">
            {g.usable ? (
              <Link className="btn primary" to={'/tasks/new?engagementId=' + id}>
                <Plus />
                基于此授权新建任务
              </Link>
            ) : (
              <span className="warning">{g.reason}，不可用于新任务</span>
            )}
            <button className="btn" onClick={() => show('edit')}>
              <Pencil />
              编辑授权
            </button>
            <button
              className="btn"
              onClick={() => {
                update.reset()
                show('toggle')
              }}
            >
              {word}授权
            </button>
          </div>
          {version && version !== g.version ? (
            <p className="notice">来源记录使用 v{version}，下方可与当前版本对照。</p>
          ) : null}
          <div className="catalog-meta">
            <div>
              <small>负责人</small>
              {g.owner}
            </div>
            <div>
              <small>工作对象</small>
              {g.target || '未指定'}
            </div>
            <div>
              <small>有效期</small>
              {g.validFrom} 至 {g.validTo}
            </div>
            <div>
              <small>操作策略</small>
              {policies[g.policy]}
            </div>
            <div>
              <small>工作范围</small>
              {g.scope}
            </div>
            <div>
              <small>排除项</small>
              {g.exclusions.join('、') || '无'}
            </div>
          </div>
          {g.note && <p>{g.note}</p>}
          <section>
            <h3>关联任务 · {g.taskIds.length}</h3>
            {g.taskIds.map((t) => (
              <div key={t} className="apart catalog-reference">
                <TaskLink id={t} />
                <small>{t}</small>
              </div>
            ))}
          </section>
          <GrantHistory current={g} initial={version} />
          {dialog === 'edit' && (
            <GrantEditor original={g} close={() => show(undefined)} done={() => show(undefined)} />
          )}
          {dialog === 'toggle' && (
            <Modal title={'确认' + word + '授权'} close={() => show(undefined)}>
              <div className="stack">
                <strong>{g.name}</strong>
                <p>
                  {enable
                    ? '恢复后会按授权有效期重新判定能否新建任务。'
                    : '停用后不可用于新任务，已有任务的授权快照保持不变。'}
                </p>
                {update.error && <p role="alert">{update.error.message}</p>}
                <div className="apart">
                  <button className="btn" onClick={() => show(undefined)}>
                    取消
                  </button>
                  <button
                    className="btn primary"
                    disabled={update.isPending}
                    onClick={() => update.mutate()}
                  >
                    确认{word}
                  </button>
                </div>
              </div>
            </Modal>
          )}
        </div>
      ) : (
        <QueryState query={info} />
      )}
    </Modal>
  )
}
export function Access() {
  const m = useCatalog('access')
  const asOf = useOverview().data?.asOf
  const today = mockMode
    ? asOf?.slice(0, 10)
    : new Date(asOf ?? Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
  const query = {
    ...m.base,
    status: (m.value('status') || undefined) as Grant['status'] | undefined,
    limit: 100,
  }
  const invalid = !!query.from && !!query.to && query.from > query.to
  const list = useQuery({
    enabled: !invalid,
    queryKey: ['grants', query],
    queryFn: ({ signal }) =>
      choices((cursor) =>
        unwrap(web.GET('/engagements', { params: { query: { ...query, cursor } }, signal })),
      ),
  })
  const rows = list.data?.items ?? []
  const { items, footer } = m.slice(rows)
  return (
    <div className="stack catalog">
      <Header title="授权管理" subtitle="管理业务授权的有效期、工作范围和排除项。">
        <button className="btn primary" onClick={() => m.open('new')}>
          <Plus />
          新建授权
        </button>
      </Header>
      {today && <Timeline rows={rows} open={m.open} today={today} />}
      <section className="card catalog-box">
        <Tabs model={m} field="status" choices={{ '': '全部授权', ...states }} />
        <Filters model={m} placeholder="搜索授权名称、编号、对象或负责人" />
        {invalid ? (
          <p className="state">请选择有效的日期范围</p>
        ) : !list.data ? (
          <QueryState query={list} />
        ) : !rows.length ? (
          <Empty model={m} />
        ) : (
          <>
            <div className="catalog-list grants-list">
              <div className="catalog-row col-head">
                <span>授权项目</span>
                <span>负责人</span>
                <span>有效期</span>
                <span>操作策略</span>
                <span>关联任务</span>
                <span>状态</span>
                <span />
              </div>
              {items.map((g) => (
                <button
                  key={g.engagementId}
                  className="catalog-row record"
                  onClick={() => m.open(g.engagementId)}
                >
                  <span className="row">
                    <span className="tile blue">
                      <ShieldCheck />
                    </span>
                    <span>
                      <strong>{g.name}</strong>
                      <small>
                        {g.engagementId} · v{g.version}
                      </small>
                    </span>
                  </span>
                  <span>{g.owner}</span>
                  <span>
                    {g.validFrom} <small>至 {g.validTo}</small>
                  </span>
                  <span>{policies[g.policy]}</span>
                  <span>{g.taskIds.length} 个任务</span>
                  <State grant={g} />
                  <ArrowUpRight className="accent" />
                </button>
              ))}
            </div>
            {footer}
          </>
        )}
      </section>
      {m.selected === 'new' ? (
        <GrantEditor close={m.close} done={(g) => m.open(g.engagementId)} />
      ) : (
        m.selected && (
          <GrantDialog
            key={m.selected}
            id={m.selected}
            version={Number(m.value('version')) || undefined}
            close={m.close}
          />
        )
      )}
    </div>
  )
}
