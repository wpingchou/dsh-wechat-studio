// 图床适配器注册表：新增一家图床只要在这里加一个模块。
import * as cloudinary from './cloudinary.js'
import * as aliyunOss from './aliyun-oss.js'
import * as tencentCos from './tencent-cos.js'
import * as qiniu from './qiniu.js'
import * as upyun from './upyun.js'
import * as ucloudUs3 from './ucloud-us3.js'
import * as baiduBos from './baidu-bos.js'

/** 全部支持的图床，按设置页里的顺序排列。 */
export const IMAGE_HOST_PROVIDERS = [cloudinary, aliyunOss, tencentCos, qiniu, upyun, ucloudUs3, baiduBos]

export const IMAGE_HOST_PROVIDER_IDS = IMAGE_HOST_PROVIDERS.map(provider => provider.id)

/** 默认图床：老配置只有 Cloudinary，保持默认不变。 */
export const DEFAULT_IMAGE_HOST_PROVIDER = 'cloudinary'

/**
 * 按 id 找图床适配器。
 * @param {string} id - 图床 id。
 * @returns {object | null} 适配器，找不到时返回 null。
 */
export function getImageHostProvider(id) {
  return IMAGE_HOST_PROVIDERS.find(provider => provider.id === id) ?? null
}

/**
 * 图床是否已经配好（凭证齐全）。
 * @param {object} config - 图床配置。
 * @returns {boolean} 是否可用。
 */
export function imageHostReady(config) {
  const provider = getImageHostProvider(config?.provider || DEFAULT_IMAGE_HOST_PROVIDER)
  return provider ? provider.ready(config) : false
}

/**
 * 给设置页用的图床清单（含字段元数据，前端据此渲染表单）。
 * @returns {Array<object>} 图床描述数组。
 */
export function imageHostProviderViews() {
  return IMAGE_HOST_PROVIDERS.map(provider => ({
    id: provider.id,
    label: provider.label,
    description: provider.description,
    link: provider.link,
    linkLabel: provider.linkLabel,
    fields: provider.fields.map(field => ({
      key: field.key,
      label: field.label,
      secret: Boolean(field.secret),
      placeholder: field.placeholder ?? '',
      help: field.help ?? '',
    })),
  }))
}

/** 图床配置里所有需要保护的密钥字段。 */
export const IMAGE_HOST_SECRET_FIELDS = ['apiSecret', 'accessKeySecret']

/**
 * 从 settings 里取出图床配置。
 * 兼容只有 `cloudinary` 的老结构，这样外部直接传一份旧 settings 也能用。
 * @param {object} settings - 工作区设置。
 * @returns {object} 图床配置。
 */
export function imageHostConfig(settings) {
  if (settings?.imageHost && typeof settings.imageHost === 'object' && !Array.isArray(settings.imageHost)) {
    return settings.imageHost
  }
  const legacy = settings?.cloudinary
  if (legacy && typeof legacy === 'object' && !Array.isArray(legacy)) {
    return {
      provider: DEFAULT_IMAGE_HOST_PROVIDER,
      cloudName: typeof legacy.cloudName === 'string' ? legacy.cloudName : '',
      apiKey: typeof legacy.apiKey === 'string' ? legacy.apiKey : '',
      apiSecret: typeof legacy.apiSecret === 'string' ? legacy.apiSecret : '',
    }
  }
  return { provider: DEFAULT_IMAGE_HOST_PROVIDER }
}
