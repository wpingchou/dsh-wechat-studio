// 自定义封面 / 插图风格「试生成样图」时的生图服务商 + 模型选择。
// 只影响这一次试生成，不写回全局设置；没配密钥的服务商置灰并标注「未配置」。
import React from 'react'
import { useStudio } from './state.js'
import { availableCoverProviders, defaultModelFor } from './cover-generation-picker.js'

/**
 * 生图模型选择器：服务商下拉 + 模型下拉。
 * @param {object} props - 组件属性。
 * @param {string} props.provider - 当前选中的服务商 id。
 * @param {string} props.model - 当前选中的模型 id。
 * @param {Function} props.onChange - 变更回调：(next: {provider, model}) => void。
 * @param {boolean} [props.disabled] - 是否禁用。
 */
export function CoverGenerationPicker({ provider, model, onChange, disabled = false }) {
  const settings = useStudio(s => s.settings)
  const providers = settings?.coverProviders ?? []
  const usable = availableCoverProviders(providers)
  const current = providers.find(p => p.id === provider) ?? null
  const models = current?.models ?? []
  const chosenModel = models.some(m => m.id === model) ? model : defaultModelFor(current, settings)

  if (!providers.length) return null

  return (
    <div className="ws-cover-gen-picker">
      <label className="ws-field">
        <span>生图服务商</span>
        <select
          value={provider}
          disabled={disabled}
          onChange={e => {
            const next = providers.find(p => p.id === e.target.value)
            onChange({ provider: e.target.value, model: defaultModelFor(next, settings) })
          }}
        >
          {providers.map(p => (
            <option key={p.id} value={p.id} disabled={!p.keySet}>
              {p.name}{p.keySet ? '' : '（未配置）'}
            </option>
          ))}
        </select>
      </label>
      <label className="ws-field">
        <span>生图模型</span>
        <select
          value={chosenModel}
          disabled={disabled || !models.length}
          onChange={e => onChange({ provider, model: e.target.value })}
        >
          {models.map(m => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      </label>
      {current && !current.keySet ? (
        <small className="ws-warn ws-small">该服务商还没配 API Key，请到「设置 → 生图模型」里配置后再试生成。</small>
      ) : null}
      {usable.length === 0 ? (
        <small className="ws-warn ws-small">还没有已配置 API Key 的生图服务商，请先到「设置 → 生图模型」里配置。</small>
      ) : null}
    </div>
  )
}
