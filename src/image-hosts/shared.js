// 图床适配器共用的常量与小工具：格式识别、对象前缀、下载原图、错误对象。

export const MAX_LOCAL_IMAGE = 10 * 1024 * 1024

/** 对象存储里的默认路径前缀，和旧版 Cloudinary 的 public_id 前缀保持一致。 */
export const DEFAULT_IMAGE_HOST_PREFIX = 'dsh-wechat-studio'

/** 统一的错误对象：status 会被宿主转成 HTTP 状态码。 */
export const fail = (message, status = 502) => Object.assign(new Error(message), { status })

/**
 * 按文件头魔数识别图片格式（PNG / JPEG / GIF / WebP），不信任扩展名或 MIME。
 * @param {Buffer} image - 原始图片字节。
 * @returns {{ ext: 'png'|'jpg'|'gif'|'webp', mimeType: string } | null} 识别结果。
 */
export function detectImageFormat(image) {
  if (!Buffer.isBuffer(image)) return null
  if (image.length >= 8 && image.toString('hex', 0, 8) === '89504e470d0a1a0a') {
    return { ext: 'png', mimeType: 'image/png' }
  }
  if (image.length >= 3 && image.toString('hex', 0, 3) === 'ffd8ff') {
    return { ext: 'jpg', mimeType: 'image/jpeg' }
  }
  if (image.length >= 6 && ['GIF87a', 'GIF89a'].includes(image.toString('ascii', 0, 6))) {
    return { ext: 'gif', mimeType: 'image/gif' }
  }
  if (image.length >= 12 && image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP') {
    return { ext: 'webp', mimeType: 'image/webp' }
  }
  return null
}

/**
 * 把用户填的路径前缀收拾成安全的对象键前缀：只保留字母、数字、点、下划线、短横线和 `/`。
 * @param {object} config - 图床配置。
 * @returns {string} 形如 `dsh-wechat-studio` 的前缀。
 */
export function prefixOf(config) {
  const raw = String(config?.prefix ?? '').trim()
  const cleaned = raw
    .split('/')
    .map(part => part.replace(/[^A-Za-z0-9._-]/g, ''))
    .filter(Boolean)
    .join('/')
  return cleaned || DEFAULT_IMAGE_HOST_PREFIX
}

/**
 * 下载一张外链图片（飞书图片转存时用）。
 * 对象存储没有「按 URL 转存」的接口，只能先把图抓到本地再上传。
 * @param {string} url - 原图地址。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<Buffer>} 图片字节。
 */
export async function downloadImage(url, fetchImpl = fetch) {
  let res
  try {
    res = await fetchImpl(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow' })
  } catch (err) {
    throw fail(`下载原图失败（${err?.message ?? '网络错误'}），请重试。`)
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw fail(`下载原图失败（HTTP ${res.status}），链接可能已过期，请从飞书重新复制 Markdown。`)
  }
  const buffer = Buffer.from(await res.arrayBuffer())
  if (!buffer.length) throw fail('下载到的原图是空文件，请重试。')
  return buffer
}

/**
 * 从三家云服务的 XML 错误体里取出可读信息。
 * @param {string} text - 响应体文本。
 * @returns {{ code: string, message: string }} 错误码与原始说明。
 */
export function parseXmlError(text) {
  const code = /<Code>([^<]*)<\/Code>/i.exec(text ?? '')?.[1]?.trim() ?? ''
  const message = /<Message>([^<]*)<\/Message>/i.exec(text ?? '')?.[1]?.trim() ?? ''
  return { code, message }
}
