import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, RefreshCw } from 'lucide-react'
import { type Live, ApiError, cache, mockMode, versionHeaders } from '../api/client'
import {
  allocationErrors,
  apiKeyError,
  completeSetup,
  fieldErrors,
  initialSetup,
  prepareSetup,
  providerErrors,
  readSetup,
  setupIssue,
  type Errors,
  type Status,
} from '../api/setup'
import { AllocationStep, ProviderStep } from '../components/SetupFields'
import '../styles/setup.css'

type Check = 'saved' | 'conflict' | { issue: string }
type Attempt = { payload: string; headers: ReturnType<typeof versionHeaders> }

export function SetupPage({
  initial,
  onReady,
}: {
  initial: Status
  onReady: (completed: boolean) => Promise<void>
}) {
  const [status, setStatus] = useState(initial)
  const [draft, setDraft] = useState(() => initialSetup(initial))
  const [step, setStep] = useState<'provider' | 'allocation'>('provider')
  const [errors, setErrors] = useState<Errors>({})
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<Check>()
  const submitting = useRef(false)
  const attempt = useRef<Attempt | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const first = step === 'provider'
  const steps = status.steps
  function move(to: typeof step, issues: Errors = {}) {
    setStep(to)
    setErrors(issues)
    setNotice('')
    requestAnimationFrame(() => {
      const error = document.querySelector<HTMLElement>('.setup-form [aria-invalid=true]')
      ;(error ?? heading.current)?.focus({ preventScroll: true })
      if (error) error.scrollIntoView({ block: 'center' })
      else window.scrollTo(0, 0)
    })
  }

  // A missing response can still mean the server committed. Only replay reads automatically.
  async function confirmStatus(reason: Check) {
    setPending(reason)
    let next: Status
    try {
      next = await readSetup(5000)
    } catch (error) {
      const prefix =
        reason === 'saved'
          ? '设置已保存。'
          : reason === 'conflict'
            ? '工作空间配置已变化。'
            : '暂时无法确认保存结果。'
      setNotice(prefix + setupIssue(error) + '恢复后请重新检查。')
      return
    }
    if (!next.needsSetup) {
      if (
        reason !== 'saved' ||
        cache.getQueryData<Live['Settings']>(['settings'])?.version !== next.settingsVersion
      )
        cache.clear()
      await onReady(true)
      return
    }
    setStatus(next)
    setPending(undefined)
    if (typeof reason === 'object' && next.settingsVersion === status.settingsVersion) {
      // Preserve the idempotency key if a user retries the same form.
      setNotice(
        (pending ? '已重新连接。' : reason.issue) + '工作空间仍待初始化。已保留输入，可再次提交。',
      )
      return
    }
    attempt.current = null
    setNotice('工作空间配置已变化，已更新版本并保留你的输入。请核对后再次提交。')
  }

  async function submit() {
    if (submitting.current) return
    setNotice('')
    if (pending) return run(() => confirmStatus(pending))
    const body = prepareSetup(draft)
    const invalid = providerErrors(body.provider)
    const invalidKey = apiKeyError(draft.apiKey)
    if (invalidKey) invalid.apiKey = invalidKey
    if (Object.keys(invalid).length) return move('provider', invalid)
    if (first) {
      setDraft({ ...draft, allocation: { ...draft.allocation, assignment: body.allocation.assignment } })
      return move('allocation')
    }
    const issues = allocationErrors(body)
    if (Object.keys(issues).length) return move('allocation', issues)
    setErrors({})
    return run(() => save(body))
  }

  // Two synchronous submit events can arrive before React disables the button.
  async function run(action: () => Promise<void>) {
    submitting.current = true
    setBusy(true)
    try {
      await action()
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  async function save(body: ReturnType<typeof prepareSetup>) {
    // Editing the key clears the attempt. Keep only non-secret fields for retry comparison.
    const payload = JSON.stringify({ ...body, apiKey: undefined })
    if (attempt.current?.payload !== payload)
      attempt.current = { payload, headers: versionHeaders(status.settingsVersion) }
    let settings
    try {
      settings = await completeSetup(body, attempt.current.headers)
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 412 || (error.status === 409 && error.problem.code === 'STATE_CHANGED')) {
          await confirmStatus('conflict')
          return
        }
        if (error.status === 503) {
          setNotice(
            error.problem.code === 'MODEL_CONFIG_BUSY'
              ? '模型配置文件被占用或无法替换。请关闭占用该文件的程序，检查工作区 pi 目录的写入权限后重试。'
              : error.problem.code === 'MODEL_CONFIG_IO'
                ? '无法读写模型配置。请检查工作区 pi 目录的权限、磁盘空间和 models.json 文件格式。已保留输入。'
                : '服务暂不可用（HTTP 503）。请检查后端运行状态，稍后重试。',
          )
          return
        }
        if (error.status === 422 && error.problem.fields?.length) {
          const fields = fieldErrors(error.problem.fields, body.allocation.mode)
          if (body.apiKey) {
            for (const path of Object.keys(fields))
              if (fields[path].includes(body.apiKey)) fields[path] = '请检查此项后重新提交。'
          }
          move(
            Object.keys(fields).some((k) => k.startsWith('provider') || k === 'apiKey')
              ? 'provider'
              : 'allocation',
            fields,
          )
          setNotice('请核对配置。' + [...new Set(Object.values(fields))].join(' '))
        } else {
          setNotice(
            body.apiKey
              ? '保存失败，请检查服务配置和 API Key 后重试。'
              : error.problem.message + ' 请检查后重试。',
          )
        }
      } else {
        await confirmStatus({ issue: setupIssue(error) })
      }
      return
    }
    attempt.current = null
    setDraft({ ...draft, apiKey: undefined })
    cache.clear()
    cache.setQueryData(['settings'], settings)
    await confirmStatus('saved')
  }

  return (
    <main className="setup">
      <div className="setup-shell">
        <div className="setup-intro">
          <div className="row setup-brand">
            <img src="/logo.svg" alt="" width={31} />
            Screwllum
            {mockMode && <small>模拟环境</small>}
          </div>
          <div className="setup-welcome">
            <h2>初始化工作空间</h2>
            <p>连接你的模型服务，为 AI 会话和任务执行选择默认模型。</p>
          </div>
          <ol>
            {steps.map(({ key, title, done }, index) => {
              const complete = done || (!first && key === 'provider')
              return (
                <li key={key} aria-current={step === key ? 'step' : undefined}>
                  <span>{complete && step !== key ? <Check /> : index + 1}</span>
                  {title}
                </li>
              )
            })}
          </ol>
        </div>
        <form
          className="setup-form"
          autoComplete="off"
          noValidate
          onChange={(event) => {
            const { name } = event.target
            if (errors[name]) {
              const next = { ...errors }
              delete next[name]
              setErrors(next)
            }
            setNotice('')
          }}
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <fieldset key={step} disabled={busy || !!pending}>
            <header>
              <h1 tabIndex={-1} ref={heading}>
                {steps.find((item) => item.key === step)?.title}
              </h1>
              <p>
                {first
                  ? '填写服务地址并添加至少一个模型，稍后可在系统设置中修改。'
                  : draft.provider.name + ' · 已添加 ' + draft.provider.models.length + ' 个模型'}
              </p>
            </header>
            {first ? (
              <ProviderStep
                value={draft.provider}
                apiKey={draft.apiKey ?? ''}
                setKey={(apiKey) => {
                  attempt.current = null
                  setDraft({ ...draft, apiKey })
                }}
                errors={errors}
                update={(provider) => {
                  if (provider.models !== draft.provider.models) {
                    setErrors((prev) =>
                      Object.fromEntries(
                        Object.entries(prev).filter(([path]) => !path.startsWith('provider.models')),
                      ),
                    )
                    setNotice('')
                  }
                  setDraft({ ...draft, provider })
                }}
              />
            ) : (
              <AllocationStep value={draft} errors={errors} update={setDraft} />
            )}
          </fieldset>
          {notice && (
            <p className="setup-notice" role="alert">
              {notice}
            </p>
          )}
          <footer className="apart wrap">
            {!first && !pending ? (
              <button type="button" className="btn" disabled={busy} onClick={() => move('provider')}>
                <ArrowLeft />
                上一步
              </button>
            ) : (
              <small>{pending ? '只重新读取状态' : '第 1 步，共 2 步'}</small>
            )}
            <button type="submit" disabled={busy} className="btn primary">
              {pending ? (
                <>
                  <RefreshCw />
                  {busy ? '正在检查…' : '重新检查'}
                </>
              ) : busy ? (
                '正在保存…'
              ) : first ? (
                <>
                  下一步
                  <ArrowRight />
                </>
              ) : (
                <>
                  完成初始化
                  <Check />
                </>
              )}
            </button>
          </footer>
        </form>
      </div>
    </main>
  )
}
