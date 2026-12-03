// 七牛云 Kodo 图床适配器（上传凭证 + 表单直传）。
// 凭证算法依据七牛云官方 Go SDK 的 Credentials.SignWithData：
// token = AccessKey : base64url(HMAC-SHA1(SecretKey, base64url(policy))) : base64url(policy)
import { base64Url, hmacSha1 } from './sign.js'
import { fail, prefixOf } from './shared.js'

export const id = 'qiniu'
export const label = '七牛云 Kodo'
export const description = '国内老牌图床，自带 CDN 加速域名。'
export const link = 'https://portal.qiniu.com/user/key'
export const linkLabel = '七牛云密钥'

export const fields = [
  { key: 'accessKeyId', label: 'AccessKey', placeholder: '' },
  { key: 'accessKeySecret', label: 'SecretKey', secret: true, placeholder: '' },
  { key: 'bucket', label: '空间名', placeholder: 'my-space' },
  { key: 'domain', label: '访问域名', placeholder: 'my-space.clouddn.com', help: '七牛云「空间管理 → 域名」里绑定的域名，用来拼出图片公开地址。' },
  { key: 'endpoint', label: '上传接口', placeholder: 'upload.qiniup.com（留空用默认）' },
  { key: 'prefix', label: '路径前缀', placeholder: 'dsh-wechat-studio' },
]

/** 是否已经配好这个图床。 */
export function ready(config) {
  return Boolean(config?.accessKeyId && config?.accessKeySecret && config?.bucket && String(config?.domain ?? '').trim())
}

/** 上传接口地址。 */
export function uploadHost(config) {
  return String(config?.endpoint ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || 'upload.qiniup.com'
}

/** 对象键：`前缀/名字.扩展名`。 */
export function objectKey(config, { name, ext }) {
  return `${prefixOf(config)}/${name}.${ext}`
}

/** 公开访问地址：七牛云必须用绑定在空间上的域名。 */
export function publicUrl(config, key) {
  const domain = String(config?.domain ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  return `https://${domain}/${key}`
}

/**
 * 生成七牛云上传凭证。
 * @param {object} params - { accessKeyId, accessKeySecret, bucket, key, deadline }。
 * @returns {{ token: string, policy: string, encodedPolicy: string }} 上传凭证与策略。
 */
export function uploadToken({ accessKeyId, accessKeySecret, bucket, key, deadline } = {}) {
  const policy = {
    scope: `${bucket}:${key}`,
    deadline,
    insertOnly: 0,
    detectMime: 1,
  }
  const encodedPolicy = base64Url(JSON.stringify(policy))
  const signature = base64Url(hmacSha1(accessKeySecret, encodedPolicy))
  return { token: `${accessKeyId}:${signature}:${encodedPolicy}`, policy: JSON.stringify(policy), encodedPolicy }
}

/**
 * 上传本地图片字节。
 * @param {object} config - 七牛云配置。
 * @param {object} payload - { bytes, contentType, filename, name, ext }。
 * @param {Function} fetchImpl - 注入的 fetch 实现。
 * @returns {Promise<string>} 可公开访问的 HTTPS 地址。
 */
export async function uploadBytes(config, { bytes, contentType, filename, name, ext, action = '图片' }, fetchImpl = fetch) {
  const key = objectKey(config, { name, ext })
  const { token } = uploadToken({
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    bucket: String(config.bucket).trim(),
    key,
    deadline: Math.floor(Date.now() / 1000) + 3600,
  })
  const form = new FormData()
  form.set('token', token)
  form.set('key', key)
  form.set('file', new Blob([bytes], { type: contentType }), filename)
  const res = await fetchImpl(`https://${uploadHost(config)}/`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(30_000), redirect: 'error',
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok || payload?.error) {
    const detail = String(payload?.error ?? '').trim()
    if (detail === 'no token' || detail === 'bad token') {
      throw fail('七牛云拒绝了上传凭证，请检查 AccessKey 与 SecretKey。')
    }
    if (/expired/i.test(detail)) throw fail('七牛云上传凭证已过期，请重试。')
    throw fail(`七牛云上传${action}失败（HTTP ${res.status}${detail ? `，${detail}` : ''}）。`)
  }
  return publicUrl(config, payload?.key || key)
}
