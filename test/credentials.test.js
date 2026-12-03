import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveCoverKeySet, resolveCoverProviderKey, resolveProviderKey } from '../src/credentials.js'
import { providerMeta } from '../src/cover-options.js'
import { publicSettings, readSettings, updateSettings } from '../src/settings.js'

const MINIMAX = providerMeta('minimax')

/** 模拟宿主的凭据服务：按 ref 名返回密钥。 */
function hostCtx(values = {}) {
  return {
    get(name) {
      if (name !== 'credentials') return undefined
      return {
        async resolve(ref) {
          const value = values[ref]
          return value === undefined ? undefined : { value, source: 'file' }
        },
      }
    },
  }
}

test('生图密钥：优先用宿主凭据服务里托管的那把', async () => {
  const ctx = hostCtx({ MINIMAX_CHINA_API_KEY: 'sk-host-managed' })
  const result = await resolveProviderKey(MINIMAX, { minimaxKey: '' }, ctx, {})
  assert.equal(result.key, 'sk-host-managed')
  assert.equal(result.source, 'host:MINIMAX_CHINA_API_KEY')
})

test('生图密钥：宿主没有托管时用环境变量，再用设置里手填的', async () => {
  const ctx = hostCtx({})
  const fromEnv = await resolveProviderKey(MINIMAX, { minimaxKey: 'sk-settings' }, ctx, { MINIMAX_API_KEY: 'sk-env' })
  assert.equal(fromEnv.key, 'sk-env')
  assert.equal(fromEnv.source, 'env:MINIMAX_API_KEY')
  const fromSettings = await resolveProviderKey(MINIMAX, { minimaxKey: 'sk-settings' }, ctx, {})
  assert.equal(fromSettings.key, 'sk-settings')
  assert.equal(fromSettings.source, 'settings')
  const none = await resolveProviderKey(MINIMAX, {}, ctx, {})
  assert.equal(none.key, '')
  assert.equal(none.source, '')
})

test('生图密钥：宿主没有凭据服务、或解析报错时都不影响其它来源', async () => {
  const noService = await resolveProviderKey(MINIMAX, { minimaxKey: 'sk-settings' }, { get: () => undefined }, {})
  assert.equal(noService.key, 'sk-settings')
  const broken = {
    get: () => ({
      async resolve() { throw new Error('凭据服务炸了') },
    }),
  }
  const fallback = await resolveProviderKey(MINIMAX, { minimaxKey: 'sk-settings' }, broken, {})
  assert.equal(fallback.key, 'sk-settings', '宿主报错要安静跳过，不能挡住设置里的密钥')
})

test('生图密钥：每家提供方都去问一遍自己的凭据名', async () => {
  const ctx = hostCtx({ MINIMAX_CHINA_API_KEY: 'sk-mm', OPENAI_API_KEY: 'sk-oai' })
  assert.equal((await resolveCoverProviderKey('minimax', {}, ctx, {})).key, 'sk-mm')
  assert.equal((await resolveCoverProviderKey('openai', {}, ctx, {})).key, 'sk-oai')
  assert.equal((await resolveCoverProviderKey('gemini', {}, ctx, {})).key, '', '没托管就空着')
})

test('设置页：宿主托管的密钥也算「已配置」，不用再手填一遍', async () => {
  const ctx = hostCtx({ MINIMAX_CHINA_API_KEY: 'sk-host-managed' })
  const root = mkdtempSync(join(tmpdir(), 'ws-cred-'))
  const settings = await readSettings(root)
  const keySet = await resolveCoverKeySet(settings, ctx, {})
  assert.equal(keySet.minimax, true)
  const pub = publicSettings(settings, { keySet })
  assert.equal(pub.minimaxKeySet, true, '页面要显示已配置，别再催用户去粘密钥')
  assert.equal(pub.openaiKeySet, false)
  assert.ok(!JSON.stringify(pub).includes('sk-host-managed'), '密钥明文不能回传给页面')
})

test('设置页：没传 keySet 时维持原样（只看设置里有没有存）', () => {
  const pub = publicSettings({ minimaxKey: 'sk-in-settings', arkKey: '', coverProvider: 'ark' })
  assert.equal(pub.minimaxKeySet, true)
  assert.equal(pub.arkKeySet, false)
})
