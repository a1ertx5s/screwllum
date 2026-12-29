import { ModelConnection } from '../components/ModelConnection'
import { apiKeyError, emptyModel, hasCredential, protocols } from '../api/setup'
import { ApprovalMode } from '../components/ApprovalMode'
import { SwitchGroup } from '../components/ui/SwitchGroup'
import { useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useParams } from 'react-router-dom'
import {
  Settings2,
  Server,
  Plus,
  Pencil,
  Trash2,
  RotateCcw,
  Check,
  Box,
  Workflow,
  Bot,
  Split,
  Layers,
} from 'lucide-react'
import { downloadFile } from '../api/results'
import { requestId, ApiError, web, mockMode, cache, unwrap, versionHeaders, type S } from '../api/client'
import { useTodos, useSettings, useOptions } from '../api/workspace'
import { Header, DownloadButton, Timestamp, TaskLink } from '../components/Catalog'
import { Modal, QueryState } from '../components/ui/common'
import { sections, navigation } from './navigation'
import { ConfigSummary, roles, budgets } from '../components/Config'

type State = S['Settings']
type Provider = S['Provider']
type Slot = keyof S['Assignments']
type Change = S['ImpactInput']
type Props = { s: State; done: (v: State) => void }
const names = { shared: '统一模型', ...roles }
const icons = { shared: Layers, pi: Bot, planner: Workflow, worker: Box }
// Web allocations use provider/model keys, including replacement assignments.
function modelKey(providerId: string, modelId: string) {
  return mockMode ? modelId : providerId + '/' + modelId
}
const keys = <T extends object>(obj: T) => Object.keys(obj) as (keyof T)[]
export function Settings() {
  const { tab } = useParams()
  const current =
    tab === 'preferences' ? 'preferences' : (sections.find(([id]) => id === tab)?.[0] ?? 'models')
  const settings = useSettings()
  const [saved, notice] = useState<number>()
  if (!settings.data) return <QueryState query={settings} />

  const s = settings.data
  const done = (next: State) => {
    cache.setQueryData(['settings'], next)
    notice(next.version)
    void cache.invalidateQueries()
  }
  const Panel = {
    models: Allocation,
    providers: Providers,
    defaults: Limits,
    preferences: Preferences,
    notifications: Preferences,
    interface: Preferences,
    data: Data,
  }[current]
  return (
    <div className="stack phase-final">
      <Header title="系统设置" subtitle="配置模型服务、任务默认值与工作空间偏好。">
        <span className="row muted">
          <Settings2 />
          设置 v{s.version} · <Timestamp value={s.updatedAt} />
        </span>
      </Header>
      <ApprovalMode />
      <div className="settings-layout">
        <SwitchGroup as="nav" className="card settings-nav" label="设置分类">
          {sections.map(([id, label, Icon]) => (
            <Link
              key={id}
              to={'/settings/' + id}
              aria-current={id === current ? 'page' : undefined}
              className="row"
              onClick={() => notice(undefined)}
            >
              <Icon />
              {label}
            </Link>
          ))}
        </SwitchGroup>
        <div className="stack pane-enter" key={current}>
          {saved === s.version && (
            <p role="status" className="saved row">
              <Check />
              设置已保存 · v{s.version}
            </p>
          )}
          <fieldset className="settings-fields">
            <Panel key={s.version} s={s} done={done} />
          </fieldset>
        </div>
      </div>
    </div>
  )
}

function SettingsConflict({ error, stale }: { error: unknown; stale?: boolean }) {
  if (!stale && !(error instanceof ApiError && error.status === 412)) return null
  return (
    <div className="notice stack">
      <p role="alert">设置版本已变化。载入最新设置会放弃本次修改。</p>
      <button
        className="link accent"
        type="button"
        onClick={() => cache.invalidateQueries({ queryKey: ['settings'] })}
      >
        载入最新设置
      </button>
    </div>
  )
}

