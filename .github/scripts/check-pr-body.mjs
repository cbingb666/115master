import { readFileSync } from 'node:fs'
import process from 'node:process'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { toString } from 'mdast-util-to-string'

const template = readFileSync(new URL('../pull_request_template.md', import.meta.url), 'utf8')

function visible(node) {
  return toString(node, { includeHtml: false, includeImageAlt: false }).trim()
}

function sections(blocks) {
  return blocks.filter(node => node.type === 'heading' && node.depth === 2)
}

const required = sections(fromMarkdown(template).children).map(visible)

function filled(text) {
  const value = text.replace(/[^\p{L}\p{N}]/gu, '')
  return value.length > 0 && !/^(?:待填写?|待补充|占位|TODO|TBD|NA|无|改前|改后|before|after)$/i.test(value)
}

function mediaCount(node) {
  if (node.type === 'image' || node.type === 'imageReference')
    return 1
  if (node.type === 'html')
    return node.value.match(/<(?:img|video)\b/gi)?.length ?? 0
  if (node.type === 'text')
    return node.value.match(/https:\/\/github\.com\/user-attachments\/assets\/\S+/g)?.length ?? 0
  return node.children?.reduce((count, child) => count + mediaCount(child), 0) ?? 0
}

function hasCaption(block) {
  if (block?.type !== 'paragraph' || mediaCount(block))
    return false
  const [label, ...description] = block.children
  return label.type === 'strong' && filled(visible(description))
}

export function checkBody(markdown) {
  const { children: blocks } = fromMarkdown(markdown)
  const headings = sections(blocks)
  if (headings.length !== required.length || headings.some((node, i) => visible(node) !== required[i]))
    return [`请按 .github/pull_request_template.md 保留二级标题及顺序：${required.join('、')}。`]

  const errors = []
  for (const [i, heading] of headings.entries()) {
    const end = headings[i + 1] ? blocks.indexOf(headings[i + 1]) : blocks.length
    const content = blocks.slice(blocks.indexOf(heading) + 1, end)
    if (!content.some(node => node.type !== 'heading' && filled(visible(node))))
      errors.push(`第 ${heading.position.start.line} 行的章节为空或只有占位，请填写具体内容。`)
  }

  for (const [i, block] of blocks.entries()) {
    const line = block.position.start.line
    if (block.type === 'html' && block.value.includes('<!--'))
      errors.push(`第 ${line} 行仍有注释，请删除模板提示。`)
    const count = mediaCount(block)
    if (!count)
      continue
    if (count > 1 || !['paragraph', 'html'].includes(block.type))
      errors.push(`第 ${line} 行请将每张图或视频分开，各自独占一段。`)
    if (!hasCaption(blocks[i + 1]))
      errors.push(`第 ${line} 行的证据缺少独立批注。下方空一行，写「**状态或时间点** 具体位置和变化」。`)
  }
  return errors
}

if (import.meta.main) {
  const [, , path] = process.argv
  const errors = path ? checkBody(readFileSync(path, 'utf8')) : ['用法：node .github/scripts/check-pr-body.mjs 正文文件']
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  }
  else {
    console.log('PR 正文结构通过。请人工核对证据、批注和渲染效果。')
  }
}
