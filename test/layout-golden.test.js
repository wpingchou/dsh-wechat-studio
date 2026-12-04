import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { test } from 'node:test'
import { renderFragment, renderPage, STYLES } from '../vendor/layout/layout.js'
import { build, checkSpec } from '../vendor/layout/banner.js'

// 期望值由原 Python 版 layout.py / banner.py 生成，JS 引擎必须逐字节一致
// （新增 review 版式后，页面里多了一份该版式的 HTML，期望值已按同样规则重新生成）
const dir = new URL('./fixtures/layout-golden/', import.meta.url)
const expected = JSON.parse(await readFile(new URL('expected.json', dir), 'utf8'))
const sha256 = s => createHash('sha256').update(s).digest('hex')

test('排版引擎输出与原 Python 版逐字节一致', async () => {
  const md = await readFile(new URL('article.md', dir), 'utf8')
  const banner = JSON.parse(await readFile(new URL('banner.json', dir), 'utf8'))
  const page = renderPage(md, { banner, outro: 'true', name: 'article.md' })
  assert.equal(page.filename, expected.page.filename)
  assert.equal(Buffer.byteLength(page.html), expected.page.bytes)
  assert.equal(sha256(page.html), expected.page.sha256)
  assert.match(page.report, /统计：图片 2，图注 3，视频占位 1，动画卡 4，滑动卡 1/)
})

test('开头横幅各版式与原 Python 版逐字节一致', () => {
  for (const { spec, sha256: want, issues } of expected.banners) {
    const svg = build(structuredClone(spec))
    const name = spec.style || spec.scene.layout
    assert.equal(sha256(svg), want, `${name} 横幅输出变了`)
    assert.deepEqual(checkSpec(structuredClone(spec), [svg]), issues, `${name} 横幅自查结果变了`)
  }
})

test('排版不再依赖 Python', async () => {
  const files = await readdir(new URL('../vendor/layout/', import.meta.url))
  assert.deepEqual(files.filter(f => f.endsWith('.py')), [])
  const src = await readFile(new URL('../src/layout.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /child_process|python/)
})

test('头像留空自动注入作者首字徽章兜底逻辑与获取指引', async () => {
  const banner = JSON.parse(await readFile(new URL('banner.json', dir), 'utf8'))
  const page = renderPage('# 标题\n\n一段正文。', { banner, outro: 'true', brandAuthor: 'alex的笔记', name: 'demo.md' })
  assert.match(page.html, /<meta name="referrer" content="no-referrer">/)
  assert.match(page.html, /"avatar_initial":\s*"A"/)
  assert.match(page.html, /function avatarBadgeHtml\(\)/)
  assert.match(page.html, /function avatarBadgeSvg\(/)
  assert.match(page.html, /改用默认徽章直接复制/)
  assert.match(page.html, /内容管理 → 素材库/)
  assert.doesNotMatch(page.html, /本地图片预览/)
  assert.doesNotMatch(page.html, /请填写头像的公众号图片地址/)
})

test('所有风格的正文图片均使用 inline-block 以便在公众号缩小后居中及自由对齐', () => {
  const md = '# 标题\n\n![设置页截图](https://mmbiz.qpic.cn/demo.png)\n'
  for (const style of Object.keys(STYLES)) {
    const { html } = renderFragment(md, { style, theme: 'orange', outro: 'false' })
    const match = html.match(/<section style="margin:2[46]px 0;text-align:center;"><img src="https:\/\/mmbiz\.qpic\.cn\/demo\.png" style="([^"]+)"\/>/)
    assert.ok(match, `${style} 风格未按预期输出图片容器`)
    assert.match(match[1], /display:inline-block;/, `${style} 风格图片应使用 display:inline-block`)
    assert.match(match[1], /vertical-align:top;/, `${style} 风格图片应使用 vertical-align:top`)
    assert.doesNotMatch(match[1], /display:block/, `${style} 风格图片不应使用 display:block`)
  }
})

test('评测版式按技术评测长文的结构输出：中文数字章节、蓝底表头、深色代码块、三种色块', () => {
  const md = [
    '# 标题',
    '',
    '## 实测结果 | RESULTS',
    '',
    '正文段落。',
    '',
    '### 第一步：跑分',
    '',
    '| 项目 | 分数 |',
    '| --- | --- |',
    '| 冷启动 | 1.2s |',
    '',
    '```bash',
    'npm i demo',
    '```',
    '',
    '> [!TIP]',
    '> 这条算小技巧。',
    '',
    '> [!WARN]',
    '> 这条要泼冷水。',
    '',
    '> [!QUOTE]',
    '> 金句要有判断。',
    '',
    '---',
    '',
  ].join('\n')
  const { html } = renderFragment(md, { style: 'review', theme: 'electric', outro: 'false' })
  assert.match(html, /border-left:3px solid #4A6CF7;"><p style="margin:0;font-size:19px;font-weight:700;color:#1A1A2E;/, '二级标题应是 3px 竖条 + 19px 深墨标题')
  assert.match(html, /一、实测结果/, '二级标题应使用中文数字编号')
  assert.match(html, /<th style="padding:10px 12px;font-weight:600;text-align:left;font-size:13px;background:#4A6CF7;color:#FFFFFF;/, '表头应是蓝底白字，首列左对齐')
  assert.match(html, /background:#1E1E2E;padding:16px 18px;/, '代码块应是深色块')
  assert.match(html, /border:1px solid #BBF7D0;background:#F0FDF4/, '小技巧块应是绿卡')
  assert.match(html, /border:1px solid #FCD34D;background:#FEF3C7/, '注意块应是黄卡')
  assert.match(html, /background:#1A1A2E;text-align:center;/, '金句应是深色卡')
})

test('评测版式补齐开篇卡、结论卡与实心信息卡', () => {
  const md = [
    '# 这工具好用到有点吓人 | PONYTAIL',
    '',
    '一句话判断：它把「少写代码」变成了默认动作。',
    '',
    '## 实测',
    '',
    '正文。',
    '',
    '> [!CARD]',
    '> 原始脚本：github.com/example/repo',
  ].join('\n')
  const { html } = renderFragment(md, { style: 'review', theme: 'electric', outro: 'false', brandAuthor: '极限编程驿站' })
  assert.match(html, /background:#1A1A2E;padding:44px 28px 36px;"><p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#A0C4FF;">极限编程驿站/, '开篇卡顶部应是公众号名小标签')
  assert.match(html, /background:#1A1A2E;padding:44px 28px 36px;">.*PONYTAIL/, '一级标题应排成深色开篇卡，英文副标在上')
  assert.match(html, /background:#1A1A2E;padding:44px 28px 36px;">[\s\S]*font-size:24px;font-weight:700/, '开篇卡主标题应是 24px 白字')
  assert.match(html, /background:#EEF1FF;padding:18px 20px;/, '首个自然段应是浅蓝结论卡')
  assert.match(html, /background:#4A6CF7;padding:14px 18px;text-align:center;/, '信息卡应是实心主色块')
  assert.doesNotMatch(html, /<p style="margin:0 0 22px;font-size:15px;line-height:1\.9;letter-spacing:0\.4px;color:#333333;text-align:justify;">一句话判断/, '结论卡里的首段不应再套普通段落样式')
})
