// 图床入口：把「上传本地图片 / 插入正文插图 / 转存飞书图片」统一分派到当前配置的图床。
import { createHash } from 'node:crypto'
import { DEFAULT_IMAGE_HOST_PROVIDER, getImageHostProvider } from './image-hosts/index.js'
import { detectImageFormat, downloadImage, fail, MAX_LOCAL_IMAGE } from './image-hosts/shared.js'

export { detectImageFormat, MAX_LOCAL_IMAGE }

/**
 * 取出当前图床适配器，并检查凭证是否配全。
 * @param {object} config - 图床配置。
 * @param {string} action - 没配好时提示的后续动作，例如「上传本地图片」。
 * @returns {object} 图床适配器。
 */
function resolveProvider(config, action) {
  const provider = getImageHostProvider(config?.provider || DEFAULT_IMAGE_HOST_PROVIDER)
  if (!provider) throw fail(`不支持的图床：${config?.provider}。`, 400)
  if (!provider.ready(config)) throw fail(`请先在设置中配置 ${provider.label}，再${action}。`, 400)
  return provider
}

/**
 * 上传本地图片（正文明细、参考照片、备稿截图都走这里）。
 * @param {Buffer} image - 图片字节。
 * @param {object} config - 图床配置。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadLocalImage(image, config, fetchImpl = fetch) {
  const provider = resolveProvider(config, '上传本地图片')
  if (!Buffer.isBuffer(image) || image.length > MAX_LOCAL_IMAGE) {
    throw fail('本地图片不能超过 10 MB。', 400)
  }
  const format = detectImageFormat(image)
  if (!format) throw fail('请选择 PNG、JPEG、GIF 或 WebP 图片。', 400)
  return provider.uploadBytes(config, {
    bytes: image,
    contentType: format.mimeType,
    ext: format.ext,
    filename: `local.${format.ext}`,
    name: `local-${createHash('sha256').update(image).digest('hex')}`,
    overwrite: false,
    action: '本地图片',
  }, fetchImpl)
}

/**
 * 上传正文插图。同一张插图重传会覆盖同一份图床资源。
 * @param {Buffer} image - PNG 字节。
 * @param {object} config - 图床配置。
 * @param {{ articleId: string, assetId: string }} meta - 稿件与插图标识。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadInlineImage(image, config, { articleId, assetId }, fetchImpl = fetch) {
  const provider = resolveProvider(config, '插入正文插图')
  if (!Buffer.isBuffer(image) || image.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
    throw fail('本机插图文件无效，请重新生成后再试。', 400)
  }
  const suffix = createHash('sha256').update(`${articleId}:${assetId}`).digest('hex')
  return provider.uploadBytes(config, {
    bytes: image,
    contentType: 'image/png',
    ext: 'png',
    filename: `${assetId}.png`,
    name: `inline-${suffix}`,
    overwrite: true,
    action: '插图',
    hint: '；同一插图重传会覆盖同一图床资源',
  }, fetchImpl)
}

/**
 * 转存一张外链图片。
 * Cloudinary 可以直接按 URL 抓取；对象存储没有这个接口，先下载再上传。
 * @param {object} provider - 图床适配器。
 * @param {object} config - 图床配置。
 * @param {string} url - 原图地址。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
async function uploadRemoteImage(provider, config, url, fetchImpl) {
  const name = `feishu-${createHash('sha256').update(url).digest('hex')}`
  if (provider.uploadRemote) return provider.uploadRemote(config, { url, name, overwrite: false }, fetchImpl)
  const bytes = await downloadImage(url, fetchImpl)
  const format = detectImageFormat(bytes)
  if (!format) throw fail('这张图片的格式无法识别（只支持 PNG、JPEG、GIF 或 WebP）。')
  return provider.uploadBytes(config, {
    bytes,
    contentType: format.mimeType,
    ext: format.ext,
    filename: `feishu.${format.ext}`,
    name,
    overwrite: false,
  }, fetchImpl)
}

/**
 * 批量转存飞书图片，最多 4 张并发。
 * @param {string[]} urls - 飞书图片地址。
 * @param {object} config - 图床配置。
 * @param {Function} progress - 每张图的回调 (url, result)。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string | null>} 失败时返回一条提示，成功返回 null。
 */
export async function transferFeishuImages(urls, config, progress, fetchImpl = fetch) {
  const provider = resolveProvider(config, '重试图片转存')
  let next = 0
  const failures = []
  async function worker() {
    while (next < urls.length) {
      const index = next++
      const url = urls[index]
      let result
      try {
        result = await uploadRemoteImage(provider, config, url, fetchImpl)
      } catch (error) {
        const detail = error.status === 502 ? error.message : `连接 ${provider.label} 失败或超时，请重试。`
        failures.push({ index, detail })
      }
      progress(url, result)
    }
  }
  await Promise.all(Array.from({ length: Math.min(urls.length, 4) }, worker))
  const first = failures.sort((a, b) => a.index - b.index)[0]
  return first ? `第 ${first.index + 1} 张飞书图片转存失败：${first.detail}` : null
}
