// 「让模型输出严格 JSON 再校验」的统一调用层。
// 风格拆解这类提示词要求模型吐出很长的结构化模板，4000 tokens 很容易在中途被截断，
// 而截断后的输出解析不出 JSON——若重试仍用同样的预算，只会稳定复现同一个失败。
// 这里把三种失败分开处理：被长度上限截断 / 不是 JSON / JSON 通过了语法但没过质检，
// 并按失败类型给出针对性重试提示、必要时抬高预算，最终把模型输出的开头写进错误里便于排查。
import { appendFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callModel, extractJson } from './ai.js'

function httpError(status, message, extra) {
  return Object.assign(new Error(message), { status }, extra)
}

/**
 * 拆解失败时把模型原文落到临时文件，便于事后判断到底是截断、夹带解释，还是根本没按 JSON 回答。
 * 插件界面上只显示错误摘要，看不到原文——没有这份记录就只能猜。
 */
async function dumpRaw(task, attempt, finishKind, raw) {
  try {
    const path = join(tmpdir(), `dsh-wechat-${String(task || 'json').replace(/[^\w-]/g, '_')}.log`)
    const header = `\n===== ${new Date().toISOString()} attempt=${attempt + 1} finish=${finishKind ?? 'unknown'} chars=${String(raw ?? '').length} =====\n`
    await appendFile(path, `${header}${String(raw ?? '')}\n`, 'utf8')
  } catch {
    // 记录失败不影响主流程
  }
}

function collapse(text, limit) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
}

/** 去掉句尾标点，避免拼进模板后出现「。。」。 */
function trail(text) {
  return String(text ?? '').replace(/[。．.；;，,\s]+$/g, '').trim()
}

/**
 * 模型偶尔把长文本字段拆成数组或按键分块的对象（例如把 template 每段放一个 key），
 * 这里统一压平成带标签的纯文本，而不是直接判为空导致整次拆解作废。
 */
