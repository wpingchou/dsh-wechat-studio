import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { transferFeishuImages, uploadInlineImage, uploadLocalImage } from '../src/image-host.js'
import { imageHostConfig, imageHostProviderViews, imageHostReady, IMAGE_HOST_PROVIDER_IDS } from '../src/image-hosts/index.js'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'

const PNG = Buffer.from('89504e470d0a1a0a00000000', 'hex')
const OSS_CONFIG = { provider: 'aliyun-oss', accessKeyId: 'ak', accessKeySecret: 'sk', bucket: 'my-bucket', region: 'cn-hangzhou' }
const COS_CONFIG = { provider: 'tencent-cos', accessKeyId: 'akid', accessKeySecret: 'sk', bucket: 'my-bucket-1250000000', region: 'ap-shanghai' }
const QINIU_CONFIG = { provider: 'qiniu', accessKeyId: 'ak', accessKeySecret: 'sk', bucket: 'my-space', domain: 'my-space.clouddn.com' }
const UPYUN_CONFIG = { provider: 'upyun', accessKeyId: 'operator123', accessKeySecret: 'password123', bucket: 'upyun-temp', domain: 'img.example.com' }
const UCLOUD_CONFIG = { provider: 'ucloud-us3', accessKeyId: 'pub', accessKeySecret: 'priv', bucket: 'my-space', region: 'cn-bj' }
const BOS_CONFIG = { provider: 'baidu-bos', accessKeyId: 'ak', accessKeySecret: 'sk', bucket: 'my-bucket', region: 'bj' }

test('图床清单：七家适配器都在册，字段元数据齐全', () => {
  assert.deepEqual(IMAGE_HOST_PROVIDER_IDS, ['cloudinary', 'aliyun-oss', 'tencent-cos', 'qiniu', 'upyun', 'ucloud-us3', 'baidu-bos'])
  const views = imageHostProviderViews()
  assert.equal(views.length, 7)
  for (const view of views) {
    assert.ok(view.label, `${view.id} 缺名称`)
    assert.ok(view.fields.length > 0, `${view.id} 缺字段`)
    for (const field of view.fields) {
      assert.ok(field.key && field.label, `${view.id} 的字段缺 key 或名称`)
    }
  }
  const oss = views.find(view => view.id === 'aliyun-oss')
  assert.deepEqual(oss.fields.map(field => field.key), ['accessKeyId', 'accessKeySecret', 'bucket', 'region', 'endpoint', 'domain', 'prefix'])
  assert.equal(oss.fields.find(field => field.key === 'accessKeySecret').secret, true)
})

test('图床就绪判断：凭证不齐就不算配好', () => {
  assert.equal(imageHostReady({ provider: 'cloudinary', cloudName: 'demo', apiKey: 'k', apiSecret: 's' }), true)
  assert.equal(imageHostReady({ provider: 'cloudinary', cloudName: 'demo', apiKey: 'k' }), false)
  assert.equal(imageHostReady(OSS_CONFIG), true)
  assert.equal(imageHostReady({ ...OSS_CONFIG, region: '' }), false)
  assert.equal(imageHostReady(COS_CONFIG), true)
  assert.equal(imageHostReady({ ...COS_CONFIG, bucket: '' }), false)
  assert.equal(imageHostReady(QINIU_CONFIG), true)
  assert.equal(imageHostReady({ ...QINIU_CONFIG, domain: '' }), false)
  assert.equal(imageHostReady(UPYUN_CONFIG), true)
  assert.equal(imageHostReady({ ...UPYUN_CONFIG, domain: '' }), false, '又拍云必须有绑定域名才能拼出公开地址')
  assert.equal(imageHostReady(UCLOUD_CONFIG), true)
  assert.equal(imageHostReady({ ...UCLOUD_CONFIG, region: '' }), false)
  assert.equal(imageHostReady(BOS_CONFIG), true)
  assert.equal(imageHostReady({ ...BOS_CONFIG, region: '' }), false)
})

