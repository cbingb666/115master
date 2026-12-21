import type { Row } from './pages.ts'
import { groups, label, shuffled, signals, split } from './pages.ts'

export function partition(rows: Row[], seed: number) {
  const original = split(rows, seed)
  const units = original.flat().sort((a, b) => b.length - a.length)
  if (units[0]?.length > rows.length / 2) {
    const gap = [0.6, 0.2, 0.2].map(x => rows.length * x)
    original.forEach(p => p.splice(0))
    for (const group of units) {
      const i = gap.indexOf(Math.max(...gap))
      original[i].push(group)
      gap[i] -= group.length
    }
  }
  const families = groups(rows, true)
  const family = new Map<Row, number>()
  families.forEach((f, i) => f.forEach(r => family.set(r, i)))
  const part = original.map(p => p.flat())
  const owner = new Map<number, number>()
  part.forEach((p, i) => p.forEach(r => owner.set(family.get(r)!, i)))
  const clean = part.map((p, i) => p.filter(r => owner.get(family.get(r)!) === i))
  return { original, families, family, clean }
}

export function fileType(name: string) {
  if (/\.(?:mp4|avi|mov|mkv|wmv|flv|ts|rmvb|webm|m4v)$/i.test(name))
    return '视频'
  if (/\.(?:srt|ass|ssa|vtt|nfo|sub)$/i.test(name))
    return '字幕信息'
  if (/\.(?:jpg|jpeg|webp|png|gif|bmp)$/i.test(name))
    return '图片'
  if (/\.(?:txt|html?|md)$/i.test(name))
    return '文本'
  return /\.(?:url|webloc|website)$/i.test(name) ? '快捷方式' : '其他'
}

export function candidates(rows: Row[], family: Map<Row, number>, seed: number, limit: number) {
  const { votes } = label([rows], true)
  const bins: Row[][] = [[], [], [], [], []]
  const dirs = new Map<string, Map<string, number>>()
  for (const r of shuffled(rows, seed)) {
    const y = votes.get(r)!
    const { address, link, bait, cue } = signals(r)
    const k = y === -2 ? 0 : y === 1 ? 2 : y === 0 ? 4 : address || link || bait || cue ? 1 : 3
    bins[k].push(r)
    if (r.dir) {
      const counts = dirs.get(r.dir) ?? new Map<string, number>()
      const type = fileType(r.name)
      counts.set(type, (counts.get(type) ?? 0) + 1)
      dirs.set(r.dir, counts)
    }
  }
  const used = new Set<number>()
  const queue = []
  const cursor = bins.map(() => 0)
  while (queue.length < limit) {
    const before = queue.length
    for (const [k, bin] of bins.entries()) {
      while (cursor[k] < bin.length && queue.length < limit) {
        const row = bin[cursor[k]++]
        const id = family.get(row)!
        if (used.has(id))
          continue
        used.add(id)
        const context = [...(dirs.get(row.dir ?? '') ?? [])].filter(([t, n]) => n > Number(t === fileType(row.name))).map(([t]) => t).sort()
        queue.push({ row, k, context })
        break
      }
    }
    if (queue.length === before)
      break
  }
  return queue
}

export type Item = ReturnType<typeof candidates>[number]
export type Vote = 'A' | 'B' | 'C' | 'D'
export function decide(row: Row, weak: number, answer?: Vote) {
  if (answer === undefined)
    return weak
  const type = fileType(row.name)
  const accept = (answer === 'A' && signals(row).small)
    || (answer === 'B' && type === '视频')
    || (answer === 'C' && (type === '字幕信息' || type === '图片'))
  const target = Number(answer === 'A')
  return !accept || weak === -2 || (weak >= 0 && weak !== target) ? -1 : target
}

export function sample(rows: Row[], family: Map<Row, number>, seed: number, cap: number, answers: Map<Row, Vote>) {
  const { votes } = label([rows], true)
  const train = [0, 1].flatMap((y) => {
    const seen = new Set<string>()
    const counts = new Map<number, number>()
    const pool = []
    for (const row of shuffled(rows, seed + y)) {
      const weak = votes.get(row)!
      if (decide(row, weak, answers.get(row)) !== y)
        continue
      const f = family.get(row)!
      const n = counts.get(f) ?? 0
      if (n >= 8 || (row.sha && seen.has(row.sha)))
        continue
      if (row.sha)
        seen.add(row.sha)
      counts.set(f, n + 1)
      pool.push({ row, file: { name: row.name, size: row.size }, y, weight: weak < 0 ? 0.5 : 1 })
    }
    return pool.sort((a, b) => a.weight - b.weight).slice(0, cap)
  })
  return shuffled(train, seed)
}
