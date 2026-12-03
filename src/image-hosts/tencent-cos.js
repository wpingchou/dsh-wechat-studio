// 腾讯云 COS 图床适配器（HMAC-SHA1 签名，Authorization 头）。
// 签名算法依据腾讯云官方文档「对象存储 请求签名」。
import { hmacSha1Hex, sha1Hex, uriEncode, uriEncodePath } from './sign.js'
import { fail, parseXmlError, prefixOf } from './shared.js'

export const id = 'tencent-cos'
export const label = '腾讯云 COS'
export const description = '国内访问速度快，和腾讯云其它服务共用一个账号。'
export const link = 'https://console.cloud.tencent.com/cam/capi'
export const linkLabel = '腾讯云 API 密钥'

export const fields = [
  { key: 'accessKeyId', label: 'SecretId', placeholder: 'AKID…' },
  { key: 'accessKeySecret', label: 'SecretKey', secret: true, placeholder: '' },
  { key: 'bucket', label: 'Bucket（带 APPID）', placeholder: 'my-bucket-1250000000' },
  { key: 'region', label: '地域', placeholder: 'ap-shanghai' },
  { key: 'domain', label: '自定义访问域名', placeholder: 'img.example.com（留空用默认域名）' },
  { key: 'prefix', label: '路径前缀', placeholder: 'dsh-wechat-studio' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.accessKeyId && config?.accessKeySecret && config?.bucket && String(config?.region ?? '').trim())
}

/** 实际上传用的 Host。 */
export function uploadHost(config) {
  return `${String(config?.bucket ?? '').trim()}.cos.${String(config?.region ?? '').trim()}.myqcloud.com`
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
 * 生成 COS 签名。
 * @param {object} params - 签名参数。
 * @returns {{ authorization: string, httpString: string, stringToSign: string, signature: string }} 签名结果。
 */
export function sign({
  method = 'PUT',
  path,
  headers = {},
  secretId,
  secretKey,
  keyTime,
  urlParams = {},
} = {}) {
  const names = Object.keys(headers).map(name => name.toLowerCase()).sort()
  const headerList = names.join(';')
  const httpHeaders = names.map(name => `${name}=${uriEncode(headers[name])}`).join('&')
  const urlParamList = Object.keys(urlParams).map(name => name.toLowerCase()).sort()
  const httpParameters = urlParamList.map(name => `${name}=${uriEncode(urlParams[name])}`).join('&')
  const httpString = `${method.toLowerCase()}\n${uriEncodePath(path)}\n${httpParameters}\n${httpHeaders}\n`
  const stringToSign = `sha1\n${keyTime}\n${sha1Hex(httpString)}\n`
  const signKey = hmacSha1Hex(secretKey, keyTime)
  const signature = hmacSha1Hex(signKey, stringToSign)
  const authorization = [
    'q-sign-algorithm=sha1',
    `q-ak=${secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=${headerList}`,
    `q-url-param-list=${urlParamList.join(';')}`,
    `q-signature=${signature}`,
  ].join('&')
  return { authorization, httpString, stringToSign, signature }
}

function errorMessage(text, status, action) {
  const { code, message } = parseXmlError(text)
  if (code === 'SignatureDoesNotMatch') return '腾讯云 COS 签名不匹配，请检查 SecretId、SecretKey 与地域。'
  if (code === 'InvalidAccessKeyId') return '腾讯云 COS 拒绝了 SecretId，请检查设置。'
  if (code === 'AccessDenied') return '腾讯云 COS 没有写入权限，请检查 Bucket 权限与 CAM 策略。'
  if (code === 'NoSuchBucket') return '腾讯云 COS 找不到这个 Bucket，请检查 Bucket 名称。'
  return `腾讯云 COS 上传${action}失败（HTTP ${status}${code ? `，${code}` : ''}）${message ? `：${message}` : ''}。`
}

/**
 * 上传本地图片字节。
 * @param {object} config - COS 配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, ext, action = '图片' }, fetchImpl = fetch) {
  const key = objectKey(config, { name, ext })
  const host = uploadHost(config)
  const now = Math.floor(Date.now() / 1000)
  const keyTime = `${now - 60};${now + 3600}`
  const { authorization } = sign({
    method: 'PUT',
    path: `/${key}`,
    headers: { 'content-type': contentType, host },
    secretId: config.accessKeyId,
    secretKey: config.accessKeySecret,
    keyTime,
  })
  const res = await fetchImpl(`https://${host}/${key}`, {
    method: 'PUT',
    headers: { 'content-type': contentType, authorization },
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