test('图床配置兼容旧结构：只有 cloudinary 的老设置也能用', () => {
  const legacy = imageHostConfig({ cloudinary: { cloudName: 'demo', apiKey: 'k', apiSecret: 's' } })
  assert.equal(legacy.provider, 'cloudinary')
  assert.equal(legacy.cloudName, 'demo')
  assert.equal(imageHostReady(legacy), true)
  assert.equal(imageHostConfig({}).provider, 'cloudinary')
  assert.equal(imageHostConfig({ imageHost: OSS_CONFIG }).accessKeyId, 'ak')
})

test('阿里云 OSS：V4 签名与官方文档示例逐字节一致', async () => {
  const { signV4 } = await import('../src/image-hosts/aliyun-oss.js')
  const headers = {
    'content-disposition': 'attachment',
    'content-length': '3',
    'content-md5': 'ICy5YqxZB1uWSwcVLSNLcA==',
    'content-type': 'text/plain',
    'x-oss-content-sha256': 'UNSIGNED-PAYLOAD',
    'x-oss-date': '20250411T064124Z',
  }
  const result = signV4({
    method: 'PUT',
    bucket: 'examplebucket',
    key: 'exampleobject',
    region: 'cn-hangzhou',
    accessKeyId: 'LTAI5tExample',
    accessKeySecret: 'yourAccessKeySecret',
    headers,
    additionalHeaders: ['content-disposition', 'content-length'],
    dateTime: '20250411T064124Z',
  })
  assert.equal(
    createHash('sha256').update(result.canonicalRequest).digest('hex'),
    'c46d96390bdbc2d739ac9363293ae9d710b14e48081fcb22cd8ad54b63136eca',
    '规范化请求必须和阿里云官方文档给出的哈希一致',
  )
  assert.equal(
    result.stringToSign,
    'OSS4-HMAC-SHA256\n20250411T064124Z\n20250411/cn-hangzhou/oss/aliyun_v4_request\nc46d96390bdbc2d739ac9363293ae9d710b14e48081fcb22cd8ad54b63136eca',
  )
  // 官方示例里的 SigningKey 是用真密钥算的（文档自己标注「仅供参考」），
  // 拿它对上待签串可以验证最后一步 HMAC 没问题。
  const docSigningKey = Buffer.from('3543b7686e65eda71e5e5ca19d548d78423c37e8ddba4dc9d83f90228b457c76', 'hex')
  assert.equal(
    createHmac('sha256', docSigningKey).update(result.stringToSign).digest('hex'),
    '053edbf550ebd239b32a9cdfd93b0b2b3f2d223083aa61f75e9ac16856d61f23',
  )
  assert.match(result.authorization, /^OSS4-HMAC-SHA256 Credential=LTAI5tExample\/20250411\/cn-hangzhou\/oss\/aliyun_v4_request, AdditionalHeaders=content-disposition;content-length, Signature=[0-9a-f]{64}$/)
})

test('阿里云 OSS：上传到 Bucket 并按内容命名，返回可公开访问的地址', async () => {
  let called
  const url = await uploadLocalImage(PNG, OSS_CONFIG, async (target, init) => {
    called = { target, init }
    return new Response('', { status: 200 })
  })
  const digest = createHash('sha256').update(PNG).digest('hex')
  assert.equal(called.target, `https://my-bucket.oss-cn-hangzhou.aliyuncs.com/dsh-wechat-studio/local-${digest}.png`)
  assert.equal(called.init.method, 'PUT')
  assert.equal(called.init.headers['content-type'], 'image/png')
  assert.equal(called.init.headers['x-oss-content-sha256'], 'UNSIGNED-PAYLOAD')
  assert.match(called.init.headers['x-oss-date'], /^\d{8}T\d{6}Z$/)
  assert.match(called.init.headers.authorization, /^OSS4-HMAC-SHA256 Credential=ak\/\d{8}\/cn-hangzhou\/oss\/aliyun_v4_request, Signature=[0-9a-f]{64}$/)
  assert.equal(url, `https://my-bucket.oss-cn-hangzhou.aliyuncs.com/dsh-wechat-studio/local-${digest}.png`)
})

