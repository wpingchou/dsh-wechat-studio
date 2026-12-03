// 自定义封面 / 插图风格「试生成样图」时的生图模型选择器：纯逻辑，便于单测。
// 只影响这一次试生成，不写回全局设置；没配密钥的服务商置灰并标注「未配置」。

// 服务商 id → 设置里的模型字段名（与服务端 cover-options.js 的 modelField 对应）
export const COVER_MODEL_FIELDS = {
  ark: 'arkModel',
  bailian: 'bailianModel',
  minimax: 'minimaxModel',
  gemini: 'geminiModel',
  openai: 'openaiModel',
}

/**
 * 从服务端给的清单里挑出当前可用（已配密钥）的服务商。
 * @param {Array} providers - 服务商清单。
 * @returns {Array} 可用服务商。
 */
export function availableCoverProviders(providers) {
  return (providers ?? []).filter(p => p && p.id && p.keySet)
}

/**
 * 解析出某个服务商下的默认模型：优先用全局设置里给这个服务商配的模型，否则取第一个。
 * @param {object} provider - 服务商条目。
 * @param {object} settings - 当前设置。
 * @returns {string} 模型 id。
 */
export function defaultModelFor(provider, settings) {
  const models = provider?.models ?? []
  if (!models.length) return ''
  const field = COVER_MODEL_FIELDS[provider.id]
  const saved = field ? settings?.[field] : ''
  return models.some(m => m.id === saved) ? saved : models[0].id
}
