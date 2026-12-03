// 生图服务密钥的解析顺序：
// 1) DeepSeek Harness 的凭据服务（宿主里已经托管的密钥，用户不用再手填一遍）
// 2) 环境变量
// 3) 插件设置里手填的（工作区级覆盖）
// 密钥本身永远不落到设置文件里，也不回传给页面。
import { COVER_CREDENTIAL_REFS, providerMeta } from './cover-options.js'

/**
 * 问 DSH 凭据服务要一把密钥。宿主没有这个服务时安静跳过。
 * @param {object} meta - 提供方元信息。
 * @param {object} ctx - 插件上下文。
 * @returns {Promise<{ key: string, source: string } | null>} 命中的密钥与来源。
 */
async function fromHostCredentials(meta, ctx) {
  const credentials = ctx?.get?.('credentials')
  if (!credentials || typeof credentials.resolve !== 'function') return null
  for (const ref of meta.credentialRefs ?? []) {
    try {
      const hit = await credentials.resolve(ref)
      const value = String(hit?.value ?? '').trim()
      if (value) return { key: value, source: `host:${ref}` }
    } catch {
      // 凭据服务不可用就继续往后面的来源找，不影响其它提供方
    }
  }
  return null
}

/**
 * 解析某个生图提供方可用的密钥。
 * @param {object} meta - 提供方元信息（providerMeta 的返回值）。
 * @param {object} settings - 工作区设置。
 * @param {object} [ctx] - 插件上下文（宿主里带凭据服务时用得上）。
 * @param {object} [env] - 环境变量，默认取 process.env。
 * @returns {Promise<{ key: string, source: string }>} 密钥与来源说明；没有时 key 为空串。
 */
export async function resolveProviderKey(meta, settings, ctx, env = process.env) {
  const hosted = await fromHostCredentials(meta, ctx)
  if (hosted) return hosted
  for (const name of [meta.envKey, ...(meta.envKeys ?? [])]) {
    const value = String(env?.[name] ?? '').trim()
    if (value) return { key: value, source: `env:${name}` }
  }
  const manual = String(settings?.[meta.keyField] ?? '').trim()
  if (manual) return { key: manual, source: 'settings' }
  return { key: '', source: '' }
}

/**
 * 按提供方 id 解析密钥。
 * @param {string} provider - 提供方 id。
 * @param {object} settings - 工作区设置。
 * @param {object} [ctx] - 插件上下文。
 * @param {object} [env] - 环境变量。
 * @returns {Promise<{ key: string, source: string }>} 密钥与来源说明。
 */
export function resolveCoverProviderKey(provider, settings, ctx, env = process.env) {
  return resolveProviderKey(providerMeta(provider), settings, ctx, env)
}

/**
 * 汇总每个生图提供方「有没有可用密钥」，只回传布尔值。
 * @param {object} settings - 工作区设置。
 * @param {object} [ctx] - 插件上下文。
 * @param {object} [env] - 环境变量。
 * @returns {Promise<Record<string, boolean>>} provider id → 是否已配置。
 */
export async function resolveCoverKeySet(settings, ctx, env = process.env) {
  const out = {}
  for (const provider of Object.keys(COVER_CREDENTIAL_REFS)) {
    const meta = providerMeta(provider)
    const { key } = await resolveProviderKey(meta, settings, ctx, env)
    out[provider] = Boolean(key)
  }
  return out
}
