import type { replay } from './snapshot.ts'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { groups, readPages } from './pages.ts'

/** 快照源码参与摘要。按相同输入和去重顺序恢复删重前的全量家族，保留跨区连边。 */
export function snapshotFamilies(input: string, frozen: ReturnType<typeof replay>) {
  const { config, split } = frozen.manifest
  const text = readFileSync(input, 'utf8')
  if (createHash('sha256').update(text).digest('hex') !== config.data)
    throw new Error('输入已改变')
  const { rows } = readPages(text, config.jsonl)
  const families = groups(rows, true)
  const family = new Map(families.flatMap((items, i) => items.map(row => [row, i] as const)))
  const ids = rows.map(row => family.get(row)!)
  const splits = frozen.parts.map(({ stats, votes }, i) => ({
    ...stats,
    groups: new Set(split[i].map(index => ids[index!])).size,
    localGroups: groups([...votes.keys()], true).length,
  }))
  return { rows, families, ids, splits }
}
