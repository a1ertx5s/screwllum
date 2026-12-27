import { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, ListFilter, LoaderCircle, Search } from 'lucide-react'
import { ApiError, mockMode, unwrap, web, type Live } from '../api/client'
import { apiKeyError, endpointError, hasCredential, protocols } from '../api/setup'
import { Modal } from './ui/common'
import '../styles/model-connection.css'

type Provider = Live['Provider']
type Model = Live['ProviderModel']

function discoveryError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 422) {
      const field = error.problem.fields?.[0]?.field
      if (field === 'apiKey') return 'API Key 格式有误，请检查后重新获取。'
      if (field === 'protocol') return '请检查接口协议后重新获取。'
      if (field === 'endpoint') return '请检查接口地址后重新获取。'
    }
    if (error.status === 503) return '模型列表服务暂不可用，请稍后重试。'
  }
  return '获取模型列表失败，请检查地址与 API Key 后重试。也可以手动添加模型。'
}

export function ModelConnection({
  provider,
  saved,
  apiKey,
  setKey,
  error,
  onModels,
}: {
  provider: Provider
  saved?: Provider
  apiKey: string
  setKey: (key: string) => void
  error?: string
  onModels: (models: Model[]) => void
}) {
  const [reveal, show] = useState(false)
  const [loading, busy] = useState(false)
  const [message, report] = useState('')
  const [choices, list] = useState<Model[]>([])
  const active = useRef<AbortController | null>(null)
  const endpoint = provider.endpoint.trim()
  const protocol = provider.protocol
  const configured = saved && hasCredential(saved)
  // Reuse a stored key only at the address it was saved for.
  const moved = configured && endpoint !== saved.endpoint.trim()
  const reuse = configured && !moved && !apiKey.trim()
  const validation = apiKeyError(apiKey)
  useEffect(() => {
    report('')
    list([])
    busy(false)
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [endpoint, protocol, apiKey])
  async function discover() {
    if (active.current) return
    const invalid = endpointError(endpoint) || validation
    if (invalid || !Object.hasOwn(protocols, protocol)) return report(invalid || '请选择接口协议。')
    show(false)
    const request = new AbortController()
    active.current = request
    busy(true)
    report('')
    try {
      // Direct request so neither the secret nor the response becomes a query key or a cached mutation.
      const { models } = await unwrap(
        web.POST('/settings/providers/models', {
          body: {
            endpoint,
            protocol,
            ...(apiKey.trim()
              ? { apiKey: apiKey.trim() }
              : reuse
                ? { providerId: provider.providerId }
                : {}),
          },
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
        }),
      )
      if (request.signal.aborted) return
      if (models.length) list(models)
      else report('服务已响应，未返回可选模型。请检查地址或手动添加模型。')
    } catch (err) {
      if (!request.signal.aborted) report(discoveryError(err))
    } finally {
      if (active.current === request) {
        active.current = null
        busy(false)
      }
    }
  }

  function add(models: Model[]) {
    const keep = provider.models.filter((m) => m.name.trim() || m.remoteName.trim() || m.modelId.trim())
    onModels([...keep, ...models])
    list([])
  }
  return (
    <div className="model-connection">
      <div className="connection-entry">
        <label>
          <span className="row">
            API Key {configured && <span className="badge green">已配置密钥</span>}
          </span>
          <span className="secret-input">
            <input
              className="field"
              type={reveal ? 'text' : 'password'}
              name="apiKey"
              aria-label="API Key"
              aria-invalid={!!(error || validation)}
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              value={apiKey}
              onChange={(e) => setKey(e.target.value)}
              placeholder={
                configured ? '输入新 Key 可替换，留空保留原密钥' : '输入 API Key，无需认证可留空'
              }
            />
            <button
              type="button"
              className="icon"
              aria-label={reveal ? '隐藏 API Key' : '显示 API Key'}
              aria-pressed={reveal}
              onClick={() => show(!reveal)}
            >
              {reveal ? <EyeOff /> : <Eye />}
            </button>
          </span>
        </label>
        <button
          className="btn soft"
          type="button"
          onClick={discover}
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? <LoaderCircle className="discovery-spinner" /> : <ListFilter />}
          {loading ? '正在获取…' : '获取模型列表'}
        </button>
      </div>
      <small>
        {mockMode
          ? '模拟环境仅返回示例模型，请使用测试值。'
          : reuse
            ? '获取列表将使用已保存的密钥，留空不会覆盖它。'
            : '获取列表将连接上方地址。保存后只显示密钥配置状态。'}
      </small>
      {moved && (
        <small className="warning">
          地址已更改。获取列表时不会沿用原密钥。保存地址后服务商仍保留原密钥，请确认新地址可信。
        </small>
      )}
      {(error || validation || message) && (
        <small className="danger" role="alert">
          {error || validation || message}
        </small>
      )}
      {choices.length > 0 && (
        <ModelPicker choices={choices} existing={provider.models} add={add} close={() => list([])} />
      )}
    </div>
  )
}

function ModelPicker({
  choices,
  existing,
  add,
  close,
}: {
  choices: Model[]
  existing: Model[]
  add: (models: Model[]) => void
  close: () => void
}) {
  const [query, search] = useState('')
  const [selected, select] = useState(new Set<string>())
  const assigned = new Set(existing.map((m) => m.modelId.trim()))
  const remote = new Set(existing.map((m) => m.remoteName.trim()))
  const filter = query.trim().toLowerCase()
  const visible = choices.filter((m) =>
    [m.name, m.modelId, m.remoteName].some((s) => s.toLowerCase().includes(filter)),
  )
  return (
    <Modal title="选择模型" subtitle={'已获取 ' + choices.length + ' 个模型，可多选'} close={close}>
      <div className="model-picker stack">
        <div className="picker-search">
          <Search />
          <input
            type="search"
            aria-label="搜索模型"
            placeholder="搜索模型名称或编号"
            className="field"
            value={query}
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault()
            }}
          />
        </div>
        <div className="picker-list">
          {visible.map((m) => {
            const used = assigned.has(m.modelId) || remote.has(m.remoteName)
            return (
              <label key={m.modelId}>
                <input
                  type="checkbox"
                  aria-label={m.name}
                  disabled={used}
                  checked={used || selected.has(m.modelId)}
                  onChange={(e) => {
                    const next = new Set(selected)
                    if (e.target.checked) next.add(m.modelId)
                    else next.delete(m.modelId)
                    select(next)
                  }}
                />
                <span>
                  {m.name}
                  <small>{m.modelId}</small>
                </span>
                {used && <small>已添加</small>}
              </label>
            )
          })}
          {!visible.length && <small className="state">没有匹配的模型</small>}
        </div>
        <div className="apart wrap">
          <small>已选 {selected.size} 个</small>
          <div className="row">
            <button type="button" className="btn" onClick={close}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!selected.size}
              onClick={() => add(choices.filter((m) => selected.has(m.modelId)))}
            >
              添加所选模型
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
