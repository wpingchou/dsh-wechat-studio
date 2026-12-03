// 「当前模型不支持识图」的提示文案与候选过滤：纯逻辑，便于单测。
// 目标是把「请切换到多模态模型」变成「请切换到这几个模型」，别让用户自己猜。

/**
 * 从服务端返回的模型清单里挑出可用的候选。
 * @param {Array<{provider: string, model: string, name: string}>} models - 候选模型。
 * @returns {Array<{provider: string, model: string, name: string}>} 去掉残缺项后的候选。
 */
export function visionCapableCandidates(models) {
  return (models ?? []).filter(m => m && m.provider && m.model)
}

/**
 * 生成一句带具体可切换模型名的提示。
 * @param {Array<{provider: string, model: string, name: string}>} models - 识图模型候选。
 * @param {string} [subject] - 操作对象描述。
 * @returns {string} 提示文案。
 */
export function visionNoticeText(models, subject = '参考图') {
  const names = visionCapableCandidates(models).map(m => m.name).filter(Boolean)
  const listed = names.length ? `（如 ${names.join('、')}）` : ''
  return `当前模型不支持识图，无法模仿${subject}，请切换到支持视觉的多模态模型${listed}，或移除图片仅用文字诉求创建。`
}