test('阿里云 OSS：自定义域名只影响公开地址，不影响上传端点', async () => {
  const digest = createHash('sha256').update(PNG).digest('hex')
  let target
  const url = await uploadLocalImage(PNG, { ...OSS_CONFIG, domain: 'img.example.com' }, async (t) => {
    target = t
    return new Response('', { status: 200 })
  })
  assert.equal(target, `https://my-bucket.oss-cn-hangzhou.aliyuncs.com/dsh-wechat-studio/local-${digest}.png`)
  assert.equal(url, `https://img.example.com/dsh-wechat-studio/local-${digest}.png`)
})

test('阿里云 OSS：地域可以带 oss- 前缀，签名时自动去掉', async () => {
  let called
  await uploadLocalImage(PNG, { ...OSS_CONFIG, region: 'oss-cn-hangzhou' }, async (target, init) => {
    called = { target, init }
    return new Response('', { status: 200 })
  })
  assert.ok(called.target.startsWith('https://my-bucket.oss-cn-hangzhou.aliyuncs.com/'))
  assert.match(called.init.headers.authorization, /\/cn-hangzhou\/oss\/aliyun_v4_request/, '签名地域不带 oss- 前缀')
})

test('阿里云 OSS：报错时给出可操作的中文提示', async () => {
  await assert.rejects(
    uploadLocalImage(PNG, OSS_CONFIG, async () => new Response('<Error><Code>SignatureDoesNotMatch</Code><Message>bad</Message></Error>', { status: 403 })),
    /签名不匹配/,
  )
  await assert.rejects(
    uploadLocalImage(PNG, OSS_CONFIG, async () => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })),
    /没有写入权限/,
  )
})

test('腾讯云 COS：Authorization 头格式与官方签名算法一致', async () => {
  const { sign } = await import('../src/image-hosts/tencent-cos.js')
  const result = sign({
    method: 'PUT',
    path: '/exampleobject',
    headers: { 'content-type': 'text/plain', host: 'examplebucket-1250000000.cos.ap-shanghai.myqcloud.com' },
    secretId: 'AKID',
    secretKey: 'SecretKey',
    keyTime: '1557989151;1557996351',
  })
  assert.equal(result.httpString, 'put\n/exampleobject\n\ncontent-type=text%2Fplain&host=examplebucket-1250000000.cos.ap-shanghai.myqcloud.com\n')
  assert.equal(result.stringToSign, `sha1\n1557989151;1557996351\n${createHash('sha1').update(result.httpString).digest('hex')}\n`)
  const signKey = createHmac('sha1', 'SecretKey').update('1557989151;1557996351').digest('hex')
  assert.equal(result.signature, createHmac('sha1', signKey).update(result.stringToSign).digest('hex'))
  assert.equal(
    result.authorization,
    'q-sign-algorithm=sha1&q-ak=AKID&q-sign-time=1557989151;1557996351&q-key-time=1557989151;1557996351&q-header-list=content-type;host&q-url-param-list=&q-signature=' + result.signature,
  )
})

