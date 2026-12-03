// 自定义封面 / 插图风格「试生成样图」时的生图模型选择。
// 默认沿用设置里的全局选择；弹窗里可以临时换一个服务商 + 模型，只影响这次试生成，不写回全局设置。
import { COVER_MODELS, COVER_PROVIDER_META, providerFormats } from './cover-options.js'

/**
 * 列出某个服务商可选的生图模型。
 * @param {string} provider - 服务商 id。
 * @returns {Array<{id: string, name: string}>} 该服务商支持的模型。
 */
export function coverModelsFor(provider) {
  return COVER_MODELS.filter(model => model.provider === provider).map(model => ({ id: model.id, name: model.name }))
}

/**
 * 解析本次试生成要用的生图服务商与模型。
 * 请求里给了就用请求的（临时覆盖），没给就沿用设置里的全局选择。
 * @param {object} settings - 工作区设置。
 * @param {object} [override] - 临时覆盖：{ provider, model }。
 * @returns {{provider: string, model: string, meta: object, baseUrl: string, format: string}} 解析结果。
 * @throws {Error} 提供方或模型不合法时抛出 400。
 */
export function resolveCoverGenerationChoice(settings, override = {}) {
  const provider = override?.provider || settings?.coverProvider || 'ark'
  const meta = Object.hasOwn(COVER_PROVIDER_META, provider) ? COVER_PROVIDER_META[provider] : null
  if (!meta) throw Object.assign(new Error('请选择有效的生图提供方。'), { status: 400 })

  const models = coverModelsFor(provider)
  const wanted = override?.model
  let model = wanted || settings?.[meta.modelField]
  if (wanted && !models.some(item => item.id === wanted)) {
    throw Object.assign(new Error('请选择该提供方支持的有效生图模型。'), { status: 400 })
  }
  if (!model || !models.some(item => item.id === model)) model = models[0]?.id ?? ''

  return {
    provider,
    model,
    meta,
    baseUrl: meta.baseUrlField ? settings?.[meta.baseUrlField] ?? '' : '',
    format: providerFormats(provider)[0] || 'png',
  }
}
