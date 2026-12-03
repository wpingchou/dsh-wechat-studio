// 图床签名用到的加密小工具。
// 阿里云 OSS 用 HMAC-SHA256（V4 签名），腾讯云 COS 和七牛云用 HMAC-SHA1。
import { createHash, createHmac } from 'node:crypto'

/** HMAC-SHA1 原始摘要。 */
export function hmacSha1(key, data) {
  return createHmac('sha1', key).update(data).digest()
}

/** HMAC-SHA1 十六进制小写摘要（腾讯云 COS 的 SignKey 就是这种形式）。 */
export function hmacSha1Hex(key, data) {
  return createHmac('sha1', key).update(data).digest('hex')
}

/** HMAC-SHA256 原始摘要（阿里云 OSS 派生 SigningKey 用）。 */
export function hmacSha256(key, data) {
  return createHmac('sha256', key).update(data).digest()
}

/** HMAC-SHA256 十六进制小写摘要。 */
export function hmacSha256Hex(key, data) {
  return createHmac('sha256', key).update(data).digest('hex')
}

/** SHA-1 十六进制小写摘要。 */
export function sha1Hex(data) {
  return createHash('sha1').update(data).digest('hex')
}

/** SHA-256 十六进制小写摘要。 */
export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

/** 标准 base64。 */
export function base64(data) {
  return Buffer.from(data).toString('base64')
}

/**
 * URL-safe base64，并且保留 `=` 补位。
 * 七牛云官方 SDK 用的是 Go 的 base64.URLEncoding，带补位，这里保持一致。
 */
export function base64Url(data) {
  return Buffer.from(data).toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
}

/**
 * RFC 3986 百分号编码。
 * encodeURIComponent 不转义 !'()*，三家签名算法都要求转义，这里补上。
 */
export function uriEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** 路径编码：保留 `/` 分隔符，其余按 RFC 3986 转义。 */
export function uriEncodePath(value) {
  return String(value).split('/').map(part => uriEncode(part)).join('/')
}
