// UCloud US3 对象存储适配器。
// 签名算法依据 UCloud 官方文档「API 签名算法」：
//   signstring = HTTP-Verb + "\n" + Content-MD5 + "\n" + Content-Type + "\n" + Date
//                + "\n" + CanonicalizedUCloudHeaders + CanonicalizedResource
//   Signature = Base64(HMAC-SHA1(私钥, signstring))
//   Authorization: UCloud <公钥>:<签名>
import { base64, hmacSha1 } from './sign.js'
import { fail, prefixOf } from './shared.js'

export const id = 'ucloud-us3'
export const label = 'UCloud US3'
export const description = '国内对象存储，配合 CDN 加速域名使用。'
export const link = 'https://console.ucloud.cn/ufile/overview'
export const linkLabel = 'UCloud 控制台'

export const fields = [
  { key: 'accessKeyId', label: '公钥', placeholder: '公钥（PublicKey）' },
  { key: 'accessKeySecret', label: '私钥', secret: true, placeholder: '' },
  { key: 'bucket', label: '空间名', placeholder: 'my-space' },
  { key: 'region', label: '地域', placeholder: 'cn-bj', help: '填地域代码，例如 cn-bj（北京）、cn-sh（上海）、cn-gz（广州）。' },
  { key: 'endpoint', label: 'Endpoint 域名', placeholder: 'cn-bj.ufileos.com（留空按地域拼）' },
  { key: 'domain', label: '自定义访问域名', placeholder: 'img.example.com（留空用 Bucket 默认域名）' },
  { key: 'prefix', label: '路径前缀', placeholder: 'dsh-wechat-studio' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.accessKeyId && config?.accessKeySecret && config?.bucket && String(config?.region ?? '').trim())
}

/** Endpoint 域名：默认按地域拼成 `<region>.ufileos.com`。 */
export function endpointHost(config) {
  const custom = String(config?.endpoint ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  if (custom) return custom
  return `${String(config?.region ?? '').trim()}.ufileos.com`
}

/** 实际上传用的 Host（Bucket 走子域名形式）。 */
export function uploadHost(config) {
  const bucket = String(config?.bucket ?? '').trim()
  const endpoint = endpointHost(config)
  return endpoint.startsWith(`${bucket}.`) ? endpoint : `${bucket}.${endpoint}`
}

/** 对象键：`前缀/名字.扩展名`。 */
export function objectKey(config, { name, ext }) {
  return `${prefixOf(config)}/${name}.${ext}`
}

/** 公开访问地址：优先用自定义域名，否则用 Bucket 默认域名。 */
export function publicUrl(config, key) {
  const domain = String(config?.domain ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  return `https://${domain || uploadHost(config)}/${key}`
}

/**
 * 生成 US3 签名。
 * @param {object} params - { publicKey, privateKey, method, bucket, key, contentType, date, headers }。
 * @returns {{ authorization: string, signature: string, stringToSign: string }} 签名结果。
 */
export function sign({ publicKey, privateKey, method = 'PUT', bucket, key, contentType = '', date, headers = {} } = {}) {
  // x-uc- 开头的请求头要参与签名，按名字升序排
  const canonicalizedHeaders = Object.entries(headers)
    .filter(([name]) => name.toLowerCase().startsWith('x-uc-'))
    .map(([name, value]) => [name.toLowerCase(), String(value).trim()])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([name, value]) => `${name}:${value}\n`)
    .join('')
  const canonicalizedResource = `/${bucket}/${key}`
  const stringToSign = `${method}\n\n${contentType}\n${date}\n${canonicalizedHeaders}${canonicalizedResource}`
  const signature = base64(hmacSha1(privateKey, stringToSign))
  return { authorization: `UCloud ${publicKey}:${signature}`, signature, stringToSign }
}

/**
 * 上传本地图片字节。
 * @param {object} config - US3 配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, ext, action = '图片' }, fetchImpl = fetch) {
  const key = objectKey(config, { name, ext })
  const bucket = String(config.bucket).trim()
  const date = new Date().toUTCString()
  const { authorization } = sign({
    publicKey: config.accessKeyId,
    privateKey: config.accessKeySecret,
    method: 'PUT',
    bucket,
    key,
    contentType,
    date,
  })
  const res = await fetchImpl(`https://${uploadHost(config)}/${key}`, {
    method: 'PUT',
    headers: { authorization, date, 'content-type': contentType },
    body: bytes,
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const detail = text.trim().slice(0, 200)
    if (res.status === 401 || res.status === 403) {
      throw fail(`UCloud US3 拒绝了上传（HTTP ${res.status}），请检查公钥、私钥与空间名${detail ? `：${detail}` : ''}。`)
    }
    throw fail(`UCloud US3 上传${action}失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}。`)
  }
  await res.body?.cancel().catch(() => {})
  return publicUrl(config, key)
}