export function modelTextValue(value) {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(modelTextValue).filter(Boolean).join('\n')
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => {
        const text = modelTextValue(item)
        return text ? `${key}: ${text}` : ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

/** 模型有时把布尔值写成字符串或 0/1。 */
export function modelBoolean(value) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return ['true', 'yes', '1', '是', '有'].includes(value.trim().toLowerCase())
  return false
}

const TRUNCATED_NOTE = [
  '上次输出因长度上限被截断，JSON 没有闭合。',
  '这次请压缩篇幅：template 每个分块只写 1-2 句、guidance 不超过 300 字，',
  '确保整段 JSON 完整闭合，最后一个字符必须是 }。',
].join('')

function retryNote(truncated, issue) {
  if (truncated) return TRUNCATED_NOTE
  return [
    `上次输出未通过质检：${trail(issue)}。`,
    '请修正后重新只输出一个 JSON 对象本身——不要解释、不要 Markdown 代码围栏；',
    '字符串内容里需要引号时用中文引号「」，不要用英文双引号。',
  ].join('')
}

/**
 * 追加到结构化拆解提示词末尾的硬约束。模型对提示词最后一句最敏感，
 * 把「只输出 JSON 对象」放在收尾位置，能显著降低夹带解释、代码围栏和英文引号的概率。
 */
export const STRICT_JSON_OUTPUT_TAIL = [
  '现在直接输出这个 JSON 对象本身：第一个字符必须是 {，最后一个字符必须是 }。',
  '不要写任何解释、前言、后记，不要套 Markdown 代码围栏；字符串内容里需要引号时用中文引号「」，不要用英文双引号。',
].join('\n')

/**
 * 调用模型并拿到一份通过校验的 JSON 结果，失败时抛出 502。
 *
 * @param {object} ctx 宿主上下文。
 * @param {object} options
 * @param {string} options.system 系统提示词。
 * @param {string} options.user 用户提示词。
 * @param {string} options.task 任务标记，用于区分调用来源。
 * @param {string} options.label 错误文案里的产物名，如「风格模板」。
 * @param {(parsed: object) => any} options.parse 校验并归一化 JSON，校验失败直接抛错。
 * @param {Array} [options.images] 参考图。
 * @param {boolean} [options.strictImages] 参考图不可降级。
 * @param {AbortSignal} [options.signal] 外部取消信号。
 * @param {number} [options.firstMaxTokens] 首次预算。
 * @param {number} [options.retryMaxTokens] 被截断后的重试预算。
 * @param {number} [options.timeoutMs] 单次调用超时。
 */
const REPAIR_SYSTEM = [
  '你是 JSON 格式化器。',
  '把用户给你的内容改写成只含一个 JSON 对象的文本：保留原有信息，按给定的字段名组织，不要新增内容，不要评论，不要解释。',
  '第一个字符必须是 {，最后一个字符必须是 }；字符串里需要引号时用中文引号「」。',
].join('\n')

export async function callValidatedJson(ctx, {
  system,
  user,
  task,
  label,
  parse,
  schemaHint = '',
  images = [],
  strictImages = false,
  signal,
  firstMaxTokens = 4000,
  retryMaxTokens = 8000,
  timeoutMs = 90_000,
}) {
  if (typeof parse !== 'function') throw new TypeError('callValidatedJson 需要 parse 校验函数。')
  let issue = ''
  let truncated = false
  let parseFailed = false
  let rawHead = ''
  let lastRaw = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    let finishKind
    const raw = await callModel(ctx, {
      system,
      user: issue ? `${user}\n\n${retryNote(truncated, issue)}` : user,
      images,
      strictImages,
      task,
      maxTokens: truncated ? retryMaxTokens : firstMaxTokens,
      signal: signal ?? AbortSignal.timeout(timeoutMs),
      onFinish: kind => { finishKind = kind },
    })
    lastRaw = String(raw ?? '')
    rawHead = collapse(raw, 160)
    truncated = finishKind === 'length' || finishKind === 'max_tokens'
    if (!lastRaw.trim()) {
      parseFailed = true
      issue = truncated ? '输出被长度上限截断，JSON 未闭合' : '模型返回了空内容，没有给出任何 JSON'
      await dumpRaw(task, attempt, finishKind, raw)
      continue
    }
    const parsed = extractJson(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      parseFailed = true
      issue = truncated ? '输出被长度上限截断，JSON 未闭合' : '未能解析出有效的 JSON 对象'
      await dumpRaw(task, attempt, finishKind, raw)
      continue
    }
    parseFailed = false
    try {
      return await parse(parsed)
    } catch (err) {
      issue = err?.message || 'JSON 内容不符合要求'
    }
  }
  // 两轮都没拿到 JSON：把最后那份原文交给一个只做「格式化」的轻量再来一次。
  // 模型常常把正确内容写成散文、代码围栏或字段名不对，这一步能救回大部分情况。
  if (parseFailed && lastRaw.trim()) {
    const repaired = await callModel(ctx, {
      system: REPAIR_SYSTEM,
      user: [
        schemaHint ? `目标结构：${schemaHint}` : '目标结构：一个 JSON 对象。',
        '',
        '要整理的原始输出：',
        lastRaw.length > 12000 ? `${lastRaw.slice(0, 12000)}\n（后文已省略）` : lastRaw,
      ].join('\n'),
      task: `${task}-repair`,
      maxTokens: 6000,
      signal: signal ?? AbortSignal.timeout(timeoutMs),
    })
    const parsed = extractJson(repaired)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      try {
        return await parse(parsed)
      } catch (err) {
        issue = err?.message || 'JSON 内容不符合要求'
      }
    }
  }
  const detail = truncated
    ? `模型输出达到 ${retryMaxTokens} tokens 上限被截断，JSON 未能闭合，请重试或换用输出上限更高的模型`
    : `${trail(issue)}。`
  const excerpt = parseFailed && rawHead ? `（模型输出开头：「${rawHead}」）` : ''
  throw httpError(502, `模型未生成合格的${label}：${detail}${excerpt}`)
}
