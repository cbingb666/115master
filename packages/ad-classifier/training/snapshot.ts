import type { Vote } from './cohort.ts'
import type { Row } from './pages.ts'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { candidates, decide, partition, sample } from './cohort.ts'
import { args, batchSize, model, payload, prompt } from './luna.ts'
import { InsufficientData, label, readPages } from './pages.ts'

type Ask = (batch: NonNullable<ReturnType<typeof payload>>[]) => Vote[]

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function save(path: string, value: unknown) {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 })
  renameSync(tmp, path)
}

export function snapshot(input: string, dir: string, seed: number, cap: number, limit: number, names: boolean, ask?: Ask) {
  if (![seed, cap, limit].every(Number.isSafeInteger) || seed < 0 || seed >= 2 ** 32 || cap < 8 || limit < 1)
    throw new Error('参数无效')
  const text = readFileSync(input, 'utf8')
  const jsonl = input.endsWith('.jsonl')
  const { rows, stats } = readPages(text, jsonl)
  if (stats.badPages || stats.invalid || !rows.length)
    throw new Error('输入损坏')
  const code = ['pages.ts', 'cohort.ts', 'luna.ts', 'snapshot.ts', '../src/index.ts'].map(file => digest(readFileSync(new URL(file, import.meta.url), 'utf8')))
  const config = { version: 1, model, args, batchSize, prompt, names, seed, cap, limit, code, data: digest(text), jsonl }
  const key = digest(JSON.stringify(config))
  const path = join(dir, 'snapshot.json')
  if (!ask && !existsSync(path))
    throw new Error('缺少快照')
  const { family, clean } = partition(rows, seed)
  const parts = clean.map(p => label([p], true))
  const queue = candidates(clean[0], family, seed, limit)
  const index = new Map(rows.map((r, i) => [r, i]))
  const answers = new Map<Row, Vote>()
  const cache = join(dir, key)
  if (ask)
    mkdirSync(cache, { recursive: true, mode: 0o700 })
  let sent = 0
  for (let i = 0; i < queue.length; i += batchSize) {
    const items = queue.slice(i, i + batchSize)
    const inputs = items.map(item => payload(item, names))
    const batch = inputs.filter(x => x !== null)
    const file = join(cache, `${i}.json`)
    if (!existsSync(file)) {
      if (!ask)
        throw new Error('配置不匹配或批次缺失')
      const votes = batch.length ? ask(batch) : []
      sent += batch.length
      save(file, { votes, check: digest(JSON.stringify([key, i, inputs, votes])) })
    }
    const { votes, check } = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(votes) || votes.length !== batch.length || !votes.every(v => ['A', 'B', 'C', 'D'].includes(v)) || check !== digest(JSON.stringify([key, i, inputs, votes])))
      throw new Error('批次校验失败')
    let j = 0
    items.forEach(({ row }, k) => answers.set(row, inputs[k] ? votes[j++] : 'D'))
  }
  const train = sample(clean[0], family, seed, cap, answers)
  const manifest = {
    config,
    key,
    split: clean.map(p => p.map(r => index.get(r))),
    labels: queue.map(({ row, k }) => {
      const weak = parts[0].votes.get(row)!
      const vote = answers.get(row)!
      return { index: index.get(row), family: family.get(row), stratum: k, weak, vote, blocked: !payload({ row, k, context: [] }, names), y: decide(row, weak, vote) }
    }),
    trained: train.map(({ row, y, weight }) => ({ index: index.get(row), y, weight, source: parts[0].votes.get(row)! < 0 ? model : 'rule' })),
  }
  if (ask)
    save(path, manifest)
  else if (readFileSync(path, 'utf8') !== JSON.stringify(manifest))
    throw new Error('快照不匹配')
  return { parts, train, answers, stats, manifest, sent, hash: digest(JSON.stringify(manifest)) }
}

export function replay(input: string, dir: string, seed: number, cap: number) {
  const { config } = JSON.parse(readFileSync(join(dir, 'snapshot.json'), 'utf8'))
  const result = snapshot(input, dir, seed, cap, config.limit, config.names)
  if (result.parts.slice(1).some(p => Math.min(p.stats.ads, p.stats.normal) < 2) || [0, 1].some(y => result.train.filter(s => s.y === y).length < 8))
    throw new InsufficientData('快照分区样本不足')
  return result
}
