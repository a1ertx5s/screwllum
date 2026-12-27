import { ModelConnection } from './ModelConnection'
import { Plus, Trash2 } from 'lucide-react'
import {
  emptyModel,
  limits,
  modelKeys,
  protocols,
  type Errors,
  type Setup,
  type Slot,
} from '../api/setup'
import { budgets, roles } from './Config'
import { SwitchGroup } from './ui/SwitchGroup'

type Props<T> = { value: T; update: (next: T) => void; errors: Errors }
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[]
function field(path: string, errors: Errors) {
  return {
    name: path,
    'aria-invalid': !!errors[path],
    'aria-describedby': errors[path] ? path + '-error' : undefined,
  }
}
function error(path: string, errors: Errors) {
  return (
    errors[path] && (
      <small id={path + '-error'} className="danger">
        {errors[path]}
      </small>
    )
  )
}

export function ProviderStep({
  value: p,
  update,
  errors,
  apiKey,
  setKey,
}: Props<Setup['provider']> & { apiKey: string; setKey: (v: string) => void }) {
  function text(
    key: 'providerId' | 'name' | 'endpoint',
    title: string,
    placeholder: string,
    maxLength: number,
  ) {
    const path = 'provider.' + key
    return (
      <label>
        {title}
        <input
          {...field(path, errors)}
          className="field"
          aria-label={title}
          maxLength={maxLength}
          spellCheck={false}
          required
          placeholder={placeholder}
          value={p[key] ?? ''}
          onChange={(e) => update({ ...p, [key]: e.target.value })}
        />
        {error(path, errors)}
      </label>
    )
  }
  const modelLabels = { modelId: '模型编号', name: '显示名称', remoteName: '上游模型标识' }
  return (
    <>
      <div className="setup-pair">
        {text('name', '服务商名称', '例如 本地网关', 80)}
        {text('providerId', '服务商编号', 'local-gateway', 128)}
        <label>
          接口协议
          <select
            {...field('provider.protocol', errors)}
            aria-label="接口协议"
            value={p.protocol}
            onChange={(e) => update({ ...p, protocol: e.target.value as typeof p.protocol })}
          >
            {keys(protocols).map((k) => (
              <option key={k} value={k}>
                {protocols[k]}
              </option>
            ))}
          </select>
          {error('provider.protocol', errors)}
        </label>
        {text('endpoint', '接口地址', 'https://models.example.com/v1', 512)}
      </div>
      <ModelConnection
        provider={p}
        apiKey={apiKey}
        setKey={setKey}
        error={errors.apiKey}
        onModels={(models) => update({ ...p, models })}
      />
      <section className="setup-section">
        <div className="apart">
          <h2>可用模型</h2>
          <button
            type="button"
            className="link accent"
            onClick={() => update({ ...p, models: [...p.models, emptyModel()] })}
          >
            <Plus />
            添加模型
          </button>
        </div>
        {p.models.map((model, index) => (
          <div
            key={index}
            className="setup-trio setup-model"
            role="group"
            aria-label={'模型 ' + (index + 1)}
          >
            {keys(modelLabels).map((key) => {
              const path = 'provider.models.' + index + '.' + key
              return (
                <label key={key}>
                  {modelLabels[key]}
                  <input
                    {...field(path, errors)}
                    aria-label={modelLabels[key]}
                    className="field"
                    spellCheck={false}
                    required={key === 'modelId'}
                    maxLength={key === 'name' ? 80 : 128}
                    placeholder={
                      key === 'modelId' ? '例如 local/chat' : model.modelId.trim() || '同模型编号'
                    }
                    value={model[key]}
                    onChange={(e) =>
                      update({
                        ...p,
                        models: p.models.map((m, i) =>
                          i === index ? { ...m, [key]: e.target.value } : m,
                        ),
                      })
                    }
                  />
                  {error(path, errors)}
                </label>
              )
            })}
            {p.models.length > 1 && (
              <button
                type="button"
                className="icon danger"
                aria-label={'删除模型 ' + (index + 1)}
                onClick={() => update({ ...p, models: p.models.filter((_, i) => i !== index) })}
              >
                <Trash2 />
              </button>
            )}
          </div>
        ))}
        {error('provider.models', errors)}
        <small>显示名称和上游模型标识留空时，使用模型编号。</small>
        {p.models.some((m) => m.remoteName.trim() && m.modelId.trim() !== m.remoteName.trim()) && (
          <small className="warning">
            当前运行时按模型编号查找。建议将模型编号与上游模型标识设为相同值。
          </small>
        )}
      </section>
    </>
  )
}

