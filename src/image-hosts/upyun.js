// 又拍云（UPYUN）图床适配器。
// 走云存储 REST API：PUT /<bucket>/<path>，Authorization 用「签名认证」格式。
// 签名算法依据又拍云官方文档「认证鉴权」：
//   Signature = Base64(HMAC-SHA1(MD5(操作员密码), Method&URI&Date&Content-MD5))
// 非必填参数为空时，连同前面的 & 一起不参与签名计算。
import { createHash } from 'node:crypto'
import { base64, hmacSha1 } from './sign.js'
import { fail, prefixOf } from './shared.js'

export const id = 'upyun'
export const label = '又拍云'
export const description = '老牌图床，自带图片处理和 CDN，支持形如 .png/.jpg 的原图直传。'
export const link = 'https://console.upyun.com/'
export const linkLabel = '又拍云控制台'

export const fields = [
  { key: 'accessKeyId', label: '操作员名', placeholder: 'operator123', help: '在「又拍云 → 服务 → 云存储 → 操作员」里创建的操作员名，要勾上「可写入」。' },
  { key: 'accessKeySecret', label: '操作员密码', secret: true, placeholder: '' },
  { key: 'bucket', label: '空间名', placeholder: 'my-space' },
  { key: 'domain', label: '访问域名', placeholder: 'img.example.com', help: '「又拍云 → 服务 → 云存储 → 域名」里绑定的域名，用来拼出图片公开地址。' },
  { key: 'endpoint', label: '上传接口', placeholder: 'v0.api.upyun.com（留空用默认）' },
  { key: 'prefix', label: '路径前缀', placeholder: 'dsh-wechat-studio' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.accessKeyId && config?.accessKeySecret && config?.bucket && String(config?.domain ?? '').trim())
}

/** 上传接口地址。 */
export function uploadHost(config) {
  return String(config?.endpoint ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'v0.api.upyun.com'
}

/** 对象键：`前缀/名字.扩展名`。 */
export function objectKey(config, { name, ext }) {
  return `${prefixOf(config)}/${name}.${ext}`
}

/** 公开访问地址：又拍云要用绑定在空间上的域名。 */
export function publicUrl(config, key) {
  const domain = String(config?.domain ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  return `https://${domain}/${key}`
}

/**
 * 生成又拍云签名。
 * @param {object} params - { operator, password, method, uri, date, contentMd5 }。
 * @returns {{ authorization: string, signature: string, value: string }} 签名结果。
 */
export function sign({ operator, password, method = 'PUT', uri, date, contentMd5 = '' } = {}) {
  // 云存储用的是操作员密码的 MD5 值（32 位小写）作为 HMAC 密钥
  const secret = createHash('md5').update(String(password ?? '')).digest('hex')
  // 空的可选参数连同前面的 & 一起不参与签名
  const value = [method, uri, date, contentMd5].filter(part => part !== undefined && part !== null && part !== '').join('&')
  const signature = base64(hmacSha1(secret, value))
  return { authorization: `UPYUN ${operator}:${signature}`, signature, value }
}

/**
 * 上传本地图片字节。
 * @param {object} config - 又拍云配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, ext, action = '图片' }, fetchImpl = fetch) {
  const key = objectKey(config, { name, ext })
  const bucket = String(config.bucket).trim()
  const uri = `/${bucket}/${key}`
  const date = new Date().toUTCString()
  const contentMd5 = createHash('md5').update(bytes).digest('hex')
  const { authorization } = sign({
    operator: config.accessKeyId,
    password: config.accessKeySecret,
    method: 'PUT',
    uri,
    date,
    contentMd5,
  })
  const res = await fetchImpl(`https://${uploadHost(config)}${uri}`, {
    method: 'PUT',
    headers: { authorization, date, 'content-md5': contentMd5, 'content-type': contentType },
    body: bytes,
    signal: AbortSignal.timeout(30_000),
    redirect: 'error',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const detail = text.trim().slice(0, 200)
    if (res.status === 401 || res.status === 403) {
      throw fail(`又拍云拒绝了上传（HTTP ${res.status}），请检查操作员名、密码以及是否勾了「可写入」权限${detail ? `：${detail}` : ''}。`)
    }
    throw fail(`又拍云上传${action}失败（HTTP ${res.status}）${detail ? `：${detail}` : ''}。`)
  }
  await res.body?.cancel().catch(() => {})
  return publicUrl(config, key)
}