test('腾讯云 COS：上传到 Bucket，公开地址可用自定义域名替换', async () => {
  let called
  const url = await uploadLocalImage(PNG, COS_CONFIG, async (target, init) => {
    called = { target, init }
    return new Response('', { status: 200 })
  })
  const digest = createHash('sha256').update(PNG).digest('hex')
  assert.equal(called.target, `https://my-bucket-1250000000.cos.ap-shanghai.myqcloud.com/dsh-wechat-studio/local-${digest}.png`)
  assert.equal(called.init.method, 'PUT')
  assert.equal(called.init.headers['content-type'], 'image/png')
  assert.match(called.init.headers.authorization, /^q-sign-algorithm=sha1&q-ak=akid&q-sign-time=\d+;\d+&q-key-time=\d+;\d+&q-header-list=content-type;host&q-url-param-list=&q-signature=[0-9a-f]{40}$/)
  assert.equal(url, `https://my-bucket-1250000000.cos.ap-shanghai.myqcloud.com/dsh-wechat-studio/local-${digest}.png`)

  const custom = await uploadLocalImage(PNG, { ...COS_CONFIG, domain: 'img.example.com' }, async () => new Response('', { status: 200 }))
  assert.ok(custom.startsWith('https://img.example.com/dsh-wechat-studio/local-'))
})

