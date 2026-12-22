import type { Vote } from './cohort.ts'
import type { Row } from './pages.ts'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalize } from '../src/index.ts'
import { createTree, treeFeatures } from '../src/tree.ts'
import { fileType } from './cohort.ts'
import { directory } from './context.ts'
import { args, batchSize, model, payload, prompt, request } from './luna.ts'
import { groups, label, readPages, shuffled, signals } from './pages.ts'

interface Listing {
  name: string
  src: string
  folder: string
  scope: string
  lo: number
  hi: number
  blob?: string
}

export function weak(row: Row, prior: number, scope?: string) {
  if (scope === '开源')
    return 0
  const name = normalize(row.name)
  const { link, address, bait } = signals(row)
  const promotional = /加群|关注.{0,6}公[众眾]号|入群|资源群|领取福利|免费领取|更多资源|扫码.{0,8}领|点击.{0,12}免费|推广链接|防失联/.test(name)
  const main = fileType(name) === '视频' && (row.size ?? 0) > 64 * 1024 ** 2
  const regular = /教程|课程|教学|练习|制作|课件|素材|讲义|教材|字幕|封面|海报|剧照|说明|文档|手册|示例|官网文档/.test(name)
  if (prior === -2 || (promotional && (regular || main)))
    return -2
  if (promotional || (prior === 1 && !main && !regular && (bait || address || link)))
    return 1
  if (prior === 0 || regular || (scope && !link && !address && !bait && /\.(?:pdf|docx?|xlsx?|pptx?|mp4|mp3|mkv|flac|srt|ass|png|jpg|jpeg|webp|gif|psd|txt|zip|rar)$/i.test(name)))
    return 0
  return -1
}

export function review(y: number, vote?: Vote) {
  if (!vote || vote === 'D' || y === -2)
    return y
  const value = Number(vote === 'A')
  return y === -1 || y === value ? value : -2
}

export function folds(rows: Row[], labels: number[]) {
  const copies = rows.map((r, i) => ({ ...r, id: String(i), source: r.source ?? r.dir }))
  const units = shuffled(groups(copies, true), 20261222)
  const counts = Array.from({ length: 5 }, () => [0, 0, 0])
  const ids: number[] = []
  for (const unit of units.sort((a, b) => b.length - a.length)) {
    const positive = unit.filter(r => labels[Number(r.id)] === 1).length
    const stratum = positive ? 0 : unit[0].source?.startsWith('public:') ? 1 : 2
    const load = counts.map(c => c[stratum])
    const fold = load.indexOf(Math.min(...load))
    counts[fold][stratum] += positive || unit.length
    unit.forEach(r => ids[Number(r.id)] = fold)
  }
  return ids
}

export function prepareDevelopment(input: string, listing: string, baseline: string) {
  const old = readPages(readFileSync(input, 'utf8'), true).rows
  const items: Listing[] = JSON.parse(readFileSync(listing, 'utf8'))
  const rows: Row[] = [...old, ...items.map(({ name, src, folder, lo, hi, blob }, i) => {
    if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi) || lo < 0 || hi < lo)
      throw new Error('缺少有效大小区间')
    return { id: String(i), name, size: lo, sha: blob || undefined, dir: `public:${src}/${folder}`, source: `public:${src}` }
  })]
  const { votes } = label([old], true)
  const y = rows.map((row, i) => weak(row, votes.get(row) ?? -1, items[i - old.length]?.scope))
  const fold = folds(rows, y)
  const byDir = new Map<string, string[]>()
  for (const r of old) {
    if (!r.dir)
      continue
    if (!byDir.has(r.dir))
      byDir.set(r.dir, [])
    byDir.get(r.dir)!.push(r.name)
  }
  const context = new Map([...byDir].map(([dir, names]) => [dir, directory(names, true)]))
  const family: number[] = []
  groups(rows.map((r, i) => ({ ...r, source: undefined, id: String(i) })), true)
    .forEach((g, j) => g.forEach(r => family[Number(r.id)] = j))
  const classify = createTree(JSON.parse(readFileSync(baseline, 'utf8')))
  const records = rows.map((r, i) => ({
    x: treeFeatures(r, 'intent').concat(context.get(r.dir ?? '')?.(r.name) ?? [0, 0, 0, 0, 0]),
    y: y[i],
    fold: fold[i],
    family: family[i],
    base: classify(r).candidate,
    scope: items[i - old.length]?.scope ?? '旧盘',
    type: fileType(r.name),
  }))
  return { rows, records }
}

export function supplement(rows: Row[], queue: number[], dir: string, generate: boolean) {
  if (queue.length > 5 * batchSize || new Set(queue).size !== queue.length || queue.some(i => !Number.isInteger(i) || !rows[i]))
    throw new Error('开发补标队列错误')
  const answers: [number, Vote][] = []
  for (let start = 0; start < queue.length; start += batchSize) {
    const ids = queue.slice(start, start + batchSize)
    const inputs = ids.map(i => payload({ k: 0, row: rows[i], context: [] }, true))
    const batch = inputs.filter(v => v !== null)
    const digest = (votes: Vote[]) => createHash('sha256').update(JSON.stringify([model, args, prompt, ids, inputs, votes])).digest('hex')
    const path = join(dir, `batch-${start}.json`)
    if (generate && !existsSync(path)) {
      const votes = batch.length ? request(batch) : []
      writeFileSync(path, JSON.stringify({ votes, check: digest(votes) }), { flag: 'wx', mode: 0o600 })
    }
    const { votes, check } = JSON.parse(readFileSync(path, 'utf8'))
    if (!Array.isArray(votes) || votes.length !== batch.length || votes.some(x => !['A', 'B', 'C', 'D'].includes(x)) || check !== digest(votes))
      throw new Error('开发补标快照不匹配')
    let k = 0
    ids.forEach((i, j) => answers.push([i, inputs[j] ? votes[k++] : 'D']))
  }
  return answers
}