function Confirm({
  s,
  done,
  input,
  close,
  apiKey,
}: { input: Change; close: (discard?: boolean) => void; apiKey?: string } & Props) {
  // A retry after the provider write must only repeat SET-17 with its original headers.
  const credential = useRef<ReturnType<typeof versionHeaders> | null>(null)
  const existing = s.providers.find((p) => p.providerId === input.provider?.providerId)
  const keyOnly = !!apiKey && !!existing && JSON.stringify(existing) === JSON.stringify(input.provider)
  const providerHeader = useRef<ReturnType<typeof versionHeaders> | null>(null)
  const [chosen, set] = useState<Partial<S['Assignments']>>({})
  const check = useQuery({
    queryKey: ['settings-impact', s.version, input],
    gcTime: 0,
    queryFn: () => unwrap(web.POST('/settings/impact', { body: input })),
  })
  // Each confirmation is tied to the settings version that was edited.
  const result = check.data
  const slots = result?.affectedSlots ?? []
  const stale = result && result.version !== s.version
  const creating =
    input.action === 'save' && !s.providers.some((p) => p.providerId === input.provider?.providerId)
  const needsInitialModel = !mockMode && creating && slots.length > 0
  const replace = input.action === 'remove' || input.action === 'save'
  const save = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      if (!result || result.version !== s.version) throw Error('设置版本已变化，请刷新页面后重新核对。')
      const header = versionHeaders(s.version)
      const replacements = { ...s.allocation.assignment, ...chosen }
      switch (input.action) {
        case 'reset':
          return unwrap(web.POST('/settings/reset', { params: { header } }))
        case 'allocate':
          return unwrap(web.PUT('/settings/allocation', { params: { header }, body: input.allocation! }))
        case 'remove':
          return unwrap(
            web.POST('/settings/providers/{providerId}/remove', {
              params: { path: { providerId: input.providerId! }, header },
              body: { replacements },
            }),
          )
        case 'save': {
          const provider = input.provider!
          async function saveProvider() {
            const params = { header: (providerHeader.current ??= header) }
            return existing
              ? unwrap(
                  web.PUT('/settings/providers/{providerId}', {
                    params: { path: { providerId: provider.providerId }, ...params },
                    body: { provider, replacements },
                  }),
                )
              : unwrap(web.POST('/settings/providers', { params, body: provider }))
          }
          if (!apiKey) return saveProvider()
          if (!credential.current) {
            const saved = keyOnly ? s : await saveProvider()
            credential.current = versionHeaders(saved.version)
          }
          return unwrap(
            web.PUT('/settings/providers/{providerId}/credential', {
              params: { path: { providerId: provider.providerId }, header: credential.current },
              body: { apiKey },
              signal: AbortSignal.timeout(20000),
            }),
          )
        }
      }
    },
    onSuccess: done,
  })
  const keyError = !!save.error && !!credential.current
  const versionChanged =
    keyError && save.error instanceof ApiError && [404, 409, 412].includes(save.error.status)
  function dismiss() {
    if (save.isPending) return
    if (credential.current) void cache.invalidateQueries({ queryKey: ['settings'] })
    close(!!credential.current)
  }
  const action = {
    reset: '恢复初始设置',
    allocate: '保存模型分配',
    remove: '移除服务商「' + s.providers.find((p) => p.providerId === input.providerId)?.name + '」',
    save: '保存服务商「' + input.provider?.name + '」',
  }[input.action]
  return (
    <Modal title="确认变更" close={dismiss}>
      <div className="stack">
        <h2>{keyOnly ? '更新「' + existing?.name + '」的 API Key' : action}</h2>
        {apiKey && !keyOnly && <small>服务商配置保存成功后，将继续保存 API Key。</small>}
        {existing && hasCredential(existing) && existing.endpoint !== input.provider?.endpoint && (
          <p className="warning">服务地址将更改。保存地址时原密钥仍会保留，请确认新地址可信。</p>
        )}
        <small>
          {input.action === 'reset'
            ? '将恢复初始服务商、分配、预算与界面偏好。任务、会话和知识文档会保留。'
            : '新配置用于新任务和主动恢复继承的任务，已有任务保留原配置。'}
        </small>
        {keyError ? (
          <p role="alert" className="warning">
            {!keyOnly && '服务商配置已保存。'}未能确认 API Key 保存结果。
            {versionChanged ? '设置已变化，请关闭并重新核对。' : '可单独重试密钥保存。'}
          </p>
        ) : result ? (
          <>
            <p>受影响的分配　{slots.map((k) => names[k]).join('、') || '无'}</p>
            {!!result.affectedTaskIds.length && (
              <div className="notice stack">
                <strong>{result.affectedTaskIds.length} 个任务将有不可用的模型</strong>
                <small>执行前请为这些任务重新选择模型或恢复继承。</small>
                <div className="row wrap">
                  {result.affectedTaskIds.map((id) => (
                    <TaskLink key={id} id={id} />
                  ))}
                </div>
              </div>
            )}
            <SettingsConflict error={save.error} stale={stale} />
            {needsInitialModel && (
              <p role="alert">当前工作空间缺少可用的初始分配。请刷新页面，按引导完成初始化。</p>
            )}
            {result.blockingReasons.map((reason) => (
              <p role="alert" key={reason}>
                {reason}
              </p>
            ))}
            {replace &&
              !needsInitialModel &&
              !!result.alternatives.length &&
              slots.map((k) => (
                <label key={k}>
                  {names[k]} · 替代模型
                  <select
                    aria-label={names[k] + ' 替代模型'}
                    value={chosen[k] ?? ''}
                    onChange={(e) => {
                      providerHeader.current = null
                      set({ ...chosen, [k]: e.target.value })
                    }}
                  >
                    <option value="">请选择</option>
                    {result.alternatives.map((m) => (
                      <option
                        key={modelKey(m.providerId, m.modelId)}
                        value={modelKey(m.providerId, m.modelId)}
                        disabled={!m.available}
                      >
                        {m.label} ·{' '}
                        {input.provider?.providerId === m.providerId
                          ? input.provider.name
                          : s.providers.find((p) => p.providerId === m.providerId)?.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
          </>
        ) : check.error ? (
          <button className="btn" onClick={() => check.refetch()}>
            重新检查
          </button>
        ) : (
          <p>正在核对变更…</p>
        )}
        {!keyError && (save.error || check.error) && (
          <p role="alert">{save.error?.message ?? check.error?.message}</p>
        )}
        <div className="apart">
          <button className="btn" disabled={save.isPending} onClick={dismiss}>
            {keyError ? '关闭' : '取消'}
          </button>
          <button
            className="btn primary"
            disabled={
              !!versionChanged ||
              !result ||
              !!stale ||
              needsInitialModel ||
              !!result.blockingReasons.length ||
              save.isPending ||
              (replace && slots.some((k) => !chosen[k]))
            }
            onClick={() => save.mutate()}
          >
            {keyError ? '重试保存密钥' : save.isPending ? '正在保存…' : '确认应用'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function Allocation({ s, done }: Props) {
  const [a, set] = useState(s.allocation)
  const [preview, show] = useState(false)
  const shared = a.mode === 'shared'
  // The API resolves new tasks from the three role slots even in shared mode.
  const allocation =
    shared && !mockMode
      ? {
          ...a,
          assignment: {
            shared: a.assignment.shared,
            pi: a.assignment.shared,
            planner: a.assignment.shared,
            worker: a.assignment.shared,
          },
          options: {
            shared: a.options.shared,
            pi: a.options.shared,
            planner: a.options.shared,
            worker: a.options.shared,
          },
        }
      : a
  const slots: Slot[] = shared ? ['shared'] : ['pi', 'planner', 'worker']
  return (
    <form
      className="card pad stack settings-panel"
      onSubmit={(e) => {
        e.preventDefault()
        show(true)
      }}
    >
      <div className="apart wrap">
        <h2>模型分配</h2>
        <Link className="link accent" to="/settings/providers">
          <Server />
          管理服务商
        </Link>
      </div>
      <div className="model-mode">
        {(
          [
            ['shared', '统一模型', '所有模块使用同一组参数', Layers],
            ['separate', '按模块分配', '独立配置规划与执行模型', Split],
          ] as const
        ).map(([mode, title, desc, Icon]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={a.mode === mode}
            className="row"
            onClick={() => set({ ...a, mode })}
          >
            <Icon />
            <span>
              <strong>{title}</strong>
              <small>{desc}</small>
            </span>
            <Check aria-hidden="true" />
          </button>
        ))}
      </div>
      {!s.providers.length && <p className="notice">尚未配置模型</p>}
      {slots.map((k) => {
        const Icon = icons[k],
          options = a.options[k]
        return (
          <section key={k} className="stack slot-options">
            <h3 className="row">
              <Icon />
              {names[k]}
              {shared && <small>Pi Engine · Planner · Worker</small>}
            </h3>
            <div className="model-grid">
              <label>
                服务商与模型
                <select
                  aria-label={names[k] + ' 模型'}
                  value={a.assignment[k]}
                  onChange={(e) => set({ ...a, assignment: { ...a.assignment, [k]: e.target.value } })}
                >
                  {!mockMode && a.assignment[k] === 'unconfigured' && (
                    <option value="unconfigured">尚未配置模型</option>
                  )}
                  {s.providers
                    .filter((p) => p.enabled)
                    .map((p) => (
                      <optgroup label={p.name} key={p.providerId}>
                        {p.models
                          .filter((m) => m.enabled)
                          .map((m) => (
                            <option key={m.modelId} value={modelKey(p.providerId, m.modelId)}>
                              {m.name} · {p.name}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                </select>
              </label>
              {(['temperature', 'maxTokens'] as const).map((key) => {
                const temp = key === 'temperature'
                const label = temp ? '温度' : '输出上限 (Token)'
                return (
                  <label key={key}>
                    {label}
                    <input
                      aria-label={names[k] + ' ' + label}
                      className="field"
                      type="number"
                      min={temp ? 0 : 128}
                      max={temp ? 1 : 131072}
                      step={temp ? 0.01 : 1}
                      required
                      value={Number.isNaN(options[key]) ? '' : options[key]}
                      onChange={(e) =>
                        set({
                          ...a,
                          options: { ...a.options, [k]: { ...options, [key]: e.target.valueAsNumber } },
                        })
                      }
                    />
                  </label>
                )
              })}
            </div>
          </section>
        )
      })}
      <div className="save-bar apart wrap">
        <small>
          {mockMode
            ? '应用于新任务。切换模式会保留另一套分配。'
            : shared
              ? '保存后，三个角色将统一使用上面的模型和参数。'
              : '保存后应用于新任务，已有任务保留原配置。'}
        </small>
        <button className="btn primary" disabled={JSON.stringify(a) === JSON.stringify(s.allocation)}>
          保存模型分配
        </button>
      </div>
      {preview && (
        <Confirm
          input={{ action: 'allocate', allocation }}
          s={s}
          done={done}
          close={() => show(false)}
        />
      )}
    </form>
  )
}
function Providers({ s, done }: Props) {
  const [draft, setDraft] = useState<Provider>()
  const [apiKey, setKey] = useState('')
  function edit(p?: Provider) {
    if (!p || draft?.providerId !== p.providerId) setKey('')
    setDraft(p)
  }
  const [pending, show] = useState<Change>()
  return (
    <section className="stack settings-panel">
      <div className="apart wrap">
        <h2>模型服务商</h2>
        <button
          className="btn primary"
          onClick={() =>
            edit({
              providerId: requestId(),
              name: '',
              enabled: true,
              protocol: 'openai_compatible',
              endpoint: '',
              credentialRef: null,
              models: [emptyModel()],
            })
          }
        >
          <Plus />
          添加服务商
        </button>
      </div>
      {!s.providers.length && (
        <p className="state">尚未配置模型服务商{!mockMode && '，请刷新页面进入初始化引导。'}</p>
      )}
      {s.providers.map((p) => (
        <article className="card pad stack provider-card" key={p.providerId}>
          <div className="apart wrap">
            <div className="row">
              <span className="tile blue">
                <Server />
              </span>
              <div>
                <div className="row">
                  <h2>{p.name}</h2>
                  <span className={'badge ' + (p.enabled ? 'green' : 'gray')}>
                    {p.enabled ? '启用' : '停用'}
                  </span>
                </div>
                <small>{protocols[p.protocol]}</small>
              </div>
            </div>
            <div className="row">
              <button className="btn" onClick={() => edit(p)}>
                <Pencil />
                编辑服务商
              </button>
              <button
                className="icon"
                aria-label={'移除服务商 ' + p.name}
                onClick={() => show({ action: 'remove', providerId: p.providerId })}
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <small>
            {p.endpoint}　·　{hasCredential(p) ? '已配置密钥' : '未配置密钥'}
          </small>
          <div>
            {p.models.map((m) => (
              <div key={m.modelId} className="list-row wrap">
                <div>
                  <strong>{m.name}</strong>
                  <small>{m.remoteName}</small>
                </div>
                <div className="row wrap">
                  {keys(names)
                    .filter(
                      (k) =>
                        s.allocation.assignment[k] === modelKey(p.providerId, m.modelId) &&
                        (s.allocation.mode === 'shared') === (k === 'shared'),
                    )
                    .map((k) => (
                      <span className="badge blue" key={k}>
                        {names[k]}
                      </span>
                    ))}
                  <small>{p.enabled && m.enabled ? '可用' : '已停用'}</small>
                </div>
              </div>
            ))}
          </div>
        </article>
      ))}
      {draft && !pending && (
        <ProviderForm
          apiKey={apiKey}
          setKey={setKey}
          value={draft}
          existing={s.providers.find((p) => p.providerId === draft.providerId)}
          edit={edit}
          preview={(provider) => show({ action: 'save', provider })}
        />
      )}
      {pending && (
        <Confirm
          input={pending}
          apiKey={apiKey.trim()}
          close={(discard) => {
            if (discard) edit()
            show(undefined)
          }}
          s={s}
          done={done}
        />
      )}
    </section>
  )
}

function ProviderForm({
  value: p,
  existing,
  apiKey,
  setKey,
  edit,
  preview,
}: {
  value: Provider
  existing?: Provider
  apiKey: string
  setKey: (value: string) => void
  edit: (p?: Provider) => void
  preview: (provider: Provider) => void
}) {
  // Pi looks up manually added models by the upstream identifier in models.json.
  const candidate = {
    ...p,
    models: p.models.map((m) =>
      m.modelId ? m : { ...m, modelId: m.remoteName.trim(), remoteName: m.remoteName.trim() },
    ),
  }
  const verify = useMutation({
    mutationFn: () => unwrap(web.POST('/settings/providers/validate', { body: candidate })),
    onSuccess: (r) => {
      if (r.valid) preview(candidate)
    },
  })
  function update(value: Partial<Provider>) {
    verify.reset()
    edit({ ...p, ...value })
  }
  function change(index: number, value: Partial<Provider['models'][number]>) {
    update({ models: p.models.map((m, i) => (index === i ? { ...m, ...value } : m)) })
  }
  return (
    <Modal
      title={existing ? '编辑服务商' : '添加服务商'}
      wide
      close={() => {
        if (!verify.isPending) edit()
      }}
    >
      <form
        className="stack provider-form"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          if (!apiKeyError(apiKey)) verify.mutate()
        }}
      >
        <fieldset className="stack" disabled={verify.isPending}>
          <div className="fields-two">
            <label>
              服务商名称
              <input
                className="field"
                required
                maxLength={80}
                value={p.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            <label>
              接口协议
              <select
                value={p.protocol}
                onChange={(e) => update({ protocol: e.target.value as Provider['protocol'] })}
              >
                {keys(protocols).map((k) => (
                  <option key={k} value={k}>
                    {protocols[k]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            基础地址
            <input
              className="field"
              required
              maxLength={512}
              placeholder="https://models.example.test/v1"
              value={p.endpoint}
              onChange={(e) => update({ endpoint: e.target.value })}
            />
          </label>
          <ModelConnection
            provider={p}
            saved={existing}
            apiKey={apiKey}
            setKey={setKey}
            onModels={(models) => update({ models })}
          />
          <label className="switch-line">
            <input
              type="checkbox"
              checked={p.enabled}
              onChange={(e) => update({ enabled: e.target.checked })}
            />
            启用服务商
          </label>
          <div className="apart">
            <h3>模型列表</h3>
            <button
              type="button"
              className="link accent"
              onClick={() => update({ models: [...p.models, emptyModel()] })}
            >
              <Plus />
              添加模型
            </button>
          </div>
          {p.models.map((m, i) => (
            <div key={m.modelId || i} className="provider-model">
              <label>
                模型名称
                <input
                  className="field"
                  maxLength={80}
                  required
                  value={m.name}
                  onChange={(e) => change(i, { name: e.target.value })}
                />
              </label>
              <label>
                远端标识
                <input
                  className="field"
                  maxLength={128}
                  required
                  value={m.remoteName}
                  onChange={(e) => change(i, { remoteName: e.target.value })}
                />
              </label>
              <label className="switch-line">
                <input
                  type="checkbox"
                  aria-label={'启用模型 ' + m.name}
                  checked={m.enabled}
                  onChange={(e) => change(i, { enabled: e.target.checked })}
                />
                启用
              </label>
              <button
                type="button"
                className="icon"
                aria-label={'删除模型 ' + m.name}
                disabled={p.models.length === 1}
                onClick={() => update({ models: p.models.filter((_, index) => index !== i) })}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </fieldset>
        {verify.data?.fields.map((f, i) => (
          <p role="alert" key={i}>
            {f.reason}
          </p>
        ))}
        {verify.error && <p role="alert">{verify.error.message}</p>}
        <div className="apart">
          <button type="button" className="btn" disabled={verify.isPending} onClick={() => edit()}>
            取消
          </button>
          <button className="btn primary" disabled={verify.isPending || !!apiKeyError(apiKey)}>
            校验并继续
          </button>
        </div>
      </form>
    </Modal>
  )
}

function Limits({ s, done }: Props) {
  const options = useOptions()
  const [v, set] = useState(s.defaults)
  const save = useMutation({
    mutationFn: () =>
      unwrap(web.PUT('/settings/defaults', { params: { header: versionHeaders(s.version) }, body: v })),
    onSuccess: done,
  })
  if (!options.data) return <QueryState query={options} />
  const b = options.data.bounds
  return (
    <form
      className="card pad stack settings-panel"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <h2>新任务默认预算</h2>
      <small>默认配置 v{s.defaultsVersion} · 调整后已有任务继续使用原预算。</small>
      <div className="fields-three">
        {keys(budgets).map((k) => (
          <label key={k}>
            {budgets[k]}
            <input
              className="field"
              aria-label={budgets[k]}
              value={Number.isNaN(v[k]) ? '' : v[k]}
              type="number"
              required
              min={b.min[k]}
              max={b.max[k]}
              onChange={(e) => set({ ...v, [k]: e.target.valueAsNumber })}
            />
            <small>
              {b.min[k]} – {b.max[k]}
            </small>
          </label>
        ))}
      </div>
      {save.error && <p role="alert">{save.error.message}</p>}
      <SettingsConflict error={save.error} />
      <section className="config-preview stack">
        <h3>新任务配置预览</h3>
        {keys(budgets).every((k) => Number.isInteger(v[k]) && v[k] >= b.min[k] && v[k] <= b.max[k]) ? (
          <ConfigSummary
            config={options.data.defaults}
            models={options.data.models}
            custom={{ budget: v }}
          />
        ) : (
          <p className="warning">请检查预算范围</p>
        )}
      </section>
      <div className="save-bar apart wrap">
        <Link to="/tasks/new" className="link accent">
          查看新建任务
        </Link>
        <button
          className="btn primary"
          disabled={save.isPending || JSON.stringify(v) === JSON.stringify(s.defaults)}
        >
          保存默认预算
        </button>
      </div>
    </form>
  )
}

function NotificationPreview({ prefs }: { prefs: State['preferences'] }) {
  const todos = useTodos()
  const notes = useQuery({
    queryKey: ['notifications'],
    queryFn: () => unwrap(web.GET('/notifications')),
  })
  if (!todos.data) return <QueryState query={todos} />
  const allowed = {
    approval: prefs.notifyReview,
    finding: prefs.notifyIssue,
    expiry: prefs.notifyExpiry,
  }
  const items = todos.data.items.filter((t) => allowed[t.kind])
  const recent =
    notes.data?.items.filter(
      (n) =>
        n.kind === 'approval' && prefs.notifyReview && !items.some((t) => t.target.id === n.target.id),
    ) ?? []
  const rows = [...items, ...recent]
  return (
    <section className="config-preview">
      <div className="apart">
        <h3>通知预览</h3>
        <span className="badge blue">{rows.length}</span>
      </div>
      {rows.map((r) => (
        <Link
          className="list-row"
          key={r.target.id}
          to={{ approval: '/reviews/', expiry: '/access/', finding: '/issues/' }[r.kind] + r.target.id}
        >
          <span>
            {r.title}
            <small>{r.target.label}</small>
          </span>
        </Link>
      ))}
      {!rows.length && <p className="muted">暂无符合偏好的通知</p>}
      <small>关闭提醒不会隐藏工作台待办或改变审批流程。</small>
    </section>
  )
}
function Preferences({ s, done }: Props) {
  const { tab } = useParams()
  const ui = tab !== 'notifications',
    notices = tab !== 'interface'

  const [v, set] = useState(s.preferences)
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        web.PUT('/settings/preferences', { params: { header: versionHeaders(s.version) }, body: v }),
      ),
    onSuccess: done,
  })
  const toggles = {
    motion: '启用界面动效',
    chatOpen: '在桌面任务详情默认展开 Pi 对话',
    recents: '在侧边栏显示最近会话',
    notifyReview: '在通知中心显示审批提醒',
    notifyIssue: '在通知中心显示发现复核提醒',
    notifyExpiry: '在通知中心显示授权到期提醒',
    badge: '显示通知红点和审批角标',
  }
  return (
    <form
      className="card pad stack settings-panel"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      {ui && (
        <>
          <h2>界面与对话</h2>
          <div className="fields-two">
            <label>
              启动页
              <select
                value={v.start}
                onChange={(e) => set({ ...v, start: e.target.value as typeof v.start })}
              >
                {navigation.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              对话发送快捷键
              <select
                value={v.shortcut}
                onChange={(e) => set({ ...v, shortcut: e.target.value as typeof v.shortcut })}
              >
                <option value="enter">Enter 发送</option>
                <option value="ctrl">Ctrl / ⌘ + Enter 发送</option>
              </select>
            </label>
          </div>
        </>
      )}
      <div>
        {keys(toggles)
          .filter((k) => (k.startsWith('notify') || k === 'badge' ? notices : ui))
          .map((k) => (
            <div key={k}>
              {k === 'notifyReview' && <h2 className="pref-title">站内通知</h2>}
              <label className="switch-line list-row">
                {toggles[k]}
                <input
                  type="checkbox"
                  role="switch"
                  checked={v[k]}
                  onChange={(e) => set({ ...v, [k]: e.target.checked })}
                />
              </label>
            </div>
          ))}
      </div>
      {notices && <NotificationPreview prefs={v} />}
      {save.error && <p role="alert">{save.error.message}</p>}
      <SettingsConflict error={save.error} />
      <div className="save-bar apart wrap">
        <small>保存后应用到当前工作空间。</small>
        <button
          className="btn primary"
          disabled={save.isPending || JSON.stringify(v) === JSON.stringify(s.preferences)}
        >
          保存偏好
        </button>
      </div>
    </form>
  )
}
function Data({ s, done }: Props) {
  const [reset, show] = useState(false)
  return (
    <div className="card pad stack settings-panel">
      <h2>数据管理</h2>
      <div className="list-row wrap">
        <div>
          <strong>设置副本</strong>
          <small>包含模型配置、任务默认值和偏好。凭据仅含引用名。</small>
        </div>
        <DownloadButton
          label="导出设置"
          name="settings.json"
          get={() => downloadFile(web.GET('/settings/export', { parseAs: 'blob' }))}
        />
      </div>
      <div className="list-row wrap">
        <div>
          <strong>恢复初始设置</strong>
          <small>保留任务、报告、会话和知识文档。应用前可检查受影响的任务。</small>
        </div>
        <button className="btn" onClick={() => show(true)}>
          <RotateCcw />
          恢复初始设置
        </button>
      </div>
      {reset && <Confirm s={s} done={done} input={{ action: 'reset' }} close={() => show(false)} />}
    </div>
  )
}
