import type { FileInput } from '../src/index.ts'
import { normalize } from '../src/index.ts'

export interface Row extends FileInput {
  id: string
  dir?: string
  sha?: string
  source?: string
  seconds?: number
}

function integer(value: unknown) {
  if (typeof value === 'string' && /^\d+$/.test(value))
    value = Number(value)
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function identifier(value: unknown) {
  if (typeof value === 'string')
    return value.trim() || undefined
  return integer(value)?.toString()
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readPages(text: string, jsonl = false) {
  const stats = { pages: 0, badPages: 0, folders: 0, invalid: 0, duplicates: 0, missingSha: 0 }
  const rows = new Map<string, Row>()
  function page(value: unknown) {
    if (!record(value) || !Array.isArray(value.data) || (value.state != null && ![true, 1, '1'].includes(value.state as boolean | number | string))) {
      stats.badPages++
      return
    }
    stats.pages++
    for (const item of value.data) {
      if (!record(item)) {
        stats.invalid++
        continue
      }
      if (integer(item.fc) === 0) {
        stats.folders++
        continue
      }
      const id = identifier(item.fid)
      if (!id || typeof item.n !== 'string' || !normalize(item.n) || (item.fc != null && integer(item.fc) !== 1)) {
        stats.invalid++
        continue
      }
      if (rows.has(id)) {
        stats.duplicates++
        continue
      }
      const sha = typeof item.sha === 'string' && /^[\da-f]{40}$/i.test(item.sha) ? item.sha.toLowerCase() : undefined
      if (!sha)
        stats.missingSha++
      rows.set(id, {
        id,
        name: item.n,
        dir: identifier(item.cid) ?? identifier(item.pid),
        size: integer(item.s),
        seconds: integer(item.play_long),
        sha,
        source: identifier(value.source),
      })
    }
  }
  for (const line of jsonl ? text.split(/\r?\n/) : [text]) {
    if (!line.trim())
      continue
    try {
      const value = JSON.parse(line)
      if (Array.isArray(value))
        value.forEach(page)
      else
        page(value)
    }
    catch {
      stats.badPages++
    }
  }
  return { rows: [...rows.values()], stats }
}

/** 同源、同目录、同模板、同内容可能交叉，用并查集保留传递关系。 */
export function groups(rows: Row[]) {
  const parent = rows.map((_, i) => i)
  function root(i: number) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const seen = new Map<string, number>()
  rows.forEach((row, i) => {
    const template = normalize(row.name).replace(/\p{N}+/gu, '0').replace(/[\p{P}\p{Z}]+/gu, '')
    for (const [key, value] of Object.entries({ sha: row.sha, dir: row.dir, source: row.source, template })) {
      if (!value)
        continue
      const tag = `${key}:${value}`
      const other = seen.get(tag)
      if (other !== undefined)
        parent[root(i)] = root(other)
      else
        seen.set(tag, i)
    }
  })
  const result = new Map<number, Row[]>()
  rows.forEach((row, i) => {
    const key = root(i)
    if (!result.has(key))
      result.set(key, [])
    result.get(key)!.push(row)
  })
  return [...result.values()]
}

function shuffled<T>(items: T[], seed: number) {
  const result = [...items]
  for (let i = items.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const j = Math.floor((seed / 2 ** 32) * (i + 1))
    const temp = result[i]
    result[i] = result[j]
    result[j] = temp
  }
  return result
}

export function split(rows: Row[], seed: number) {
  const units = shuffled(groups(rows), seed)
  const n = Math.round(units.length / 5)
  return [units.slice(n * 2), units.slice(0, n), units.slice(n, n * 2)]
}

export interface Sample {
  file: FileInput
  y: number
}

const video = /\.(?:mp4|mkv|avi|mov)$/
const sidecar = /(?:\.(?:zh|chs|cht|en))?\.(?:srt|ass|vtt|nfo|jpg|png)$/

export function label(units: Row[][]) {
  const rows = units.flat()
  const media = new Set<string>()
  const contents = new Map<string, Row[]>()
  for (const row of rows) {
    const name = normalize(row.name)
    if (row.dir && video.test(name))
      media.add(JSON.stringify([row.dir, name.replace(video, '')]))
    const key = row.sha ? `sha:${row.sha}` : `id:${row.id}`
    if (!contents.has(key))
      contents.set(key, [])
    contents.get(key)!.push(row)
  }

  const samples: Sample[] = []
  let conflicts = 0
  let copies = 0
  let aliases = 0
  let cues = 0
  let supported = 0
  for (const items of contents.values()) {
    const repeated = new Set(items.map(r => r.dir).filter(Boolean)).size >= 2
    copies += Number(repeated)
    aliases += new Set(items.map(r => r.name)).size - 1
    let positive = false
    let negative = false
    for (const row of items) {
      const name = normalize(row.name)
      const compact = name.replace(/[\s_-]/g, '')
      const cue = /加群|扫码|领福利|免费领取|限时推广|点击下载|关注公众号/.test(compact)
      const contact = /https?[:：]|www\.|\d{5,}|微信|qq|二维码|\.url$/.test(compact)
      cues += Number(cue)
      supported += Number(cue && (contact || repeated))
      positive ||= cue && (contact || repeated)
      negative ||= (video.test(name) && (row.seconds ?? 0) >= 600 && (row.size ?? 0) >= 64 * 1024 ** 2)
        || (!!row.dir && sidecar.test(name) && media.has(JSON.stringify([row.dir, name.replace(sidecar, '')])))
    }
    if (positive && negative)
      conflicts += items.length
    if (positive === negative)
      continue
    for (const { name, size } of items)
      samples.push({ file: { name, size }, y: Number(positive) })
  }
  const ads = samples.filter(s => s.y).length
  return {
    samples,
    stats: {
      groups: units.length,
      rows: rows.length,
      contents: contents.size,
      copies,
      aliases,
      cues,
      supported,
      ads,
      normal: samples.length - ads,
      conflicts,
      abstained: rows.length - samples.length,
      abstention: rows.length ? 1 - samples.length / rows.length : null,
    },
  }
}

export class InsufficientData extends Error {}

export function dataset(rows: Row[], seed: number, cap: number) {
  const parts = split(rows, seed).map(label)
  if (parts.some(({ stats }, i) => stats.groups < 2 || Math.min(stats.ads, stats.normal) < (i ? 2 : 8)))
    throw new InsufficientData(`分区样本不足或缺类。${JSON.stringify(parts.map(p => p.stats))}`)
  const train = parts[0].samples
  const sampled = [0, 1].flatMap(y => shuffled(train.filter(s => s.y === y), seed + y).slice(0, cap))
  return { parts, train: shuffled(sampled, seed) }
}
