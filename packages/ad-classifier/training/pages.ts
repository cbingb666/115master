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
export function template(name: string) {
  return normalize(name).replace(/\p{N}+/gu, '0').replace(/[\p{P}\p{Z}]+/gu, '')
}

export function groups(rows: Row[], familyOnly = false) {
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
    const keys = { sha: row.sha, dir: familyOnly ? undefined : row.dir, source: row.source, template: template(row.name) }
    const domains = familyOnly ? signals(row).domains : []
    for (const [key, value] of [...Object.entries(keys), ...domains.map(host => ['domain', host])]) {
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

export function shuffled<T>(items: T[], seed: number) {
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

export function signals(row: Row) {
  const name = normalize(row.name)
  const compact = name.replace(/[\s_-]/g, '')
  const cue = /加群|扫码|领福利|免费领取|限时推广|点击下载|关注公众号/.test(compact)
  const contact = /https?[:：]|www\.|\d{5,}|微信|qq|二维码|\.url$/.test(compact)

  const bait = /福利|推广|加群|扫码|掃碼|关注|關注|公眾號|公众号|限时|免費|免费|領取|领取|下載|下载|点击|點擊|入群|進群|进群|交流群|分享群|资源群|官方群|會員|会员|邀请码|邀请链接|更多资源|最新地址|永久地址|网址|发布页|发布地址|导航|网站|網址|官網|官网|推荐|请访问|防失联|防走失|看更多|成人交友|同城约|在线看片|看片神器|二维码|微信|加我|联系|赚钱|返利|充值|红包|注册|優惠|优惠|折扣|特价|代购|广告|廣告|备用网址|备用地址|破解|磁力群|電報群|电报群|qq群|tg群|telegram群|vip群/.test(compact)
  const domains = compact.match(/[a-z0-9]{2,}\.(?:com|cn|net|org|cc|top|vip|xyz|club|app|me|tv|live|site|info|shop|pro|fun|co|io|biz|online|link|icu|ink|win|us|pw|hk|tw|world|cloud|city|one|video|mobi|store|ws|lol|bet|porn|xxx|gg|ai|dev|im|la|asia|cam|pics|work|bar|wang)(?![a-z])/g) ?? []
  const address = /https?[:：]|www\./.test(compact) || domains.length > 0
  const link = /\.(?:url|webloc|website)$|(?:t\.me|telegram\.me|discord\.gg|chat\.whatsapp\.com)[/／\\]/.test(compact)
  const small = (row.size ?? Infinity) < 16 * 1024 ** 2 && !/\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|rmvb|srt|ass|vtt|nfo|ssa|sub)$/.test(name)
  return { cue, contact, bait, domains, address, link, small }
}

export function label(units: Row[][], expanded = false) {
  const votes = new Map<Row, number>()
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
      const { cue, contact, bait, address, link, small } = signals(row)
      const yes = (cue && (contact || repeated)) || (expanded && ((bait && (contact || address || repeated)) || link || (address && small && repeated)))
      cues += Number(cue || (expanded && (bait || address || link)))
      supported += Number(yes)
      positive ||= yes
      negative ||= (video.test(name) && (row.seconds ?? 0) >= 600 && (row.size ?? 0) >= 64 * 1024 ** 2)
        || (!!row.dir && sidecar.test(name) && media.has(JSON.stringify([row.dir, name.replace(sidecar, '')])))
    }
    if (positive && negative)
      conflicts += items.length
    for (const row of items)
      votes.set(row, positive === negative ? (positive ? -2 : -1) : Number(positive))
    if (positive === negative)
      continue
    for (const { name, size } of items)
      samples.push({ file: { name, size }, y: Number(positive) })
  }
  const ads = samples.filter(s => s.y).length
  return {
    samples,
    votes,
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
  const parts = split(rows, seed).map(part => label(part))
  if (parts.some(({ stats }, i) => stats.groups < 2 || Math.min(stats.ads, stats.normal) < (i ? 2 : 8)))
    throw new InsufficientData(`分区样本不足或缺类。${JSON.stringify(parts.map(p => p.stats))}`)
  const train = parts[0].samples
  const sampled = [0, 1].flatMap(y => shuffled(train.filter(s => s.y === y), seed + y).slice(0, cap))
  return { parts, train: shuffled(sampled, seed) }
}
