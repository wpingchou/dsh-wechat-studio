// 阿里云 OSS 图床适配器（V4 签名，OSS4-HMAC-SHA256）。
// 签名算法依据阿里云官方文档「Include a V4 signature in the Authorization request header」。
import { hmacSha256, hmacSha256Hex, sha256Hex, uriEncodePath } from './sign.js'
import { fail, parseXmlError, prefixOf } from './shared.js'

export const id = 'aliyun-oss'
export const label = '阿里云 OSS'
export const description = '国内访问速度快，适合公众号正文图片。'
export const link = 'https://ram.console.aliyun.com/manage/ak'
export const linkLabel = '阿里云 AccessKey'

export const fields = [
  { key: 'accessKeyId', label: 'AccessKey ID', placeholder: 'LTAI5t…' },
  { key: 'accessKeySecret', label: 'AccessKey Secret', secret: true, placeholder: '' },
  { key: 'bucket', label: 'Bucket', placeholder: 'my-bucket' },
  { key: 'region', label: '地域', placeholder: 'cn-hangzhou', help: '填地域 ID，例如 cn-hangzhou；不要带 oss- 前缀。' },
  { key: 'endpoint', label: '自定义 Endpoint', placeholder: 'oss-cn-hangzhou.aliyuncs.com（留空用默认）' },
  { key: 'domain', label: '自定义访问域名', placeholder: 'img.example.com（留空用 Bucket 默认域名）' },
  { key: 'prefix', label: '路径前缀', placeholder: 'dsh-wechat-studio' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.accessKeyId && config?.accessKeySecret && config?.bucket && signingRegion(config))
}

/** 签名用的地域 ID：OSS 的 endpoint 里带 oss- 前缀，签名时不带。 */
export function signingRegion(config) {
  const value = String(config?.region ?? '').trim().toLowerCase()
  return value.startsWith('oss-') ? value.slice(4) : value
}

function endpointHost(config) {
  const custom = String(config?.endpoint ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  if (custom) return custom
  return `oss-${signingRegion(config)}.aliyuncs.com`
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
 * 生成 OSS V4 签名。
 * @param {object} params - 签名参数。
 * @returns {{ authorization: string, canonicalRequest: string, stringToSign: string, signature: string }} 签名结果。
 */
export function signV4({
  method = 'PUT',
  bucket,
  key,
  region,
  accessKeyId,
  accessKeySecret,
  headers = {},
  additionalHeaders = [],
  payloadHash = 'UNSIGNED-PAYLOAD',
  dateTime,
} = {}) {
  const canonicalUri = uriEncodePath(`/${bucket}/${key}`)
  const canonicalHeaders = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), String(value).trim()])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([name, value]) => `${name}:${value}\n`)
    .join('')
  const additional = additionalHeaders.map(name => name.toLowerCase()).sort().join(';')
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, additional, payloadHash].join('\n')
  const day = dateTime.slice(0, 8)
  const scope = `${day}/${region}/oss/aliyun_v4_request`
  const stringToSign = ['OSS4-HMAC-SHA256', dateTime, scope, sha256Hex(canonicalRequest)].join('\n')
  const dateKey = hmacSha256(`aliyun_v4${accessKeySecret}`, day)
  const regionKey = hmacSha256(dateKey, region)
  const serviceKey = hmacSha256(regionKey, 'oss')
  const signingKey = hmacSha256(serviceKey, 'aliyun_v4_request')
  const signature = hmacSha256Hex(signingKey, stringToSign)
  const authorization = additional
    ? `OSS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, AdditionalHeaders=${additional}, Signature=${signature}`
    : `OSS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, Signature=${signature}`
  return { authorization, canonicalRequest, stringToSign, signature }
}

function errorMessage(text, status, action) {
  const { code, message } = parseXmlError(text)
  if (code === 'SignatureDoesNotMatch') return '阿里云 OSS 签名不匹配，请检查 AccessKey 与地域是否填对。'
  if (code === 'InvalidAccessKeyId') return '阿里云 OSS 拒绝了 AccessKey ID，请检查设置。'
  if (code === 'AccessDenied') return '阿里云 OSS 没有写入权限，请检查 Bucket 权限与 RAM 策略。'
  if (code === 'NoSuchBucket') return '阿里云 OSS 找不到这个 Bucket，请检查 Bucket 名称。'
  if (code === 'RequestTimeTooSkewed') return '阿里云 OSS 认为本机时间偏差过大，请校准系统时间。'
  return `阿里云 OSS 上传${action}失败（HTTP ${status}${code ? `，${code}` : ''}）${message ? `：${message}` : ''}。`
}

/**
 * 上传本地图片字节。
 * @param {object} config - OSS 配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, ext, action = '图片' }, fetchImpl = fetch) {
  const key = objectKey(config, { name, ext })
  const dateTime = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const headers = {
    'content-type': contentType,
    'x-oss-date': dateTime,
    'x-oss-content-sha256': 'UNSIGNED-PAYLOAD',
  }
  const { authorization } = signV4({
    method: 'PUT',
    bucket: String(config.bucket).trim(),
    key,
    region: signingRegion(config),
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    headers,
    dateTime,
  })
  const res = await fetchImpl(`https://${uploadHost(config)}/${key}`, {
    method: 'PUT',
    headers: { ...headers, authorization },
    body: bytes,
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw fail(errorMessage(text, res.status, action))
  }
  await res.body?.cancel().catch(() => {})
  return publicUrl(config, key)
}
