// 「当前模型不支持识图」的统一提示条：点名可切换的识图模型，并提供一键切换。
import React from 'react'
import { saveSettings, toast, useStudio } from './state.js'
import { visionCapableCandidates } from './vision-notice.js'

/**
 * 提示当前模型不支持识图，并给出可切换的目标。
 * @param {object} props - 组件属性。
 * @param {boolean|null} props.visionSupport - 当前模型是否支持识图；null 表示未声明，不提示。
 * @param {Array} props.visionModels - 服务端给的识图模型候选。
 * @param {string} [props.subject] - 操作对象描述，如「参考封面图」。
 * @param {string} [props.className] - 附加样式类名。
 */
export function VisionUnsupportedNotice({ visionSupport, visionModels, subject = '参考图', className = '' }) {
  const [switching, setSwitching] = React.useState(false)
  const candidates = visionCapableCandidates(visionModels)
  const current = useStudio(s => s.settings?.model ?? null)

  if (visionSupport !== false) return null

  const switchTo = async (candidate) => {
    if (switching) return
    setSwitching(true)
    const ok = await saveSettings({ model: { provider: candidate.provider, model: candidate.model } })
    setSwitching(false)
    if (ok) toast(`已切换到 ${candidate.name}`)
  }

  return (
    <div className={`ws-warn ws-small ${className}`.trim()} role="status">
      <div>
        当前模型不支持识图，无法模仿{subject}。请切换到支持视觉的多模态模型，或移除图片仅用下方文字诉求创建。
      </div>
      {candidates.length ? (
        <div className="ws-vision-switch">
          <span className="ws-muted">可切换到：</span>
          {candidates.map(candidate => {
            const on = current?.provider === candidate.provider && current?.model === candidate.model
            return (
              <button
                key={`${candidate.provider}:${candidate.model}`}
                type="button"
                className="ws-btn"
                disabled={switching || on}
                onClick={() => void switchTo(candidate)}
              >
                {candidate.name}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
