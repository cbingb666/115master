import type { Vote } from './cohort.ts'
import type { Example } from './review.ts'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { features, version } from '../src/index.ts'
import { encoder } from './encoder.ts'
import { snapshotFamilies } from './families.ts'
import { metrics } from './metrics.ts'
import { groups } from './pages.ts'
import { render, savePrivate } from './review.ts'
import { replay } from './snapshot.ts'

function probability(x: number) {
  return Number.isFinite(x) && x >= 0 && x <= 1
}

async function run() {
  process.umask(0o077)
  const { values: v } = parseArgs({ options: {
    input: { type: 'string' },
    snapshot: { type: 'string' },
    run: { type: 'string' },
    comparison: { type: 'string' },
    private: { type: 'boolean' },
  } })
  if (!v.private || !v.input || !v.snapshot || !v.run)
    throw new Error('需要显式开启私有报告')
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const report = read(join(v.run, 'report.json'))
  const frozen = replay(v.input, v.snapshot, report.seed, report.cap)
  if (report.snapshot !== frozen.hash || report.version !== version)
    throw new Error('运行记录与快照不匹配')
  const { labels, trained, split } = frozen.manifest
  let comparison: Vote[] = []
  if (v.comparison) {
    const { snapshot, votes } = read(v.comparison)
    if (snapshot !== frozen.hash || !Array.isArray(votes) || votes.length !== labels.length
      || !votes.every(vote => ['A', 'B', 'C', 'D'].includes(vote))) {
      throw new Error('对照票不匹配')
    }
    comparison = votes
  }
  const { rows, families, ids } = snapshotFamilies(v.input, frozen)
  const test = split[2].map(i => rows[i!])
  const weak = new Map([...frozen.parts[2].votes].map(([row, y]) => [row.id, y]))
  const positives = (group: typeof test) => group.filter(row => weak.get(row.id) === 1).length
  const largest = new Set(groups(test).map(group => ({ group, n: positives(group) })).sort((a, b) => b.n - a.n)[0].group)
  const indices = [...split[2], ...labels.map(l => l.index)].map(i => i!)
  const selected = indices.map(i => rows[i])
  const model = await encoder()
  const matrix: number[][] = []
  try {
    for (let i = 0; i < selected.length; i += 256) {
      const batch = selected.slice(i, i + 256)
      const vectors = model.embed(batch.map(r => r.name))
      batch.forEach((r, j) => matrix.push(features('combined', r, vectors[j])))
    }
  }
  finally {
    model.dispose()
  }
  function tree(kind: string) {
    const id = `${kind}-tree`
    const model = read(join(v.run!, `${id}.json`))
    const result = report.results.find((r: { id: string }) => r.id === id)
    if (model.head !== 'tree' || model.kind !== kind || model.version !== version
      || !probability(model.threshold) || model.threshold !== result.threshold) {
      throw new Error('树模型不匹配')
    }
    return { model, result }
  }
  const combined = tree('combined')
  const structure = tree('structure')
  const fit = spawnSync('.venv/bin/python', ['-I', 'training/score.py'], {
    input: JSON.stringify({ matrix, combined: combined.model, structure: structure.model }),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 ** 2,
  })
  if (fit.status !== 0)
    throw new Error('评分失败')
  const scores: Record<string, number[]> = JSON.parse(fit.stdout)
  const labeled = test.flatMap((row, i) => weak.get(row.id)! >= 0 ? [i] : [])
  for (const { model, result } of [combined, structure]) {
    const values = scores[model.kind]
    if (values.length !== selected.length || !values.every(probability))
      throw new Error('分数无效')
    const actual = metrics(labeled.map(i => weak.get(test[i].id)!), labeled.map(i => values[i]), model.threshold)
    if (actual.tp !== result.tp || actual.fp !== result.fp || actual.tn !== result.tn || actual.fn !== result.fn)
      throw new Error('复算结果不匹配')
  }
  const fitRows = new Set(trained.map(r => r.index))
  const examples = selected.map((row, j): Example => {
    const i = indices[j]
    const label = labels[j - test.length]
    return {
      row,
      family: ids[i],
      size: families[ids[i]].length,
      weak: label?.weak ?? weak.get(row.id)!,
      combined: scores.combined[j],
      structure: scores.structure[j],
      largest: largest.has(row),
      teacher: label && { vote: label.vote, other: comparison[j - test.length], trained: fitRows.has(i), y: label.y },
    }
  })
  savePrivate(render(examples, combined.model.threshold, structure.model.threshold, report.seed))
  console.log('私有样本报告已生成。')
}

run().catch(() => {
  console.error('私有报告中止。检查 --private、分页、快照、完整训练输出、模型依赖和忽略目录权限。')
  process.exitCode = 1
})
