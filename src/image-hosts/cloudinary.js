// Cloudinary 图床适配器。
// 保持旧版行为不变：public_id 用 `前缀/名字`（不带扩展名），由 Cloudinary 依据文件内容判断格式。
import { createHash } from 'node:crypto'
import { fail, prefixOf } from './shared.js'

export const id = 'cloudinary'
export const label = 'Cloudinary'
export const description = '海外图床，跨网络访问稳定，国内访问速度一般。'
export const link = 'https://console.cloudinary.com/settings/api-keys'
export const linkLabel = 'Cloudinary API Keys'

export const fields = [
  { key: 'cloudName', label: 'Cloud Name', placeholder: 'demo' },
  { key: 'apiKey', label: 'API Key', placeholder: '' },
  { key: 'apiSecret', label: 'API Secret', secret: true, placeholder: '' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.cloudName && config?.apiKey && config?.apiSecret)
}

function publicId(config, name) {
  return `${prefixOf(config)}/${name}`
}

function signature(config, publicIdValue, timestamp, overwrite) {
  return createHash('sha256')
    .update(`overwrite=${overwrite ? 'true' : 'false'}&public_id=${publicIdValue}&timestamp=${timestamp}${config.apiSecret}`)
    .digest('hex')
}

function assertSecureUrl(result) {
  if (typeof result !== 'string' || !/^https:\/\/res\.cloudinary\.com\/[a-zA-Z0-9_.~%/,-]+$/.test(result)) {
    throw fail('Cloudinary 没有返回可验证的 HTTPS 图片地址，请重试。')
  }
  return result
}

/**
 * 上传本地图片字节。
 * @param {object} config - Cloudinary 配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext, overwrite }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, overwrite, action = '图片', hint = '' }, fetchImpl = fetch) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const publicIdValue = publicId(config, name)
  const form = new FormData()
  for (const [key, value] of Object.entries({
    api_key: config.apiKey,
    timestamp,
    signature: signature(config, publicIdValue, timestamp, overwrite),
    public_id: publicIdValue,
    overwrite: overwrite ? 'true' : 'false',
  })) {
    form.set(key, value)
  }
  form.set('file', new Blob([bytes], { type: contentType }), filename)
  const res = await fetchImpl(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(30_000), redirect: 'error',
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    if (res.status === 401 || res.status === 403) throw fail('Cloudinary 鉴权失败，请检查 API Key 和 API Secret。')
    throw fail(`Cloudinary 上传${action}失败（HTTP ${res.status}），请重试${hint}。`)
  }
  const { secure_url: result } = await res.json()
  return assertSecureUrl(result)
}

/**
 * 直接把外链交给 Cloudinary 去抓取（它支持按 URL 上传，不用本地下载）。
 * @param {object} config - Cloudinary 配置。
 * @param {object} payload - { url, name, overwrite }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadRemote(config, { url, name, overwrite }, fetchImpl = fetch) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const publicIdValue = publicId(config, name)
  const form = new FormData()
  for (const [key, value] of Object.entries({
    file: url,
    api_key: config.apiKey,
    timestamp,
    signature: signature(config, publicIdValue, timestamp, overwrite),
    public_id: publicIdValue,
    overwrite: overwrite ? 'true' : 'false',
  })) {
    form.set(key, value)
  }
  const res = await fetchImpl(`https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(20_000), redirect: 'error',
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    if (res.status === 401 || res.status === 403) throw fail('Cloudinary 拒绝了上传，请检查设置中的 API Key 和 API Secret。')
    throw fail(`Cloudinary 未能转存图片（HTTP ${res.status}）。请从飞书重新复制 Markdown 后再试。`)
  }
  const { secure_url: result } = await res.json()
  return assertSecureUrl(result)
}
