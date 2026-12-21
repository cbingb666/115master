import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { updateIssueVersion } from './sync-issue-version.mjs'

const template = readFileSync(new URL('../ISSUE_TEMPLATE/bug_report.yml', import.meta.url), 'utf8')
const { version } = JSON.parse(readFileSync(new URL('../../apps/monkey/package.json', import.meta.url), 'utf8'))
const [major, minor, patch] = version.split('.')
const next = `${major}.${minor}.${Number(patch) + 1}`
const currentLine = `        - v${version}\n`

test('真实表单以当前脚本版本开头，升版只增加一行，重跑不改动', () => {
  assert.equal(updateIssueVersion(template, version), template)
  const updated = updateIssueVersion(template, next)
  assert.notEqual(updated, template)
  assert.equal(updated, template.replace(currentLine, `        - v${next}\n${currentLine}`))
  assert.equal(updateIssueVersion(updated, next), updated)
})

test('命令只改写 script-version，保留其余下拉、预发布标识和测试入口', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), '115master-issue-version-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = join(cwd, '.github/ISSUE_TEMPLATE')
  mkdirSync(dir, { recursive: true })
  const path = join(dir, 'bug_report.yml')
  const source = `body:
  - type: dropdown
    id: another-version
    attributes:
      label: 其他版本
      options:
        - v1.2.9
  - type: dropdown
    id: script-version
    attributes:
      label: 脚本版本
      options:
        - v1.2.9
        - v1.2.8（预发布）
        - 测试版或自编译版（请在复现步骤里写构建号）
    validations:
      required: true
`
  const anchor = source.lastIndexOf('        - v1.2.9')
  writeFileSync(path, source)
  const script = join(import.meta.dirname, 'sync-issue-version.mjs')
  execFileSync('node', [script, '1.2.10'], { cwd })
  assert.equal(readFileSync(path, 'utf8'), `${source.slice(0, anchor)}        - v1.2.10\n${source.slice(anchor)}`)

  const broken = source.replace('id: script-version', 'id: missing')
  writeFileSync(path, broken)
  assert.throws(() => execFileSync('node', [script, '1.2.10'], { cwd, stdio: 'pipe' }), { status: 1 })
  assert.equal(readFileSync(path, 'utf8'), broken)
})

test('拒绝非正式版本号和倒退的版本', () => {
  for (const invalid of [undefined, '', '2.3', 'v2.2.2', '02.2.2', '2.3.0-beta.1', '2.2.3\n- x', '0.0.1'])
    assert.throws(() => updateIssueVersion(template, invalid), /version/)
})

test('模板缺失、重复或不再是必填且无预选的单选版本列表时停止', () => {
  for (const [original, replacement] of [
    ['id: script-version', 'id: other'],
    ['id: browser\n', 'id: script-version\n'],
    ['type: dropdown', 'type: input'],
    ['required: true', 'required: false'],
    ['options:', 'default: 0\n      options:'],
    ['options:', 'multiple: true\n      options:'],
    ['options:', 'items:'],
    [currentLine, currentLine.repeat(2)],
    [currentLine, '        - 最新版\n'],
    ['测试版或自编译版', '其他'],
  ]) {
    const broken = template.replace(original, replacement)
    assert.notEqual(broken, template)
    assert.throws(() => updateIssueVersion(broken, next), /script-version/)
  }
  assert.throws(() => updateIssueVersion('body: [', next))
})
