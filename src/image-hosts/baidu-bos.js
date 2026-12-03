// 百度云 BOS 对象存储适配器。
// BOS 兼容 AWS Signature Version 4（S3 协议），官方文档「Compatible Signature Authentication」有说明。
//   Authorization: AWS4-HMAC-SHA256 Credential=<AK>/<date>/<region>/s3/aws4_request,
//                   SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=<hex>
import { hmacSha256, hmacSha256Hex, sha256Hex, uriEncodePath } from './sign.js'
import { fail, prefixOf } from './shared.js'

export const id = 'baidu-bos'
export const label = '百度智能云 BOS'
export const description = '国内对象存储，与百度智能云其它服务同账号。'
export const link = 'https://cloud.baidu.com/product/bos.html'
export const linkLabel = '百度智能云 BOS'

export const fields = [
  { key: 'accessKeyId', label: 'Access Key ID', placeholder: 'AK...' },
  { key: 'accessKeySecret', label: 'Secret Access Key', secret: true, placeholder: '' },
  { key: 'bucket', label: 'Bucket', placeholder: 'my-bucket' },
  { key: 'region', label: '地域', placeholder: 'bj', help: '填地域代码：bj（北京）、bd（保定）、su（苏州）、gz（广州）、fwh（武汉）、hkg（香港）。' },
  { key: 'domain', label: '自定义访问域名', placeholder: 'img.example.com（留空用 Bucket 默认域名）' },
  { key: 'prefix', label: '路径前缀', placeholder: 'dsh-wechat-studio' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.accessKeyId && config?.accessKeySecret && config?.bucket && String(config?.region ?? '').trim())
}

/** 上传接口：官方示例用 path 风格（s3.<region>.bcebos.com/<bucket>/<key>）。 */
export function uploadUrl(config, key) {
  const bucket = String(config?.bucket ?? '').trim()
  const region = String(config?.region ?? '').trim()
  return `https://s3.${region}.bcebos.com/${bucket}/${key}`
}

/** 公开访问地址：优先用自定义域名，否则用 Bucket 的子域名形式。 */
export function publicUrl(config, key) {
  const domain = String(config?.domain ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  const bucket = String(config?.bucket ?? '').trim()
  const region = String(config?.region ?? '').trim()
  return `https://${domain || `${bucket}.${region}.bcebos.com`}/${key}`
}

/** 对象键：`前缀/名字.扩展名`。 */
export function objectKey(config, { name, ext }) {
  return `${prefixOf(config)}/${name}.${ext}`
}

/**
 * 生成 AWS Signature Version 4 签名（BOS 的 S3 兼容模式）。
 * @param {object} params - 签名参数。
 * @returns {{ authorization: string, signature: string, canonicalRequest: string, stringToSign: string }} 签名结果。
 */
export function signV4({
  method = 'PUT',
  bucket,
  key,
  region,
  accessKeyId,
  accessKeySecret,
  host,
  amzDate,
  payloadHash,
  headers = {},
  canonicalUri: canonicalUriOverride,
} = {}) {
  const dateStamp = amzDate.slice(0, 8)
  const canonicalUri = canonicalUriOverride ?? uriEncodePath(`/${bucket}/${key}`)
  const canonicalHeaders = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), String(value).trim()])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([name, value]) => `${name}:${value}\n`)
    .join('')
  const signedHeaders = canonicalHeaders.split('\n').filter(Boolean).map(line => line.slice(0, line.indexOf(':'))).join(';')
  const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/${region}/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const dateKey = hmacSha256(`AWS4${accessKeySecret}`, dateStamp)
  const regionKey = hmacSha256(dateKey, region)
  const serviceKey = hmacSha256(regionKey, 's3')
  const signingKey = hmacSha256(serviceKey, 'aws4_request')
  const signature = hmacSha256Hex(signingKey, stringToSign)
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return { authorization, signature, canonicalRequest, stringToSign }
}

/**
 * 上传本地图片字节。
 * @param {object} config - BOS 配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, ext, action = '图片' }, fetchImpl = fetch) {
  const key = objectKey(config, { name, ext })
  const bucket = String(config.bucket).trim()
  const region = String(config.region).trim()
  const host = `s3.${region}.bcebos.com`
  const amzDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const payloadHash = sha256Hex(bytes)
  const { authorization } = signV4({
    method: 'PUT',
    bucket,
    key,
    region,
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    host,
    amzDate,
    payloadHash,
    headers: {
      host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      'content-type': contentType,
    },
  })
  const res = await fetchImpl(uploadUrl(config, key), {
    method: 'PUT',
    headers: {
      authorization,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      'content-type': contentType,
    },
    body: bytes,
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const code = /<Code>([^<]*)<\/Code>/i.exec(text)?.[1]?.trim() ?? ''
    const message = /<Message>([^<]*)<\/Message>/i.exec(text)?.[1]?.trim() ?? ''
    if (code === 'SignatureDoesNotMatch') throw fail('百度智能云 BOS 签名不匹配，请检查 Access Key 与地域。')
    if (code === 'InvalidAccessKeyId') throw fail('百度智能云 BOS 拒绝了 Access Key，请检查设置。')
    if (code === 'AccessDenied') throw fail('百度智能云 BOS 没有写入权限，请检查 Bucket 权限。')
    throw fail(`百度智能云 BOS 上传${action}失败（HTTP ${res.status}${code ? `，${code}` : ''}）${message ? `：${message}` : ''}。`)
  }
  await res.body?.cancel().catch(() => {})
  return publicUrl(config, key)
}
