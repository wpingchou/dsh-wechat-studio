// 调模型和读 skill。写作、标题、去 AI 味都由 skills/ 里的 Markdown 驱动，
// 用户可以在 <DSH_HOME>/wechat-studio/skills/ 放同名文件覆盖。
import { randomUUID } from 'node:crypto'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractBalancedJsonSlice, parseDataImageUri, repairLooseJson } from './derive-shared.js'

const BUNDLED = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')
const SESSION_ID = `dsh-wechat-studio-${randomUUID()}`
export const SKILL_NAMES = ['writer', 'headline', 'humanizer', 'zhuque', 'banner', 'repurpose-thread', 'repurpose-xhs']
export const COVER_SKILL_DIR = join(BUNDLED, 'linyuebanzi-cover-banner')
export const INLINE_DIAGRAM_SKILL_DIR = join(BUNDLED, 'linyuebanzi-inline-diagram')
export const SVG_CARDS_SKILL_DIR = join(BUNDLED, 'wechat-svg-cards')

/** 最近一次模型调用的结果。选了模型不等于能用，比如还没配密钥。 */
export const modelStatus = { ok: null, error: null }

function stripFrontMatter(raw) {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}

async function readTextOrNull(path) {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'EISDIR') return null
    throw err
  }
}

/**
 * 一份 skill 有两种放法：`<name>.md` 单文件，或 `<name>/SKILL.md` 目录（目录里的 references/*.md 按文件名顺序附在正文后）。
 * @returns {Promise<{ body: string, displayPath: string } | null>}
 */
async function readSkillFrom(dir, name) {
  const flat = await readTextOrNull(join(dir, `${name}.md`))
  if (flat !== null) return { body: stripFrontMatter(flat), displayPath: `${name}.md` }
  const main = await readTextOrNull(join(dir, name, 'SKILL.md'))
  if (main === null) return null
  const parts = [stripFrontMatter(main)]
  const refDir = join(dir, name, 'references')
  let refs = []
  try {
    refs = (await readdir(refDir)).filter(file => file.endsWith('.md')).sort()
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  for (const file of refs) {
    const text = await readTextOrNull(join(refDir, file))
    if (text) parts.push(`## 参考 · ${file.replace(/\.md$/, '')}\n\n${text.trim()}`)
  }
  return { body: parts.join('\n\n'), displayPath: `${name}/SKILL.md` }
}

export async function loadSkill(name, overrideDir) {
  if (!SKILL_NAMES.includes(name)) throw new Error(`未知的 skill：${name}`)
  for (const dir of [overrideDir, BUNDLED]) {
    if (!dir) continue
    const found = await readSkillFrom(dir, name)
    if (found) return found.body
  }
  throw new Error(`找不到 skill 文件：${name}.md 或 ${name}/SKILL.md`)
}

/**
 * 每份 skill 当前用的是哪一份：用户在覆盖目录放了同名文件就用它，否则用插件内置的。
 * @param {string} overrideDir - 覆盖目录。
 * @returns {Promise<Array<{name: string, source: 'user'|'bundled', path: string, chars: number}>>} 列表。
 */
export async function skillSources(overrideDir) {
  const entries = SKILL_NAMES.map(name => ({
    name, display: null, rels: [`${name}.md`, `${name}/SKILL.md`], sources: [[overrideDir, 'user'], [BUNDLED, 'bundled']],
  }))
  entries.push({ name: 'cover', display: 'linyuebanzi-cover-banner/SKILL.md', rels: ['SKILL.md'], sources: [[COVER_SKILL_DIR, 'bundled']] })
  entries.push({
    name: 'inline-diagram', display: 'linyuebanzi-inline-diagram/SKILL.md', rels: ['SKILL.md'],
    sources: [[overrideDir ? join(overrideDir, 'linyuebanzi-inline-diagram') : null, 'user'], [INLINE_DIAGRAM_SKILL_DIR, 'bundled']],
  })
  entries.push({
    name: 'wechat-svg-cards', display: 'wechat-svg-cards/SKILL.md', rels: ['SKILL.md'],
    sources: [[overrideDir ? join(overrideDir, 'wechat-svg-cards') : null, 'user'], [SVG_CARDS_SKILL_DIR, 'bundled']],
  })
  return Promise.all(entries.map(async ({ name, display, rels, sources }) => {
    const displayPath = display ?? rels[0]
    for (const [dir, source] of sources) {
      if (!dir) continue
      for (const rel of rels) {
        const path = join(dir, rel)
        try {
          const info = await stat(path)
          if (info.isFile()) return { name, source, path, displayPath: display ?? rel, chars: info.size }
        } catch {
          // 没有就看下一个
        }
      }
    }
    return { name, source: 'missing', path: '', displayPath, chars: 0 }
  }))
}

// 用户在插件里指定的模型；null 表示跟随 DeepSeek Harness 的默认模型
let override = null

export function setModelOverride(selection) {
  override = selection?.provider && selection?.model ? { provider: selection.provider, model: selection.model } : null
}

export function modelOverride() {
  return override
}

export function defaultSelection(ctx) {
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection()
    return selection?.provider && selection?.model ? { provider: selection.provider, model: selection.model } : null
  } catch {
    return null
  }
}

