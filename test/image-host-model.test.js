import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imageHostPatch, imageHostSecretSet, imageHostView } from '../client/image-host-model.js'

const PROVIDERS = [
  { id: 'cloudinary', label: 'Cloudinary', fields: [{ key: 'cloudName', label: 'Cloud Name' }, { key: 'apiKey', label: 'API Key' }, { key: 'apiSecret', label: 'API Secret', secret: true }] },
  { id: 'aliyun-oss', label: '阿里云 OSS', fields: [{ key: 'accessKeyId', label: 'AccessKey ID' }, { key: 'accessKeySecret', label: 'AccessKey Secret', secret: true }, { key: 'bucket', label: 'Bucket' }, { key: 'region', label: '地域' }] },
  { id: 'tencent-cos', label: '腾讯云 COS', fields: [{ key: 'accessKeyId', label: 'SecretId' }, { key: 'accessKeySecret', label: 'SecretKey', secret: true }] },
  { id: 'qiniu', label: '七牛云 Kodo', fields: [{ key: 'accessKeyId', label: 'AccessKey' }, { key: 'accessKeySecret', label: 'SecretKey', secret: true }, { key: 'domain', label: '访问域名' }] },
]

const settings = {
  imageHost: { provider: 'cloudinary', apiSecretSet: true, accessKeySecretSet: false },
  imageHostProviders: PROVIDERS,
}

test('设置页：按当前服务商取对应字段', () => {
  const view = imageHostView(settings)
  assert.equal(view.providerId, 'cloudinary')
  assert.equal(view.meta.label, 'Cloudinary')
  assert.deepEqual(view.fields.map(field => field.key), ['cloudName', 'apiKey', 'apiSecret'])

  const oss = imageHostView(settings, 'aliyun-oss')
  assert.equal(oss.providerId, 'aliyun-oss')
  assert.deepEqual(oss.fields.map(field => field.key), ['accessKeyId', 'accessKeySecret', 'bucket', 'region'])

  const cos = imageHostView(settings, 'tencent-cos')
  assert.deepEqual(cos.fields.map(field => field.label), ['SecretId', 'SecretKey'])

  const qiniu = imageHostView(settings, 'qiniu')
  assert.deepEqual(qiniu.fields.map(field => field.label), ['AccessKey', 'SecretKey', '访问域名'])
})

test('设置页：没有清单或服务商不认识时退回第一家，不白屏', () => {
  assert.deepEqual(imageHostView({}).fields, [])
  assert.equal(imageHostView({}).providerId, 'cloudinary')
  const unknown = imageHostView({ imageHostProviders: PROVIDERS, imageHost: { provider: 'nope' } }, 'also-nope')
  assert.equal(unknown.meta.id, 'cloudinary', '认不出的服务商退回清单第一家')
})

test('设置页：只有保存过的密钥字段才提示「留空表示不改」', () => {
  assert.equal(imageHostSecretSet(settings, 'apiSecret'), true)
  assert.equal(imageHostSecretSet(settings, 'accessKeySecret'), false)
  assert.equal(imageHostSecretSet(settings, 'bucket'), false)
})

test('设置页：保存时带上服务商，密钥留空表示不改', () => {
  const patch = imageHostPatch(settings, { accessKeyId: 'ak', accessKeySecret: '' }, 'aliyun-oss')
  assert.equal(patch.provider, 'aliyun-oss')
  assert.equal(patch.accessKeyId, 'ak')
  assert.ok(!('accessKeySecret' in patch), '空的密钥不能提交，否则会把已保存的密钥清掉')
  assert.ok(!('apiSecret' in patch))

  const withSecret = imageHostPatch(settings, { accessKeySecret: 'sk-123' }, 'qiniu')
  assert.equal(withSecret.provider, 'qiniu')
  assert.equal(withSecret.accessKeySecret, 'sk-123')
})
