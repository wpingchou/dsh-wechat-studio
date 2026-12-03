import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coverModelsFor, resolveCoverGenerationChoice } from '../src/cover-generation-choice.js'
import { publicSettings } from '../src/settings.js'
import { availableCoverProviders, defaultModelFor } from '../client/cover-generation-picker.js'

test('生图模型清单：按服务商筛出各自的模型', () => {
  const minimax = coverModelsFor('minimax')
  assert.ok(minimax.length >= 2)
  assert.ok(minimax.some(m => m.id === 'MiniMax-H3-Image'))
  assert.ok(minimax.every(m => m.id.startsWith('MiniMax')))
  assert.deepEqual(coverModelsFor('ark').map(m => m.id), ['doubao-seedream-5-5-261028'])
  assert.deepEqual(coverModelsFor('不存在的服务商'), [])
})

test('试生成模型选择：默认沿用全局设置，不传覆盖就按设置来', () => {
  const settings = { coverProvider: 'minimax', minimaxModel: 'MiniMax-H3-Image-Highspeed' }
  const choice = resolveCoverGenerationChoice(settings)
  assert.equal(choice.provider, 'minimax')
  assert.equal(choice.model, 'MiniMax-H3-Image-Highspeed')
})

test('试生成模型选择：请求里的临时覆盖优先于全局设置', () => {
  const settings = { coverProvider: 'ark', arkModel: 'doubao-seedream-5-5-261028' }
  const choice = resolveCoverGenerationChoice(settings, { provider: 'minimax', model: 'MiniMax-H3-Image' })
  assert.equal(choice.provider, 'minimax')
  assert.equal(choice.model, 'MiniMax-H3-Image')
})

test('试生成模型选择：只给服务商时沿用该服务商的默认模型', () => {
  const settings = { coverProvider: 'ark', arkModel: 'doubao-seedream-5-5-261028' }
  const choice = resolveCoverGenerationChoice(settings, { provider: 'minimax' })
  assert.equal(choice.provider, 'minimax')
  assert.ok(coverModelsFor('minimax').some(m => m.id === choice.model))
})

test('试生成模型选择：模型不属于该服务商时报 400', () => {
  const settings = { coverProvider: 'ark' }
  assert.throws(
    () => resolveCoverGenerationChoice(settings, { provider: 'ark', model: 'MiniMax-H3-Image' }),
    err => err.status === 400 && /有效生图模型/.test(err.message),
  )
})

test('试生成模型选择：非法服务商报 400', () => {
  assert.throws(
    () => resolveCoverGenerationChoice({ coverProvider: 'ark' }, { provider: 'nope' }),
    err => err.status === 400 && /有效的生图提供方/.test(err.message),
  )
})

test('试生成模型选择：设置里没配该服务商的模型时回退到第一个可用模型', () => {
  const choice = resolveCoverGenerationChoice({ coverProvider: 'minimax', minimaxModel: '已经被删掉的模型' })
  assert.equal(choice.model, coverModelsFor('minimax')[0].id)
})

test('设置接口：给出各服务商的模型清单与密钥就绪状态，不含密钥明文', () => {
  const settings = {
    coverProvider: 'minimax',
    minimaxKey: 'sk-secret-value',
    minimaxModel: 'MiniMax-H3-Image',
  }
  const view = publicSettings(settings, { keySet: { ark: true } })
  const minimax = view.coverProviders.find(p => p.id === 'minimax')
  const ark = view.coverProviders.find(p => p.id === 'ark')
  assert.equal(minimax.keySet, true)
  assert.equal(ark.keySet, true, '宿主凭据服务里有 ark 的密钥时也要算已配置')
  assert.ok(minimax.models.some(m => m.id === 'MiniMax-H3-Image'))
  assert.ok(!JSON.stringify(view.coverProviders).includes('sk-secret-value'), '清单里不应出现密钥明文')
})

test('设置接口：没配密钥的服务商 keySet 为 false', () => {
  const view = publicSettings({ coverProvider: 'ark' }, {})
  assert.equal(view.coverProviders.find(p => p.id === 'ark').keySet, false)
})

test('客户端：只有已配密钥的服务商算可用', () => {
  const providers = [
    { id: 'ark', keySet: false },
    { id: 'minimax', keySet: true },
    { id: 'openai', keySet: true },
  ]
  assert.deepEqual(availableCoverProviders(providers).map(p => p.id), ['minimax', 'openai'])
})

test('客户端：默认模型优先用全局设置里给该服务商配的那个', () => {
  const provider = { id: 'minimax', models: [{ id: 'A', name: 'A' }, { id: 'B', name: 'B' }] }
  assert.equal(defaultModelFor(provider, { minimaxModel: 'B' }), 'B')
  assert.equal(defaultModelFor(provider, { minimaxModel: '没了' }), 'A')
  assert.equal(defaultModelFor(provider, {}), 'A')
})