/** 实际要用的模型：指定了就用指定的，否则跟随 DSH 默认。 */
export function modelInfo(ctx) {
  if (!ctx.get('llm')) return null
  return override ?? defaultSelection(ctx)
}

/** Configured output budget, when the host exposes exact model metadata. */
export async function configuredModelMaxTokens(ctx) {
  try {
    const info = modelInfo(ctx)
    if (!info) return null
    const resolved = await ctx.get('llm').resolveModelInfo?.(info.provider, info.model)
    const maxTokens = resolved?.defaultMaxTokens
    return Number.isSafeInteger(maxTokens) && maxTokens > 0 ? maxTokens : null
  } catch {
    return null
  }
}

function extractModelModalities(model) {
  if (!model || typeof model !== 'object') return null
  const list = Array.isArray(model.inputModalities)
    ? model.inputModalities
    : Array.isArray(model.input)
      ? model.input
      : Array.isArray(model.modalities)
        ? model.modalities
        : null
  return list ? list.map(v => String(v).toLowerCase()) : null
}

/**
 * 列出 DSH 里已接入的提供方和它们公布的模型，给模型选择器用。某个提供方读失败就跳过，不影响其他的。
 * @param {object} ctx - Cordis 上下文。
 */
export async function listModels(ctx) {
  const llm = ctx.get('llm')
  if (typeof llm?.listProviders !== 'function') return []
  const providers = llm ? await llm.listProviders() : []
  const settled = await Promise.allSettled(providers.map(async p => ({
    provider: p.id, name: p.name || p.id,
    models: (await llm.listModels(p.id)).map(m => {
      const modalities = extractModelModalities(m)
      return {
        id: m.id,
        name: m.name || m.id,
        ...(modalities ? { inputModalities: modalities, supportsImages: modalities.includes('image') } : {}),
      }
    }),
  })))
  return settled.filter(r => r.status === 'fulfilled').map(r => r.value).filter(p => p.models.length)
}

/** 查询当前激活模型是否声明支持识图：true 支持 / false 明确不支持 / null 未声明（运行时自适应）。 */
export async function modelVisionSupport(ctx) {
  const info = modelInfo(ctx)
  if (!info) return null
  const llm = ctx.get('llm')
  if (typeof llm?.listModels !== 'function') return null
  try {
    const models = await llm.listModels(info.provider)
    const hit = (Array.isArray(models) ? models : []).find(m => m?.id === info.model)
    const modalities = extractModelModalities(hit)
    if (!modalities) return null
    return modalities.includes('image')
  } catch {
    return null
  }
}

/**
 * 找出当前接得上的、支持识图的模型，让提示能直接点名可切换的目标，而不是让用户自己猜。
 * 只认「明确声明了 image」的模型；未声明模态的模型不列（运行时才知道，列出来也不可靠）。
 * @param {object} ctx - Cordis 上下文。
 * @param {number} [limit] - 最多返回几个。
 * @returns {Promise<Array<{provider: string, model: string, name: string}>>} 可切换的识图模型。
 */
export async function visionCapableModels(ctx, limit = 3) {
  // 这个函数只用来把提示写得更有用，绝不能因为它自己出错而盖掉原本的错误。
  try {
    const providers = await listModels(ctx)
    const out = []
    for (const p of providers) {
      for (const m of p.models) {
        if (m.supportsImages === true) out.push({ provider: p.provider, model: m.id, name: m.name })
      }
    }
    return out.slice(0, limit)
  } catch {
    return []
  }
}

/**
 * 生成「当前模型不支持识图」的提示文案：能点名可切换的识图模型就点名，
 * 免得用户只看到一句「请切换到多模态模型」却不知道切到哪个。
 * @param {Array<{provider: string, model: string, name: string}>} visionModels - 可切换的识图模型。
 * @param {string} [subject] - 操作对象描述，如「参考封面图」。
 * @returns {string} 提示文案。
 */
