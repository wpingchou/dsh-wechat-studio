// 图片图床的纯逻辑：服务端下发图床清单，页面据此渲染表单、保存时据此拼补丁。
// 放在独立模块里方便单测，设置页只管渲染。

/** 图床服务商的默认值，和服务端保持一致。 */
export const DEFAULT_IMAGE_HOST_PROVIDER = 'cloudinary'

/**
 * 取出当前图床服务商与它要显示的字段。
 * @param {object} settings - 服务端下发的公开设置。
 * @param {string} [editedProvider] - 页面里刚改过的服务商。
 * @returns {{ providerId: string, meta: object | null, fields: Array<object> }} 当前服务商视图。
 */
export function imageHostView(settings, editedProvider) {
  const providers = settings?.imageHostProviders ?? []
  const providerId = editedProvider || settings?.imageHost?.provider || DEFAULT_IMAGE_HOST_PROVIDER
  const meta = providers.find(item => item.id === providerId) ?? providers[0] ?? null
  return { providerId, meta, fields: meta?.fields ?? [] }
}

/**
 * 某个密钥字段是不是已经保存过（页面据此提示「留空表示不改」）。
 * @param {object} settings - 服务端下发的公开设置。
 * @param {string} key - 字段名。
 * @returns {boolean} 是否已保存。
 */
export function imageHostSecretSet(settings, key) {
  const host = settings?.imageHost ?? {}
  if (key === 'apiSecret') return Boolean(host.apiSecretSet)
  if (key === 'accessKeySecret') return Boolean(host.accessKeySecretSet)
  return false
}

/**
 * 把页面上改过的内容拼成保存用的补丁。
 * 密钥字段留空表示「不改」，所以要从补丁里去掉。
 * @param {object} settings - 服务端下发的公开设置。
 * @param {object} edited - 页面上改过的字段。
 * @param {string} [editedProvider] - 页面里刚改过的服务商。
 * @returns {object} 提交给服务端的 imageHost 补丁。
 */
export function imageHostPatch(settings, edited, editedProvider) {
  const view = imageHostView(settings, editedProvider)
  const patch = { provider: view.providerId, ...edited }
  if (patch.apiSecret === '') delete patch.apiSecret
  if (patch.accessKeySecret === '') delete patch.accessKeySecret
  return patch
}
