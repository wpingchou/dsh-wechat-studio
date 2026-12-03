import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { visionCapableModels, visionUnsupportedMessage } from '../src/ai.js'
import { visionCapableCandidates, visionNoticeText } from '../client/vision-notice.js'

test('client/vision-notice.js 保持浏览器安全无 node:* 引用', async () => {
  const source = await readFile(new URL('../client/vision-notice.js', import.meta.url), 'utf8')
  assert.ok(!/from\s+['"]node:/.test(source))
})

/** 模拟 DSH 的 llm 服务：按提供方返回模型清单，模型用 inputModalities 声明输入模态。 */
function llmCtx(catalog) {
  return {
    get(name) {
      if (name !== 'llm') return undefined
      return {
        async listProviders() {
          return Object.keys(catalog).map(id => ({ id, name: id }))
        },
        async listModels(id) {
          const models = catalog[id]
          if (!models) throw new Error('no such provider')
          return models
        },
      }
    },
  }
}

test('识图候选：只列明确声明了 image 的模型，未声明模态的不列', async () => {
  const ctx = llmCtx({
    'deepseek-account': [
      { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', inputModalities: ['text'] },
      { id: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash', inputModalities: ['text', 'image'] },
    ],
    'minimax-china': [
      { id: 'MiniMax-M3', name: 'MiniMax-M3' },
    ],
  })
  const models = await visionCapableModels(ctx)
  assert.deepEqual(models, [{ provider: 'deepseek-account', model: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }])
})

test('识图候选：一个都没有时返回空数组（不报错）', async () => {
  const ctx = llmCtx({
    'deepseek-account': [{ id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', inputModalities: ['text'] }],
  })
  assert.deepEqual(await visionCapableModels(ctx), [])
})

test('识图候选：某个提供方读取失败时跳过它，不影响其它提供方', async () => {
  const ctx = llmCtx({
    broken: null,
    good: [{ id: 'gpt-image', name: 'GPT Image', inputModalities: ['text', 'image'] }],
  })
  const models = await visionCapableModels(ctx)
  assert.deepEqual(models, [{ provider: 'good', model: 'gpt-image', name: 'GPT Image' }])
})

test('识图候选：按上限截断，避免给用户列一长串', async () => {
  const ctx = llmCtx({
    many: [
      { id: 'a', name: 'A', inputModalities: ['text', 'image'] },
      { id: 'b', name: 'B', inputModalities: ['text', 'image'] },
      { id: 'c', name: 'C', inputModalities: ['text', 'image'] },
      { id: 'd', name: 'D', inputModalities: ['text', 'image'] },
    ],
  })
  assert.equal((await visionCapableModels(ctx, 2)).length, 2)
})

test('提示文案：有可切换模型时点名具体模型', () => {
  const message = visionUnsupportedMessage(
    [{ provider: 'deepseek-account', model: 'deepseek-flash', name: 'DeepSeek-V4.1-Flash' }],
    '参考封面图',
  )
  assert.match(message, /不支持识图/)
  assert.match(message, /参考封面图/)
  assert.match(message, /DeepSeek-V4\.1-Flash/)
})

test('提示文案：没有可切换模型时不编造名字', () => {
  const message = visionUnsupportedMessage([], '参考插图')
  assert.match(message, /不支持识图/)
  assert.match(message, /参考插图/)
  assert.doesNotMatch(message, /（如/)
})

test('客户端提示文案与服务端一致地点名模型', () => {
  const text = visionNoticeText([{ provider: 'p', model: 'm', name: 'MiniMax M3' }], '参考封面图')
  assert.match(text, /MiniMax M3/)
  assert.match(text, /参考封面图/)
})

test('客户端候选过滤：缺 provider 或 model 的条目不算候选', () => {
  assert.deepEqual(
    visionCapableCandidates([{ provider: 'p', model: 'm', name: 'ok' }, { provider: '', model: 'm' }, { provider: 'p' }, null]),
    [{ provider: 'p', model: 'm', name: 'ok' }],
  )
})
