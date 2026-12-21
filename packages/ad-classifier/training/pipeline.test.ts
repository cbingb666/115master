import type { LinearModel } from '../src/index.ts'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { createClassifier, features, version } from '../src/index.ts'
import { fixture } from './fixture.ts'
import { chooseThreshold, metrics } from './metrics.ts'
import { dataset, groups, label, readPages, split } from './pages.ts'

it('读取真实字段的两种分页格式，跨页保护同名配套', () => {
  const a = readPages(readFileSync('examples/pages.jsonl', 'utf8'), true)
  const b = readPages(readFileSync('examples/pages.json', 'utf8'))
  expect(a.rows[0].size).toBe(820000000)
  expect(label(groups(a.rows)).stats).toMatchObject({ normal: 2, ads: 0 })
  expect(label(groups(b.rows)).stats.abstained).toBe(2)
})

it('统计损坏页、重复项和目录，保留无指纹的独立文件，丢弃无关字段', () => {
  const item = { fid: '1', n: 'a', s: -1, sha: 'invalid', pc: 'fictional' }
  const page = { data: [null, {}, { fc: 0 }, item, item, { ...item, fid: 2 }] }
  const { stats, rows } = readPages(['bad', '{"state":false,"data":[]}', JSON.stringify(page)].join('\n'), true)
  expect(stats).toMatchObject({ badPages: 2, folders: 1, invalid: 2, duplicates: 1, missingSha: 2 })
  expect(rows[0]).not.toHaveProperty('pc')
  expect(rows[0].size).toBeUndefined()
  expect(label(groups(rows)).stats.contents).toBe(2)
})

it('同源、同目录、同模板和同内容的传递闭包不跨集合', () => {
  const chain = [
    { id: '1', name: 'a', source: 'x' },
    { id: '2', name: 'b', source: 'x', dir: 'y' },
    { id: '3', name: '片名０１', dir: 'y' },
    { id: '4', name: '片名02', sha: 'a' },
    { id: '5', name: 'c', sha: 'a' },
  ]
  expect(groups(chain)).toEqual([chain])
  const rows = readPages(JSON.stringify(fixture())).rows
  const partitions = split(rows, 42)
  expect(partitions.map(p => p.length)).toEqual([24, 8, 8])
  expect(new Set(partitions.flat(2).map(r => r.id)).size).toBe(rows.length)
  expect(split(rows, 42)).toEqual(partitions)
  expect(split(rows, 43)).not.toEqual(partitions)
})

it('同一内容跨目录有别名时保留副本，遇到配套证据整组弃权', () => {
  const a = { id: '1', name: '加群.txt', dir: 'a', sha: 'one' }
  const b = { id: '2', name: '春.srt', dir: 'b', sha: 'one' }
  expect(label([[a]]).stats.abstained).toBe(1)
  expect(label([[a, b]]).stats).toMatchObject({ aliases: 1, copies: 1, ads: 2 })
  const out = label([[a, b, { id: '3', name: '春.mkv', dir: 'b' }]])
  expect(out.stats).toMatchObject({ conflicts: 2, abstained: 3 })
  expect(out.samples).toEqual([])
})

it('分层限额只影响训练集，不足与单类终止', () => {
  const rows = readPages(JSON.stringify(fixture())).rows
  const a = dataset(rows, 5, 10)
  expect(a.train.filter(s => s.y)).toHaveLength(10)
  expect(a.train).toHaveLength(20)
  expect(a.parts).toEqual(dataset(rows, 5, 20).parts)
  expect(a.train[0].file).toEqual({ name: expect.any(String), size: expect.any(Number) })
  expect(() => dataset(rows.slice(0, 10), 5, 10)).toThrow()
  expect(() => dataset(rows.filter(r => r.seconds && !r.name.includes('12345')), 5, 10)).toThrow()
})

it('验证阈值处理并列分数，误报分母为正常样本', () => {
  expect(chooseThreshold([1, 0, 0, 1], [0.9, 0.8, 0.8, 0.8])).toBe(0.9)
  expect(metrics([1, 1, 0, 0], [0.8, 0.1, 0.9, 0], 0.8)).toEqual({
    tp: 1,
    tn: 1,
    fp: 1,
    fn: 1,
    precision: 0.5,
    recall: 0.5,
    fpr: 0.5,
    per10000: 5000,
    coverage: 0.5,
  })
  expect(metrics([1], [0], 1).fpr).toBeNull()
})

function linear(kind: LinearModel['kind'], length: number): LinearModel {
  return {
    kind,
    version,
    threshold: 0.5,
    bias: 0,
    mean: Array.from({ length }, () => 0),
    scale: Array.from({ length }, () => 1),
    weights: Array.from({ length }, () => 1),
  }
}

it('线性推理不需要目录，检查版本、维度、缺失大小和非有限输入', () => {
  const file = { name: `${'一'.repeat(18)}二.txt` }
  const model = linear('combined', 264)
  expect(() => createClassifier({ ...model, version: 'old' })).toThrow()
  expect(() => createClassifier({ ...model, scale: [0] })).toThrow()
  expect(() => createClassifier(model)([file])).toThrow()
  expect(() => features('combined', file, [Number.NaN])).toThrow()
  expect(features('structure', file)[0]).toBe(0)
  expect(features('structure', { ...file, size: 0 })[0]).toBe(1)
  expect(features('grams', file)).not.toEqual(features('grams', { name: '一'.repeat(18) }))
  const grams = linear('grams', 1024)
  expect(createClassifier(grams)([file])[0].candidate).toBe(true)
  const predict = createClassifier(model, () => [Array.from({ length: 256 }, () => 0)])
  expect(predict([file])[0].score).toBeGreaterThan(0.5)
})
