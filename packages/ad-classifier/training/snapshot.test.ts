import type { Vote } from './cohort.ts'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { afterEach, expect, it, vi } from 'vitest'
import { candidates, decide, partition, sample } from './cohort.ts'
import { fixture } from './fixture.ts'
import { parseVotes, payload } from './luna.ts'
import { groups, readPages } from './pages.ts'
import { replay, snapshot } from './snapshot.ts'

const dirs: string[] = []
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'fixture-'))
  dirs.push(dir)
  const file = join(dir, 'input.json')
  writeFileSync(file, JSON.stringify(fixture()))
  return { dir, file }
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

it('输出字段白名单、原名开关与敏感行拦截', () => {
  const item = { row: { name: '示例.txt', size: 2048, id: 'private', dir: 'private', sha: 'private', source: 'private' }, context: ['视频'], k: 1 }
  expect(payload(item, false)).toEqual({ type: '文本', context: ['视频'], link: false, address: false, bait: false })
  expect(payload(item, true)).toEqual({ type: '文本', name: '示例.txt', context: ['视频'], sizeKiB: 2, seconds: undefined })
  for (const name of ['../x', 'token=demo', 'a@b', 'a\nb', 'pickcode.txt', '12345678901.txt'])
    expect(payload({ ...item, row: { ...item.row, name } }, true)).toBeNull()
})

it('缺项、非法枚举、不确定、冲突和类型不符均弃权', () => {
  const row = { name: '示例.txt', size: 42, id: 'a' }
  expect(parseVotes({ 0: 'A', 1: 'ignore', 3: ['B'] }, 4)).toEqual(['A', 'D', 'D', 'D'])
  expect(parseVotes(null, 1)).toEqual(['D'])
  expect(decide(row, -1, 'A')).toBe(1)
  for (const weak of [-2, 0])
    expect(decide(row, weak, 'A')).toBe(-1)
  for (const vote of ['D', 'B', 'C'] as const)
    expect(decide(row, 1, vote)).toBe(-1)
  expect(decide({ ...row, name: '影片.mp4' }, -1, 'B')).toBe(0)
})

it('家族连接域名、模板和内容，不沿目录扩散，抽样只取训练区且每族一次', () => {
  const rows = [
    { id: '1', name: '甲[example.com].jpg' },
    { id: '2', name: '乙[example.com].txt', sha: 'repeat' },
    { id: '3', name: '图001.jpg', sha: 'repeat' },
    { id: '4', name: '图002.jpg', dir: 'd' },
    { id: '5', name: '封面.jpg', dir: 'd' },
  ]
  expect(groups(rows, true).map(f => f.length)).toEqual([4, 1])
  const input = readPages(JSON.stringify(fixture())).rows
  const { clean, family } = partition(input, 42)
  const items = candidates(clean[0], family, 42, 100)
  expect(items).toEqual(candidates(clean[0], family, 42, 100))
  expect(new Set(items.map(i => family.get(i.row))).size).toBe(items.length)
  const held = new Set(clean.slice(1).flat().map(r => family.get(r)))
  expect(items.every(i => !held.has(family.get(i.row)))).toBe(true)
  const fit = sample(clean[0], family, 42, 2000, new Map())
  expect(fit.every(s => !held.has(family.get(s.row)))).toBe(true)
})

it('中断可续，离线重放锁定输入、模式、种子、缓存和标注', () => {
  const { file, dir } = setup()
  const args = [file, dir, 42, 2000, 30, false] as const
  const ask = vi.fn((batch: unknown[]): Vote[] => batch.map(() => 'D'))
  expect(() => snapshot(...args)).toThrow()
  const result = snapshot(...args, ask)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(snapshot(...args, ask).sent).toBe(0)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(replay(file, dir, 42, 2000).hash).toBe(result.hash)
  expect(() => snapshot(file, dir, 43, 2000, 30, false)).toThrow()
  expect(() => snapshot(file, dir, 42, 2000, 30, true)).toThrow()
  const path = join(dir, result.manifest.key, '0.json')
  rmSync(path)
  expect(() => snapshot(...args)).toThrow()
  expect(snapshot(...args, ask).hash).toBe(result.hash)
  writeFileSync(path, '{"votes":[]}')
  expect(() => snapshot(...args)).toThrow()
  writeFileSync(file, JSON.stringify(fixture(), null, 2))
  expect(() => snapshot(...args)).toThrow()
})

it.runIf(existsSync('.venv/bin/python'))('虚构快照离线复训，检查导出模型与来源', () => {
  const { file, dir } = setup()
  const result = snapshot(file, dir, 42, 2000, 8, false, batch => batch.map(() => 'D'))
  const run = spawnSync(process.execPath, ['training/train.ts', '--input', file, '--snapshot', dir, '--baseline'], { encoding: 'utf8' })
  expect(run.status).toBe(0)
  const path = run.stdout.match(/\.local\/run-[\w-]+/)![0]
  dirs.push(resolve(path))
  expect(JSON.parse(readFileSync(join(path, 'report.json'), 'utf8')).snapshot).toBe(result.hash)
  expect(existsSync(join(path, 'grams-linear.json'))).toBe(true)
})