test('七牛云：上传凭证按官方算法生成，token 结构为 AK:签名:策略', async () => {
  const { uploadToken } = await import('../src/image-hosts/qiniu.js')
  const { token, encodedPolicy } = uploadToken({
    accessKeyId: 'ak',
    accessKeySecret: 'sk',
    bucket: 'my-space',
    key: 'dsh-wechat-studio/local-abc.png',
    deadline: 1700000000,
  })
  const [ak, sign, policy] = token.split(':')
  assert.equal(ak, 'ak')
  assert.equal(policy, encodedPolicy)
  assert.equal(Buffer.from(encodedPolicy, 'base64url').toString('utf8'), JSON.stringify({
    scope: 'my-space:dsh-wechat-studio/local-abc.png',
    deadline: 1700000000,
    insertOnly: 0,
    detectMime: 1,
  }))
  assert.equal(sign, createHmac('sha1', 'sk').update(encodedPolicy).digest('base64').replace(/\+/g, '-').replace(/\//g, '_'), '签名按七牛云官方算法算，且保留 base64 补位')
  assert.ok(!/[+/]/.test(encodedPolicy), '策略要 URL-safe')
})

test('七牛云：表单直传到上传接口，公开地址用绑定域名拼出', async () => {
  const digest = createHash('sha256').update(PNG).digest('hex')
  const key = `dsh-wechat-studio/local-${digest}.png`
  let called
  const url = await uploadLocalImage(PNG, QINIU_CONFIG, async (target, init) => {
    called = { target, init }
    return Response.json({ key, hash: 'Fh' })
  })
  assert.equal(called.target, 'https://upload.qiniup.com/')
  assert.equal(called.init.method, 'POST')
  const token = called.init.body.get('token')
  assert.match(token, /^ak:[^:]+:[^:]+$/)
  assert.equal(called.init.body.get('key'), key)
  assert.equal(called.init.body.get('file').type, 'image/png')
  assert.equal(url, `https://my-space.clouddn.com/${key}`)
})

test('七牛云：凭证被拒时给出中文提示', async () => {
  await assert.rejects(
    uploadLocalImage(PNG, QINIU_CONFIG, async () => Response.json({ error: 'bad token' }, { status: 401 })),
    /拒绝了上传凭证/,
  )
})

test('又拍云：签名与官方文档的两个示例逐字节一致', async () => {
  const { sign } = await import('../src/image-hosts/upyun.js')
  // 官方文档「认证鉴权」里的 REST API 上传示例
  const rest = sign({
    operator: 'operator123',
    password: 'password123',
    method: 'PUT',
    uri: '/upyun-temp/demo.jpg',
    date: 'Wed, 09 Nov 2016 14:26:58 GMT',
    contentMd5: '7ac66c0f148de9519b8bd264312c4d64',
  })
  assert.equal(rest.value, 'PUT&/upyun-temp/demo.jpg&Wed, 09 Nov 2016 14:26:58 GMT&7ac66c0f148de9519b8bd264312c4d64')
  assert.equal(rest.signature, 'YUaAZX+WNAcJdNGHS5SBlITME5A=', '必须等于官方文档给出的签名')
  assert.equal(rest.authorization, 'UPYUN operator123:YUaAZX+WNAcJdNGHS5SBlITME5A=')
  // 官方文档里的 FORM 回调示例
  const form = sign({
    operator: 'operator123',
    password: 'password123',
    method: 'POST',
    uri: '/upyun_notify_url',
    date: 'Wed, 09 Nov 2016 14:26:58 GMT',
    contentMd5: 'e861f9f2ccd323df87b975904ccf19bb',
  })
  assert.equal(form.signature, '8wTKBjONUWG+Zwzxo8EpJISy95E=')
})

test('又拍云：空的可选参数连同前面的 & 一起不参与签名', async () => {
  const { sign } = await import('../src/image-hosts/upyun.js')
  const result = sign({ operator: 'op', password: 'pw', method: 'PUT', uri: '/b/k.png', date: 'Wed, 09 Nov 2016 14:26:58 GMT' })
  assert.equal(result.value, 'PUT&/b/k.png&Wed, 09 Nov 2016 14:26:58 GMT')
})

test('又拍云：PUT 上传到云存储接口，公开地址用绑定域名拼出', async () => {
  const digest = createHash('sha256').update(PNG).digest('hex')
  let called
  const url = await uploadLocalImage(PNG, UPYUN_CONFIG, async (target, init) => {
    called = { target, init }
    return new Response('', { status: 200 })
  })
  assert.equal(called.target, `https://v0.api.upyun.com/upyun-temp/dsh-wechat-studio/local-${digest}.png`)
  assert.equal(called.init.method, 'PUT')
  assert.equal(called.init.headers['content-type'], 'image/png')
  assert.match(called.init.headers.authorization, /^UPYUN operator123:[^=]+=*$/)
  assert.equal(called.init.headers['content-md5'], createHash('md5').update(PNG).digest('hex'))
  assert.match(called.init.headers.date, /GMT$/)
  assert.equal(url, `https://img.example.com/dsh-wechat-studio/local-${digest}.png`)
})

test('UCloud US3：签名串按官方文档的公式拼', async () => {
  const { sign } = await import('../src/image-hosts/ucloud-us3.js')
  const result = sign({
    publicKey: 'pub',
    privateKey: 'priv',
    method: 'PUT',
    bucket: 'my-space',
    key: 'dsh-wechat-studio/local.png',
    contentType: 'image/png',
    date: 'Wed, 09 Nov 2016 14:26:58 GMT',
  })
  assert.equal(result.stringToSign, 'PUT\n\nimage/png\nWed, 09 Nov 2016 14:26:58 GMT\n/my-space/dsh-wechat-studio/local.png')
  assert.equal(result.signature, createHmac('sha1', 'priv').update(result.stringToSign).digest('base64'))
  assert.equal(result.authorization, `UCloud pub:${result.signature}`)
})

test('UCloud US3：上传到 Bucket 子域名，Endpoint 可自定义', async () => {
  const digest = createHash('sha256').update(PNG).digest('hex')
  let called
  const url = await uploadLocalImage(PNG, UCLOUD_CONFIG, async (target, init) => {
    called = { target, init }
    return new Response('', { status: 200 })
  })
  assert.equal(called.target, `https://my-space.cn-bj.ufileos.com/dsh-wechat-studio/local-${digest}.png`)
  assert.equal(called.init.method, 'PUT')
  assert.match(called.init.headers.authorization, /^UCloud pub:[^:]+$/)
  assert.equal(url, `https://my-space.cn-bj.ufileos.com/dsh-wechat-studio/local-${digest}.png`)

  let custom
  await uploadLocalImage(PNG, { ...UCLOUD_CONFIG, endpoint: 'my-endpoint.example.com' }, async (target) => {
    custom = target
    return new Response('', { status: 200 })
  })
  assert.ok(custom.startsWith('https://my-space.my-endpoint.example.com/'))
})

test('百度智能云 BOS：AWS 签名版本 4 与 AWS 官方示例逐字节一致', async () => {
  const { signV4 } = await import('../src/image-hosts/baidu-bos.js')
  const AK = 'AKIAIOSFODNN7EXAMPLE'
  const SK = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'
  // AWS 官方文档里的 GET Object 示例
  const get = signV4({
    method: 'GET',
    bucket: 'examplebucket',
    key: 'test.txt',
    region: 'us-east-1',
    accessKeyId: AK,
    accessKeySecret: SK,
    host: 'examplebucket.s3.amazonaws.com',
    amzDate: '20130524T000000Z',
    payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    headers: {
      host: 'examplebucket.s3.amazonaws.com',
      range: 'bytes=0-9',
      'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      'x-amz-date': '20130524T000000Z',
    },
    canonicalUri: '/test.txt',
  })
  assert.equal(get.canonicalRequest, [
    'GET',
    '/test.txt',
    '',
    'host:examplebucket.s3.amazonaws.com',
    'range:bytes=0-9',
    'x-amz-content-sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    'x-amz-date:20130524T000000Z',
    '',
    'host;range;x-amz-content-sha256;x-amz-date',
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  ].join('\n'))
  assert.equal(get.signature, 'f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41', '必须等于 AWS 官方给出的签名')
  // AWS 官方文档里的 PUT Object 示例
  const put = signV4({
    method: 'PUT',
    bucket: 'examplebucket',
    key: 'test$file.text',
    region: 'us-east-1',
    accessKeyId: AK,
    accessKeySecret: SK,
    host: 'examplebucket.s3.amazonaws.com',
    amzDate: '20130524T000000Z',
    payloadHash: '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
    headers: {
      date: 'Fri, 24 May 2013 00:00:00 GMT',
      host: 'examplebucket.s3.amazonaws.com',
      'x-amz-content-sha256': '44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072',
      'x-amz-date': '20130524T000000Z',
      'x-amz-storage-class': 'REDUCED_REDUNDANCY',
    },
    canonicalUri: '/test%24file.text',
  })
  assert.equal(put.signature, '98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd')
})

test('百度智能云 BOS：上传走 path 风格接口，公开地址用 Bucket 子域名', async () => {
  const digest = createHash('sha256').update(PNG).digest('hex')
  let called
  const url = await uploadLocalImage(PNG, BOS_CONFIG, async (target, init) => {
    called = { target, init }
    return new Response('', { status: 200 })
  })
  assert.equal(called.target, `https://s3.bj.bcebos.com/my-bucket/dsh-wechat-studio/local-${digest}.png`)
  assert.equal(called.init.method, 'PUT')
  assert.equal(called.init.headers['x-amz-content-sha256'], createHash('sha256').update(PNG).digest('hex'))
  assert.match(called.init.headers['x-amz-date'], /^\d{8}T\d{6}Z$/)
  assert.match(called.init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=ak\/\d{8}\/bj\/s3\/aws4_request, SignedHeaders=.*, Signature=[0-9a-f]{64}$/)
  assert.equal(url, `https://my-bucket.bj.bcebos.com/dsh-wechat-studio/local-${digest}.png`)
})

test('图床没配好时拦住上传，并说明该去设置哪一家', async () => {
  await assert.rejects(uploadLocalImage(PNG, { provider: 'aliyun-oss', accessKeyId: 'ak' }, async () => assert.fail('不该发请求')), /配置 阿里云 OSS/)
  await assert.rejects(uploadLocalImage(PNG, { provider: 'qiniu' }, async () => assert.fail('不该发请求')), /配置 七牛云 Kodo/)
  await assert.rejects(uploadInlineImage(PNG, { provider: 'tencent-cos' }, { articleId: 'a', assetId: 'b' }, async () => assert.fail('不该发请求')), /配置 腾讯云 COS/)
})

test('飞书图片转存：对象存储没有按 URL 转存的接口，先下载再上传', async () => {
  const calls = []
  const error = await transferFeishuImages(
    ['https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/authcode/abc?code=abc'],
    OSS_CONFIG,
    () => {},
    async (target, init) => {
      calls.push(target)
      if (calls.length === 1) return new Response(PNG, { status: 200 })
      return new Response('', { status: 200 })
    },
  )
  assert.equal(error, null)
  assert.equal(calls.length, 2)
  assert.ok(calls[0].startsWith('https://internal-api-drive-stream.feishu.cn/'), '第一跳要先下载原图')
  assert.ok(calls[1].startsWith('https://my-bucket.oss-cn-hangzhou.aliyuncs.com/'), '第二跳才上传到图床')
})

test('飞书图片转存：下载失败时给出明确提示', async () => {
  const error = await transferFeishuImages(['https://example.com/a.png'], OSS_CONFIG, () => {}, async () => new Response('nope', { status: 404 }))
  assert.match(error, /第 1 张飞书图片转存失败/)
  assert.match(error, /链接可能已过期/)
})

test('设置：老配置里的 cloudinary 自动迁到 imageHost', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-image-host-legacy-'))
  await writeFile(join(root, 'settings.json'), JSON.stringify({
    cloudinary: { cloudName: 'demo', apiKey: 'key-123', apiSecret: 'secret-456' },
  }))
  const settings = await readSettings(root)
  assert.equal(settings.imageHost.provider, 'cloudinary')
  assert.equal(settings.imageHost.cloudName, 'demo')
  assert.equal(settings.imageHost.apiSecret, 'secret-456')
  assert.equal(settings.cloudinary.apiSecret, 'secret-456', '老字段也要留着，旧版本插件仍能读')
  const pub = publicSettings(settings)
  assert.equal(pub.imageHost.provider, 'cloudinary')
  assert.equal(pub.imageHost.apiSecretSet, true)
  assert.ok(!JSON.stringify(pub).includes('secret-456'), '密钥不回传明文')
})

test('设置：可以切换到国内图床，密钥只留本机', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-image-host-oss-'))
  const saved = await updateSettings(root, {
    imageHost: {
      provider: 'aliyun-oss',
      accessKeyId: ' LTAI5t ',
      accessKeySecret: ' oss-secret ',
      bucket: 'my-bucket',
      region: 'cn-hangzhou',
    },
  })
  assert.equal(saved.imageHost.provider, 'aliyun-oss')
  assert.equal(saved.imageHost.accessKeyId, 'LTAI5t')
  assert.equal(saved.imageHost.accessKeySecret, 'oss-secret')
  assert.equal(saved.imageHost.prefix, 'dsh-wechat-studio')
  const pub = publicSettings(saved)
  assert.equal(pub.imageHost.provider, 'aliyun-oss')
  assert.equal(pub.imageHost.accessKeySecretSet, true)
  assert.ok(!JSON.stringify(pub).includes('oss-secret'))
  assert.equal((await readSettings(root)).imageHost.accessKeySecret, 'oss-secret')
})

test('设置：拒绝不支持的图床和写错的字段', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ws-image-host-bad-'))
  await assert.rejects(updateSettings(root, { imageHost: { provider: 'not-a-host' } }), /不支持的图床/)
  await assert.rejects(updateSettings(root, { imageHost: { provider: 'aliyun-oss', bucket: '有中文的桶' } }), /Bucket 名/)
  await assert.rejects(updateSettings(root, { imageHost: { provider: 'aliyun-oss', region: 'cn hangzhou' } }), /地域只能包含/)
  await assert.rejects(updateSettings(root, { imageHost: { provider: 'aliyun-oss', domain: 'https://img.example.com/x' } }), /只能是域名/)
  await assert.rejects(updateSettings(root, { imageHost: { provider: 'cloudinary', cloudName: 'bad name' } }), /Cloud Name/)
})