export function visionUnsupportedMessage(visionModels, subject = '参考图') {
  const base = `当前模型不支持识图，无法模仿${subject}`
  if (!visionModels?.length) return `${base}，请切换到支持视觉的多模态模型，或移除图片仅用文字诉求创建。`
  const names = visionModels.map(m => m.name).filter(Boolean)
  const listed = names.length ? `（如 ${names.join('、')}）` : ''
  return `${base}，请切换到支持视觉的多模态模型${listed}，或移除图片仅用文字诉求创建。`
}

function isImageUnsupportedError(err) {
  const msg = String(err?.message ?? err ?? '')
  return /unsupported_content|does_not_support_images|does not support image|inputmodalit|image.*not.*support|vision.*not.*support|multimodal.*not.*support|unknown content type.*image|不支持.*图|不支持识图|不支持视觉/i.test(msg)
}

async function buildUserContent(ctx, user, images, attachmentCache = null) {
  const parts = [{ type: 'text', text: user }]
  const attachments = ctx.get('attachments')
  const validEntries = []
  for (const image of Array.isArray(images) ? images : []) {
    const dataUrl = typeof image === 'string' ? image : image?.dataUrl
    const id = typeof image?.id === 'string' && /^ref-(?:[1-9]|10)$/.test(image.id)
      ? image.id
      : ''
    const parsed = parseDataImageUri(dataUrl)
    if (!parsed) continue
    validEntries.push({ id, dataUrl, parsed })
  }
  if (!validEntries.length) return parts

  const resolvedParts = await Promise.all(validEntries.map(async ({ id, dataUrl, parsed }) => {
    if (attachments?.saveImage) {
      let pending = attachmentCache?.get(dataUrl)
      if (!pending) {
        pending = Promise.resolve().then(() => attachments.saveImage({
          data: Buffer.from(parsed.data, 'base64'),
          mediaType: parsed.mediaType,
        }))
        if (attachmentCache) {
          attachmentCache.set(dataUrl, pending)
          pending.catch(() => {
            if (attachmentCache.get(dataUrl) === pending) attachmentCache.delete(dataUrl)
          })
        }
      }
      const attachment = await pending
      return { id, imagePart: { type: 'image', attachment } }
    }
    return {
      id,
      imagePart: {
        type: 'image',
        mediaType: parsed.mediaType,
        mimeType: parsed.mediaType,
        data: parsed.data,
      },
    }
  }))

  for (const { id, imagePart } of resolvedParts) {
    if (id) parts.push({ type: 'text', text: `[参考图 ${id}]` })
    parts.push(imagePart)
  }
  return parts
}

/**
 * 调一次模型并流式回传文本。插件在会话之外调模型，所以自己带一个会话标识。
 * 支持可选传入 images（data:image/...;base64,...）：若当前模型不支持识图，自动优雅降级为纯文本重试并触发 onImageFallback。
 * @param {object} ctx - Cordis 上下文。
 * @param {{system: string, user: string, images?: Array<string | {id: string, dataUrl: string}>, task: string, maxTokens?: number, signal?: AbortSignal, onText?: (delta: string) => void, onFinish?: (kind: string | undefined) => void, onImageFallback?: (reason: string) => void, visionSupport?: boolean | null, attachmentCache?: Map<string, Promise<object>>}} request - 请求。
 * @returns {Promise<string>} 完整文本。
 */
