import type { Example } from './review.ts'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { afterEach, expect, it } from 'vitest'
import { partition } from './cohort.ts'
import { snapshotFamilies } from './families.ts'
import { fixture } from './fixture.ts'
import { readPages } from './pages.ts'
import { render } from './review.ts'
import { replay, snapshot } from './snapshot.ts'

const dirs: string[] = []
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'review-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

it('训练区连接行被删后，测试区仍按全量家族统计', () => {
  const dir = setup()
  const input = join(dir, 'input.json')
  const pages = fixture()
  const { original } = partition(readPages(JSON.stringify(pages)).rows, 42)
  const sources = [original[0][0], ...original[2].slice(0, 2)].map(group => group[0].source)
  for (const page of pages) {
    const i = sources.indexOf(page.source)
    if (i >= 0 && page.data.length === 5)
      page.data[0].n = ['甲[one.com][two.org].mkv', '乙[one.com].mkv', '丙[two.org].mkv'][i]
  }
  writeFileSync(input, JSON.stringify(pages))
  snapshot(input, dir, 42, 2000, 8, false, batch => batch.map(() => 'D'))
  const frozen = replay(input, dir, 42, 2000)
  expect(snapshotFamilies(input, frozen).splits[2]).toMatchObject({ groups: 7, localGroups: 8 })
  writeFileSync(input, '[]')
  expect(() => snapshotFamilies(input, frozen)).toThrow()
})

function example(id: number, name: string, fields: Partial<Example> = {}): Example {
  return { row: { id: String(id), name }, family: id, size: 5, weak: 0, combined: 0.5, structure: 0, ...fields }
}

it('固定种子分层，组内每族一次，全页去重，边界分数列候选', () => {
  const items = [
    ...Array.from({ length: 10 }, (_, i) => example(i, `示例${i}`, { family: i % 5 })),
    example(10, '弱正', { weak: 1, combined: 0.3 }),
    example(11, '训练', { teacher: { vote: 'B', y: 0, trained: false } }),
  ]
  const html = render(items, 0.5, 0.5, 42)
  expect(html).toBe(render(items, 0.5, 0.5, 42))
  expect(html).toContain('疑似误报')
  expect(html).toContain('疑似漏报')
  expect(html).toContain('教师与组合树分歧')
  const names = [...html.matchAll(/<bdi>(.*?)<\/bdi>/g)].map(m => m[1])
  expect(new Set(names).size).toBe(10)
  const fp = html.split('<h2>疑似误报</h2>')[1].split('<h2>')[0]
  const families = [...fp.matchAll(/<bdi>示例(\d+)<\/bdi>/g)].map(m => Number(m[1]) % 5)
  expect(families).toHaveLength(4)
  expect(new Set(families).size).toBe(4)
  expect(html.match(/<bdi>弱正/g)).toHaveLength(1)
})

it('转义名称、隐藏联系方式、跳过敏感项，页面不加载外部资源', () => {
  const html = render([
    example(1, '演示<img src=x>\u202E&"\'@demo.txt'),
    example(2, 'token=demo'),
  ], 0.5, 0, 42)
  expect(html).toContain('演示&lt;img src=x&gt;&amp;&quot;&#39;…')
  expect(html).toContain('default-src \'none\'')
  expect(html).not.toMatch(/<img|<script|\u202E|demo|token|href=/)
})

it('必须显式启用，失败日志不回显输入和路径', () => {
  for (const flags of [[], ['--private']]) {
    const run = spawnSync(process.execPath, ['training/samples.ts', ...flags, '--input', 'demo-private', '--snapshot', 'demo-private', '--run', 'demo-private'], { encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stdout).toBe('')
    expect(run.stderr).not.toContain('demo-private')
  }
})

it('拒绝非忽略、已跟踪、过宽权限和链接目录，只写私有文件', () => {
  const cwd = setup()
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  git('init', '-q')
  const write = () => spawnSync(process.execPath, ['--input-type=module', '-e', `import { savePrivate } from ${JSON.stringify(resolve('training/review.ts'))}; savePrivate('fixture')`], { cwd }).status
  const dir = join(cwd, '.local/review')
  const path = join(dir, 'samples.html')
  expect(write()).toBe(1)
  expect(existsSync(path)).toBe(false)
  writeFileSync(join(cwd, '.gitignore'), '.local/\n')
  expect(write()).toBe(0)
  expect(readFileSync(path, 'utf8')).toBe('fixture')
  expect(statSync(path).mode & 0o777).toBe(0o600)
  git('add', '-f', '.local/review/samples.html')
  expect(write()).toBe(1)
  git('rm', '-q', '-f', '.local/review/samples.html')
  mkdirSync(dir, { recursive: true })
  chmodSync(dir, 0o755)
  expect(write()).toBe(1)
  rmSync(dir, { recursive: true })
  symlinkSync(setup(), dir)
  expect(write()).toBe(1)
  expect(existsSync(path)).toBe(false)
})
