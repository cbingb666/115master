import type { Row } from './pages.ts'
import { writeFileSync } from 'node:fs'
import process from 'node:process'
import { treeFeatures } from '../src/tree.ts'
import { fileType, partition, sample } from './cohort.ts'
import { snapshotFamilies } from './families.ts'
import { label, shuffled, signals, template } from './pages.ts'
import { replay } from './snapshot.ts'

export const seed = 20261222

function folds(rows: Row[], key: (r: Row) => string | number, random: number) {
  const buckets: Row[][] = Array.from({ length: 5 }, () => [])
  const units = new Map<string | number, Row[]>()
  for (const row of rows) {
    const group = units.get(key(row)) ?? []
    group.push(row)
    units.set(key(row), group)
  }
  shuffled([...units.values()], random).forEach((g, i) => buckets[i % 5].push(...g))
  return buckets
}

export function audit(train: Row[], test: Row[]) {
  function overlap(key: (r: Row) => (string | undefined)[]) {
    const seen = new Set(train.flatMap(key).filter(Boolean))
    return new Set(test.flatMap(key).filter(x => seen.has(x))).size
  }
  const checks = {
    content: overlap(r => [r.sha]),
    template: overlap(r => [template(r.name) || undefined]),
    source: overlap(r => [r.source]),
    domain: overlap(r => signals(r).domains),
  }
  if (Object.values(checks).some(Boolean))
    throw new Error('跨区泄漏')
  return { ...checks, directory: overlap(r => [r.dir]) }
}

export function prepare(input: string, dir: string) {
  const frozen = replay(input, dir, 42, 2000)
  const { rows } = snapshotFamilies(input, frozen)
  const { original, clean, family, families } = partition(rows, 42)
  const index = new Map(rows.map((r, i) => [r, i]))
  const id = (r: Row) => index.get(r)!
  const familyId = (r: Row) => family.get(r)!
  const [confirm, ...rest] = folds(clean[0], familyId, seed)
  const dev = rest.flat()
  const answers = new Map(frozen.manifest.labels.map(l => [rows[l.index!], l.vote]))
  const rowsByContent = new Map(rows.filter(r => r.sha).map(r => [r.sha!, id(r)]))
  const records = rows.map((r) => {
    const x = treeFeatures(r, 'joint')
    return {
      x: x.slice(0, 28),
      grams: x.slice(28).flatMap((v, i) => v ? [[i, v]] : []),
      family: familyId(r),
      small: families[familyId(r)].length <= 8,
      type: fileType(r.name),
      address: signals(r).address,
      copy: r.sha ? rowsByContent.get(r.sha) : id(r),
    }
  })
  function xy(group: Row[]) {
    const { votes } = label([group], true)
    return group.map(r => [id(r), votes.get(r)!])
  }
  function plan(train: Row[], test: Row[], valid: Row[] = [], known = false) {
    const excluded = new Set([...test, ...valid, ...(valid.length ? [] : confirm)].map(r => r.dir))
    const allowed = new Map([...answers].filter(([r]) => !excluded.has(r.dir)))
    return {
      audit: known ? null : audit(train, test.concat(valid)),
      train: xy(train),
      test: xy(test),
      valid: xy(valid),
      teachers: train.filter(r => allowed.has(r)).map(id),
      baseline: sample(train, family, 42, 2000, allowed).map(({ row, y, weight }) => [id(row), y, weight]),
    }
  }
  const inner = folds(dev, familyId, seed)
  const history = folds(clean[0], familyId, 42)
  const [seen, ...remaining] = folds(dev, r => r.sha ?? id(r), seed)
  const oldGroups = original[2].map(g => ({ g, n: label([g], true).stats.ads }))
  return {
    records,
    hash: frozen.hash,
    input: frozen.manifest.config.data,
    votes: frozen.manifest.labels.map(l => [l.index, l.vote]),
    inner: inner.map((test, i) => plan(inner.filter((_, k) => k !== i).flat(), test)),
    final: plan(dev, confirm),
    known: plan(remaining.flat(), seen, [], true),
    old: plan(clean[0], clean[2], clean[1]),
    large: oldGroups.sort((a, b) => b.n - a.n)[0].g.map(id),
    history: history.map((test, i) => plan(history.filter((_, k) => k !== i && k !== (i + 1) % 5).flat(), test, history[(i + 1) % 5])),
  }
}

process.umask(0o077)
const [, , input, dir, out] = process.argv
writeFileSync(out, JSON.stringify(prepare(input, dir)))