export function AllocationStep({ value, update, errors }: Props<Setup>) {
  const { allocation: a, provider, defaults } = value
  const shared = a.mode === 'shared'
  const names = { shared: '统一模型', ...roles }
  const options = modelKeys(provider)
  function change(patch: Partial<Setup['allocation']>) {
    update({ ...value, allocation: { ...a, ...patch } })
  }
  function numberField(
    path: string,
    key: keyof typeof limits,
    title: string,
    n: number,
    set: (v: number) => void,
    prefix = '',
  ) {
    const [min, max] = limits[key]
    return (
      <label>
        {title}
        <input
          {...field(path, errors)}
          aria-label={prefix + title}
          className="field"
          type="number"
          required
          value={Number.isFinite(n) ? n : ''}
          min={min}
          max={max}
          step={key === 'temperature' ? 'any' : 1}
          onChange={(e) => set(e.target.valueAsNumber)}
        />
        {error(path, errors)}
      </label>
    )
  }
  function row(slot: Slot) {
    const assignment = 'allocation.assignment.' + slot
    return (
      <div key={slot} className="setup-trio setup-slot">
        <label>
          {names[slot]}
          <select
            {...field(assignment, errors)}
            aria-label={names[slot]}
            value={a.assignment[slot]}
            onChange={(e) => change({ assignment: { ...a.assignment, [slot]: e.target.value } })}
          >
            {options.map((id, i) => (
              <option key={id} value={id}>
                {provider.models[i].name.trim() || provider.models[i].modelId}
              </option>
            ))}
          </select>
          {error(assignment, errors)}
        </label>
        {(['temperature', 'maxTokens'] as const).map((k) => (
          <div key={k}>
            {numberField(
              'allocation.options.' + slot + '.' + k,
              k,
              k === 'temperature' ? '温度' : '最大输出 Tokens',
              a.options[slot][k],
              (n) => change({ options: { ...a.options, [slot]: { ...a.options[slot], [k]: n } } }),
              names[slot] + ' ',
            )}
          </div>
        ))}
      </div>
    )
  }
  return (
    <>
      <div className="setup-modes">
        <SwitchGroup className="tabs" label="模型分配方式">
          <button type="button" aria-pressed={shared} onClick={() => change({ mode: 'shared' })}>
            统一模型
          </button>
          <button type="button" aria-pressed={!shared} onClick={() => change({ mode: 'separate' })}>
            按模块分配
          </button>
        </SwitchGroup>
        <small>
          {shared
            ? 'Pi Engine、Planner 和 Worker 共用以下模型与参数。'
            : '为会话调度、任务规划和执行分别选择模型。'}
        </small>
      </div>
      {shared ? row('shared') : keys(roles).map(row)}
      <section className="setup-section">
        <h2>默认任务预算</h2>
        <div className="setup-trio">
          {keys(budgets).map((k) => (
            <div key={k}>
              {numberField('defaults.' + k, k, budgets[k], defaults[k], (n) =>
                update({ ...value, defaults: { ...defaults, [k]: n } }),
              )}
              <small className="setup-tip">{limits[k].join(' – ')}</small>
            </div>
          ))}
        </div>
        <small>预算按单个任务计算，新建任务时可单独调整。</small>
      </section>
    </>
  )
}
