import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { checkBody } from './check-pr-body.mjs'

const template = readFileSync(new URL('../pull_request_template.md', import.meta.url), 'utf8')

function fill(...paragraphs) {
  return template.replace(/<!--[\s\S]*?-->/g, '').replace(/^## .+$/gm, heading => `${heading}\n\n${paragraphs.shift() ?? ''}`)
}

const before = '![列表](before.png)\n\n**改前** 第一行只显示文件名。'
const after = '<img src="after.png" alt="列表">\n\n**改后** 文件名下方显示收藏、评分和标签。'
const comparison = fill(
  '用户现在能在最近播放列表中看到影片评分。',
  `${before}\n\n${after}`,
  '最近播放复用文件列表的徽章。',
  '打开最近播放，第一行显示五颗星。',
)
const workflow = fill(
  'Agent 提交前能发现漏写的批注。',
  '删除第二张图的批注，命令退出码从 0 变为 1。',
  '只检查指定的正文文件。',
  '运行 node --test，正反例均通过。',
)

test('按仓库模板填写的图文对比、非视觉改动和录屏均可提交', () => {
  for (const body of [
    comparison,
    workflow,
    `${workflow}\n\nhttps://github.com/user-attachments/assets/demo\n\n**00:05** 第一行出现评分。`,
  ]) {
    assert.deepEqual(checkBody(body), [])
  }
})

test('空模板、占位、非模板、隐藏标题和缺失章节不能提交', () => {
  assert.match(checkBody(template).join(), /为空/)
  for (const placeholder of ['TODO', '[待填写]', '...', '<!-- 提示 -->'])
    assert.match(checkBody(workflow.replace('只检查指定的正文文件。', placeholder)).join(), /占位/)
  for (const body of ['## Why\n\n改动', `<!--\n${workflow}\n-->`, `~~~\n${workflow}\n~~~`, workflow.replace(/^## .+$/m, '')])
    assert.match(checkBody(body).join(), /二级标题/)
})

test('逐项检查批注，拒绝只写标签、总图注和同段多图', () => {
  for (const body of [
    comparison.replace('**改前** 第一行只显示文件名。', ''),
    comparison.replace('文件名下方显示收藏、评分和标签。', ''),
    comparison.replace(after, '![改后](after.png)\n\n改后'),
    comparison.replace(before, '![一](a) ![二](b)\n\n**对比** 请看右侧。'),
    `${comparison}\n\n<video src="demo.mp4"></video>`,
    `${workflow}\n\nhttps://github.com/user-attachments/assets/demo`,
  ]) {
    assert.match(checkBody(body).join(), /独立批注|独占一段/)
  }
})

test('忽略代码里的示例和普通文件名，不执行正文', () => {
  const body = `${workflow}\n\n更新 demo.png 和 movie.mp4。\n\n~~~sh\n![图](demo.png)\n~~~\n\n\${process.exit(1)}`
  assert.deepEqual(checkBody(body), [])
})
