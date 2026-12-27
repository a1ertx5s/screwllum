import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { RotateCcw } from 'lucide-react'
import { api, cache, mockMode, unwrap, versionHeaders, type S } from '../api/client'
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
}: {
  options: S['CreateOptions']
  value: S['ConfigOverrides']
  change: (next: S['ConfigOverrides']) => void
}) {
  const { defaults, bounds } = options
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
      {!mockMode ? (
        <>
          <small>模型和参数由工作空间提供，创建时保存快照。</small>
          <RoleDefaults config={defaults} />
        </>
      ) : (
        <div className="fields-three">
          {keys(roles).map((k) => (
            <label key={k}>
              <span>
                {roles[k]}
                {value.models?.[k] && <em>覆盖</em>}
              </span>
              <select
                aria-label={roles[k] + ' 模型'}
                value={value.models?.[k] ?? defaults.models[k]}
                onChange={(e) =>
                  update('models', k, e.target.value, e.target.value === defaults.models[k])
                }
              >
                {value.models?.[k] && !options.models.some((m) => m.modelId === value.models?.[k]) && (
                  <option disabled value={value.models[k]}>
                    原模型已移除
                  </option>
                )}
                {options.models.map((m) => (
                  <option key={m.modelId} value={m.modelId} disabled={!m.available}>
                    {m.label}
                    {!m.available ? ' · ' + m.reason : ''}
                  </option>
                ))}
              </select>
            </label>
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
export function TaskConfig({ detail, close }: { detail: S['TaskDetail']; close: () => void }) {
  const options = useOptions()
  const task = detail.task
  const [edited, set] = useState<S['ConfigOverrides']>()
  const value = edited ?? (options.data ? differences(detail.config, options.data.defaults) : {})
  const save = useMutation({
    mutationFn: () =>
      unwrap(
        api.PUT('/tasks/{taskId}/config', {
          params: { path: { taskId: task.taskId }, header: versionHeaders(task.version) },
          body: {
            mode: overrides(value) ? 'custom' : 'inherit',
            overrides: overrides(value),
            defaultsVersion: options.data!.defaults.defaultsVersion,
          },
        }),
      ),
    onSuccess: async (next) => {
      await updateTask(next.task)
      cache.setQueryData<S['TaskDetail']>(['task', task.taskId], (current) =>
        current && current.task.version > next.task.version ? current : next,
      )
      await refreshExecution(task.taskId)
      close()
    },
    onError: () => refreshExecution(task.taskId),
  })
  return (
    <Modal title="任务模型与预算" close={close}>
      {options.data ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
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
          <ConfigEditor options={options.data} value={value} change={set} />
          <small>修改仅在本任务后续轮次生效，保留已用预算。</small>
          {save.error && <p role="alert">{save.error.message}</p>}
          <button className="btn primary" disabled={save.isPending}>
            保存任务配置
          </button>
        </form>
      ) : (
        <QueryState query={options} />
      )}
    </Modal>
  )
}