export async function callModel(ctx, { system, user, images = [], strictImages = false, task, maxTokens = 8000, signal, onText, onFinish, onImageFallback, visionSupport, attachmentCache }) {
  const info = modelInfo(ctx)
  if (!info) {
    const isAntigravity = ctx.get?.('hostLabel') === 'antigravity'
    const message = isAntigravity
      ? '当前使用 Antigravity 对话协作模式，尚未配置面板直连 API Key。可点击交给 Antigravity 对话执行（免 Key），或在右上角配置自有 API Key。'
      : '当前没有可用模型，请先在 DeepSeek Harness 里配置好模型'
    throw Object.assign(new Error(message), { status: 400, code: 'NO_MODEL' })
  }
  const llm = ctx.get('llm')
  const validImages = (Array.isArray(images) ? images : []).filter(image => {
    const dataUrl = typeof image === 'string' ? image : image?.dataUrl
    return Boolean(parseDataImageUri(dataUrl))
  })

  const runOnce = async useImages => {
    const call = await llm.prepareCall({ provider: info.provider, model: info.model, maxTokens }, signal, controls => controls)
    let text = ''
    let finishKind
    const content = await buildUserContent(ctx, user, useImages ? validImages : [], attachmentCache)
    for await (const chunk of call.stream({
      ...call.config,
      system,
      messages: [{ role: 'user', content, source: { kind: 'dsh-wechat-studio', task } }],
      sessionId: SESSION_ID,
      signal,
    })) {
      if (chunk.type === 'text-delta') {
        text += chunk.text
        onText?.(chunk.text)
      } else if (chunk.type === 'finish') {
        finishKind = chunk.reason?.kind
        if (finishKind === 'error' || finishKind === 'aborted') {
          throw new Error(chunk.reason.failure?.message || '模型调用失败')
        }
      }
    }
    onFinish?.(finishKind)
    return text
  }

  try {
    let shouldSendImages = validImages.length > 0
    if (shouldSendImages) {
      const vision = visionSupport !== undefined ? visionSupport : await modelVisionSupport(ctx)
      if (vision === false) {
        if (strictImages) {
          throw Object.assign(
            new Error(visionUnsupportedMessage(await visionCapableModels(ctx), '参考图')),
            { status: 400, code: 'VISION_UNSUPPORTED' },
          )
        }
        shouldSendImages = false
        onImageFallback?.('当前所选模型未声明支持识图，已自动降级为纯文字设计（如需模仿参考图风格，请切换支持视觉的多模态模型）。')
      }
    }
    let text
    try {
      text = await runOnce(shouldSendImages)
    } catch (err) {
      if (shouldSendImages && isImageUnsupportedError(err)) {
        if (strictImages) {
          throw Object.assign(
            new Error('当前模型暂不支持图片输入，无法分析参考图；请切换到支持视觉的多模态模型，或移除参考图后仅用文字诉求创建。'),
            { status: 400, code: 'VISION_UNSUPPORTED', cause: err },
          )
        }
        onImageFallback?.('当前模型暂不支持图片输入，已自动忽略参考图并按文字继续生成（切换支持识图的模型即可参考配图风格）。')
        text = await runOnce(false)
      } else {
        throw err
      }
    }
    modelStatus.ok = true
    modelStatus.error = null
    return text
  } catch (err) {
    modelStatus.ok = false
    modelStatus.error = err.message
    throw err
  }
}

/** 从模型输出里取出 JSON，容忍外面包了代码块、思考标签、尾随逗号、字符串内裸换行或紧随其后的 CSS 块。 */
export function extractJson(text) {
  const source = String(text ?? '')
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/<xhs[-_](?:style|page[-_]style)\b[^>]*>[\s\S]*?(?:<\/xhs[-_](?:style|page[-_]style)>|$)/gi, '')
    .trim()
  const fenced = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(source)
  const candidates = [fenced?.[1], source]
  for (const candidate of candidates) {
    if (!candidate) continue
    const balanced = extractBalancedJsonSlice(candidate)
    const start = candidate.search(/[{[]/)
    const lastSlice = start === -1
      ? ''
      : (() => {
        const open = candidate[start]
        const end = candidate.lastIndexOf(open === '{' ? '}' : ']')
        return end > start ? candidate.slice(start, end + 1) : ''
      })()
    for (const slice of [balanced, lastSlice]) {
      const value = parseJsonSlice(slice)
      if (value !== undefined) return value
    }
  }
  // 模型常在真正的 JSON 前面写带着花括号的思考或示例，导致「首个 { 到末个 }」的切片被拼坏。
  // 兜底：从每个 { 起点各切一次平衡切片，取第一个能解析成功的。
  for (const candidate of candidates) {
    if (!candidate) continue
    const value = scanJsonObjects(candidate)
    if (value !== undefined) return value
  }
  return null
}

function parseJsonSlice(slice) {
  if (!slice) return undefined
  try {
    return JSON.parse(slice)
  } catch {
    try {
      return JSON.parse(repairLooseJson(slice))
    } catch {
      return undefined
    }
  }
}

function scanJsonObjects(candidate) {
  if (candidate.length > 200_000) return undefined
  const starts = []
  for (let i = candidate.length - 1; i >= 0 && starts.length < 400; i--) {
    if (candidate[i] === '{') starts.push(i)
  }
  for (const start of starts.reverse()) {
    const value = parseJsonSlice(extractBalancedJsonSlice(candidate.slice(start)))
    if (value !== undefined) return value
  }
  return undefined
}

/** 模型常把整篇包在 ```markdown 里，或者在前面加一句「好的，以下是……」。 */
export function cleanMarkdown(text) {
  let out = String(text ?? '').trim()
  const fenced = /^```(?:markdown|md)?\n([\s\S]*?)\n```$/.exec(out)
  if (fenced) out = fenced[1].trim()
  return out
}
