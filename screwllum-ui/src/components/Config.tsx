import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { ApiError, cache, mockMode, unwrap, web, type Live, type S } from '../api/client'
import { limitBudget } from '../api/creation'
import { refreshTask } from '../api/liveEvents'
import { resultWrite } from '../api/results'
import { refreshExecution, updateTask } from '../api/executionEvents'
import { useOptions } from '../api/workspace'
import { Modal, QueryState } from './ui/common'

export const roles = { pi: 'Pi Engine', planner: 'Planner', worker: 'Worker' }
export const budgets = { workers: '并行上限', turns: '执行轮次', calls: '工具调用' }
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[]
export function overrides(value: S['ConfigOverrides']) {
  return Object.values(value).some((part) => Object.keys(part).length) ? value : undefined
}
export function RoleDefaults({ config }: { config: S['ResolvedConfig'] }) {
  return (
    <div className="stack">
      {keys(roles).map((k) => (
        <div className="apart wrap" key={k}>
          <small>{roles[k]}</small>
          <small>
            温度 {config.parameters[k].temperature} · 最多 {config.parameters[k].maxTokens} Tokens
          </small>
        </div>
      ))}
      {keys(roles).some(
        (k) =>
          config.models[k] === 'unconfigured' || config.unavailableModelIds.includes(config.models[k]),
      ) && <small className="warning">部分模型未配置或不可用，仍可保存草稿。</small>}
    </div>
  )
}
export function ConfigEditor({
  options,
  value,
  change,
  taskEditor = false,
}: {
  taskEditor?: boolean
  options: S['CreateOptions']
  value: S['ConfigOverrides']
  change: (next: S['ConfigOverrides']) => void
}) {
  const { defaults, bounds } = options
  const parameters = value.parameters ?? defaults.parameters
  function parameter(role: keyof typeof roles, key: 'temperature' | 'maxTokens', next: number) {
    const updated = { ...parameters, [role]: { ...parameters[role], [key]: next } }
    const custom = keys(roles).some(
      (k) =>
        updated[k].temperature !== defaults.parameters[k].temperature ||
        updated[k].maxTokens !== defaults.parameters[k].maxTokens,
    )
    const edited = { ...value }
    if (custom) edited.parameters = updated
    else delete edited.parameters
    change(edited)
  }
  function model(k: keyof typeof roles) {
    const id = value.models?.[k] ?? defaults.models[k]
    return (
      <label>
        <span>
          {roles[k]} {value.models?.[k] && <em>覆盖</em>}
        </span>
        <select
          aria-label={roles[k] + ' 模型'}
          value={id}
          onChange={(e) => update('models', k, e.target.value, e.target.value === defaults.models[k])}
        >
          {!options.models.some((m) => m.modelId === id) && (
            <option disabled value={id}>
              {id === 'unconfigured' ? '尚未配置模型' : '原模型已移除'}
            </option>
          )}
          {options.models.map((m) => (
            <option key={m.modelId} value={m.modelId} disabled={!m.available}>
              {m.label}
              {!m.available ? ' · ' + (m.reason ?? '不可用') : ''}
            </option>
          ))}
        </select>
      </label>
    )
  }
  function update(group: 'models' | 'budget', key: string, next: string | number, inherit: boolean) {
    const part: Record<string, string | number> = { ...value[group] }
    if (inherit) delete part[key]
    else part[key] = next
    const edited = { ...value }
    if (Object.keys(part).length) Object.assign(edited, { [group]: part })
    else delete edited[group]
    change(edited)
  }
  return (
    <div className="stack config-editor">
      <div className="apart">
        <small>
          {overrides(value) ? '本任务自定义 · 未修改项继承默认值' : '继承工作空间默认值'} · v
          {defaults.defaultsVersion}
        </small>
        <button className="link accent" type="button" onClick={() => change({})}>
          <RotateCcw />
          恢复继承
        </button>
      </div>
      {taskEditor ? (
        <div className="task-models">
          {keys(roles).map((k) => (
            <div key={k} className="task-role">
              {model(k)}
              <label>
                温度
                <input
                  className="field"
                  aria-label={roles[k] + ' 温度'}
                  type="number"
                  required
                  min={0}
                  max={1}
                  step="any"
                  value={Number.isFinite(parameters[k].temperature) ? parameters[k].temperature : ''}
                  onChange={(e) => parameter(k, 'temperature', e.target.valueAsNumber)}
                />
              </label>
              <label>
                最大 Tokens
                <input
                  className="field"
                  aria-label={roles[k] + ' 最大 Tokens'}
                  type="number"
                  required
                  min={128}
                  max={131072}
                  step={1}
                  value={Number.isFinite(parameters[k].maxTokens) ? parameters[k].maxTokens : ''}
                  onChange={(e) => parameter(k, 'maxTokens', e.target.valueAsNumber)}
                />
              </label>
            </div>
          ))}
        </div>
      ) : !mockMode ? (
        <>
          <small>创建时使用工作空间的模型和参数，保存草稿后可在任务配置中调整。</small>
          <RoleDefaults config={defaults} />
        </>
      ) : (
        <div className="fields-three">
          {keys(roles).map((k) => (
            <div key={k}>{model(k)}</div>
          ))}
        </div>
      )}
      <div className="fields-three">
        {keys(budgets).map((k) => (
          <label key={k}>
            <span>
              {budgets[k]}
              {value.budget?.[k] !== undefined && <em>覆盖</em>}
            </span>
            <input
              className="field"
              aria-label={budgets[k]}
              type="number"
              min={bounds.min[k]}
              max={bounds.max[k]}
              step={1}
              required
              value={value.budget?.[k] ?? defaults.budget[k]}
              onChange={(e) =>
                update(
                  'budget',
                  k,
                  e.target.value === '' ? '' : Number(e.target.value),
                  Number(e.target.value) === defaults.budget[k],
                )
              }
            />
            <small>
              {bounds.min[k]} – {bounds.max[k]}
            </small>
          </label>
        ))}
      </div>
    </div>
  )
}
export function ConfigSummary({
  config,
  custom = {},
  models,
}: {
  config: S['ResolvedConfig']
  custom?: S['ConfigOverrides']
  models?: S['ModelOption'][]
}) {
  const assignments = { ...config.models, ...custom.models },
    budget = { ...config.budget, ...custom.budget }
  return (
    <div className="config-summary">
      {keys(roles).map((k) => (
        <div className="apart" key={k}>
          <small>{roles[k]}</small>
          <span>
            {assignments[k] === 'unconfigured'
              ? '尚未配置模型'
              : (config.modelSnapshots.find((m) => m.modelId === assignments[k])?.modelName ??
                models?.find((m) => m.modelId === assignments[k])?.label ??
                assignments[k])}
          </span>
        </div>
      ))}
      <div className="apart">
        <small>预算</small>
        <span>
          {budget.workers} 并行 · {budget.turns} 轮 · {budget.calls} 次调用
        </span>
      </div>
    </div>
  )
}
function differences(config: S['ResolvedConfig'], defaults: S['ResolvedConfig']): S['ConfigOverrides'] {
  if (config.source === 'inherited') return {}
  const diff: S['ConfigOverrides'] = {}
  for (const k of keys(roles)) {
    if (config.models[k] !== defaults.models[k]) diff.models = { ...diff.models, [k]: config.models[k] }
  }
  for (const k of keys(budgets)) {
    if (config.budget[k] !== defaults.budget[k]) diff.budget = { ...diff.budget, [k]: config.budget[k] }
  }
  if (JSON.stringify(config.parameters) !== JSON.stringify(defaults.parameters))
    diff.parameters = config.parameters
  return diff
}
export function TaskConfig({
  detail,
  usage,
  envelope,
  close,
}: {
  detail: S['TaskDetail']
  usage: S['BudgetUsage']
  envelope: Live['BudgetEnvelope']
  close: () => void
}) {
  const options = useOptions()
  const task = detail.task
  const defaults = options.data?.defaults
  const [edit, setEdit] = useState<{
    version: number
    defaultsVersion: number
    value: S['ConfigOverrides']
  }>()
  const value = edit?.value ?? (defaults ? differences(detail.config, defaults) : {})
  const changed =
    !!edit && (edit.version !== task.version || edit.defaultsVersion !== defaults?.defaultsVersion)
  const constraints =
    options.data && (mockMode ? options.data.bounds : limitBudget(options.data.bounds, envelope))
  const bounds = constraints && {
    ...constraints,
    min: {
      ...constraints.min,
      turns: Math.max(constraints.min.turns, usage.usedTurns),
      calls: Math.max(constraints.min.calls, usage.usedCalls),
    },
  }
  const invalidBudget =
    !!bounds &&
    !!defaults &&
    keys(budgets).some((k) => {
      const n = value.budget?.[k] ?? defaults.budget[k]
      return !Number.isInteger(n) || n < bounds.min[k] || n > bounds.max[k]
    })
  const invalidParams = keys(roles).some((k) => {
    const p = value.parameters?.[k]
    return (
      p &&
      (!Number.isFinite(p.temperature) ||
        p.temperature < 0 ||
        p.temperature > 1 ||
        !Number.isInteger(p.maxTokens) ||
        p.maxTokens < 128 ||
        p.maxTokens > 131072)
    )
  })
  const save = useMutation({
    mutationFn: () => {
      if (!defaults || !task.actions.includes('configure') || changed)
        throw new Error('任务或默认配置已改变，请重新核对。')
      const custom = overrides(value)
      const body: Live['TaskConfigChange'] = custom
        ? { mode: 'custom', defaultsVersion: defaults.defaultsVersion, overrides: custom }
        : { mode: 'inherit', defaultsVersion: defaults.defaultsVersion }
      const version = edit?.version ?? task.version
      return resultWrite('config.' + task.taskId, [version, body], (header) =>
        unwrap(
          web.PUT('/tasks/{taskId}/config', {
            params: {
              path: { taskId: task.taskId },
              header: { ...header, 'If-Match': '"' + version + '"' },
            },
            body,
            signal: mockMode ? undefined : AbortSignal.timeout(30000),
          }),
        ),
      )
    },
    onSuccess: async (next) => {
      if (mockMode) await updateTask(next.task)
      cache.setQueryData<S['TaskDetail']>(['task', task.taskId], (current) =>
        current && current.task.version > next.task.version ? current : next,
      )
      if (mockMode) await refreshExecution(task.taskId)
      else await refreshTask(task.taskId, task.sessionId)
      close()
    },
    onError: async (error) => {
      if (mockMode) {
        await refreshExecution(task.taskId)
        return
      }
      await Promise.all([
        refreshTask(task.taskId, task.sessionId),
        error instanceof ApiError &&
          error.problem.code === 'STALE_OPTIONS' &&
          cache.invalidateQueries({ queryKey: ['create-options'] }),
      ])
    },
  })
  const conflict =
    !mockMode &&
    !save.isPending &&
    (changed ||
      (save.error instanceof ApiError &&
        ['VERSION_CONFLICT', 'STATE_CHANGED', 'STALE_OPTIONS'].includes(save.error.problem.code)))
  const disabled = !!conflict || save.isPending || invalidBudget || invalidParams || !!options.error
  return (
    <Modal
      title="任务模型与预算"
      close={() => {
        if (!save.isPending) close()
      }}
    >
      {options.data && bounds && defaults ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!disabled) save.mutate()
          }}
        >
          <strong>{task.name}</strong>
          {detail.config.defaultsVersion !== options.data.defaults.defaultsVersion && (
            <div className="notice stack">
              <strong>任务原配置 · v{detail.config.defaultsVersion}</strong>
              <ConfigSummary config={detail.config} />
              <small>下方为待保存配置。恢复继承后保存，才会应用最新默认值。</small>
            </div>
          )}
          {conflict && (
            <div className="notice stack" role="alert">
              <span>任务或默认配置已变化，本次修改未覆盖新版本。请载入最新配置后重新核对。</span>
              <button
                className="btn"
                type="button"
                disabled={save.isPending}
                onClick={() => {
                  setEdit(undefined)
                  save.reset()
                }}
              >
                放弃修改并重新载入
              </button>
            </div>
          )}
          <fieldset className="task-config-fields" disabled={save.isPending || conflict}>
            <ConfigEditor
              taskEditor
              options={{ ...options.data, bounds }}
              value={value}
              change={(next) => {
                if (save.error) save.reset()
                setEdit({
                  value: next,
                  version: task.version,
                  defaultsVersion: defaults.defaultsVersion,
                })
              }}
            />
          </fieldset>
          <small>
            已用 {usage.usedTurns} 轮 · {usage.usedCalls} 次调用。修改仅对后续轮次生效，保留已用预算。
          </small>
          {invalidBudget && (
            <p role="alert">
              预算须为整数，执行轮次 {bounds.min.turns}–{bounds.max.turns}，工具调用 {bounds.min.calls}–
              {bounds.max.calls}，并行上限 {bounds.min.workers}–{bounds.max.workers}。
            </p>
          )}
          {invalidParams && <p role="alert">温度范围为 0–1，最大 Tokens 为 128–131072 的整数。</p>}
          {options.error && <QueryState query={options} />}
          {save.error && !conflict && <p role="alert">{save.error.message}</p>}
          <button className="btn primary" disabled={disabled}>
            保存任务配置
          </button>
        </form>
      ) : (
        <QueryState query={options} />
      )}
    </Modal>
  )
}
