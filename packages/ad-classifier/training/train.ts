import type { Kind, LinearModel } from '../src/index.ts'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { createClassifier, features, version } from '../src/index.ts'
import { embeddings } from './encoder.ts'
import { snapshotFamilies } from './families.ts'
import { fixture } from './fixture.ts'
import { chooseThreshold, metrics } from './metrics.ts'
import { dataset, InsufficientData, readPages } from './pages.ts'
import { replay } from './snapshot.ts'

interface Fit {
  mean: number[]
  scale: number[]
  models: Record<string, { params: object, scores: number[] }>
}

async function run() {
  process.umask(0o077)
  const { values } = parseArgs({ options: {
    snapshot: { type: 'string' },
    input: { type: 'string' },
    seed: { type: 'string', default: '42' },
    cap: { type: 'string', default: '2000' },
    baseline: { type: 'boolean' },
  } })
  const seed = Number(values.seed)
  const cap = Number(values.cap)
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32 || !Number.isSafeInteger(cap) || cap < 8)
    throw new Error('参数无效')
  if (values.snapshot !== undefined && !values.input)
    throw new Error('快照需要原始输入')
  const frozen = values.snapshot === undefined ? undefined : replay(values.input!, values.snapshot, seed, cap)
  const { parts, train, stats } = frozen ?? (() => {
    const { rows, stats } = values.input === undefined
      ? readPages(JSON.stringify(fixture()))
      : readPages(readFileSync(values.input, 'utf8'), values.input.endsWith('.jsonl'))
    return { ...dataset(rows, seed, cap), stats }
  })()
  console.log({ synthetic: values.input === undefined, seed, cap, ...stats })
  const validation = parts[1].samples
  const test = parts[2].samples
  const evaluation = validation.concat(test)
  const samples = train.concat(evaluation)
  const splits = frozen ? snapshotFamilies(values.input!, frozen).splits : parts.map(p => p.stats)
  if (splits.some(s => s.groups < 2))
    throw new InsufficientData('分区家族数不足')
  console.table(splits)
  const { vectors, misses } = values.baseline
    ? { vectors: new Map<string, number[]>(), misses: 0 }
    : await embeddings(samples.map(s => s.file.name))
  mkdirSync('.local', { recursive: true })
  const output = mkdtempSync('.local/run-')
  const results = []
  const stages: Record<string, ReturnType<typeof metrics>> = {}
  let candidates: boolean[] = []
  const kinds: Kind[] = values.baseline ? ['grams'] : ['grams', 'structure', 'embedding', 'combined']
  for (const kind of kinds) {
    const input = JSON.stringify({
      seed,
      compare: kind === 'combined',
      tree: !!frozen && kind === 'structure',
      weights: frozen?.train.map(s => s.weight),
      labels: train.map(s => s.y),
      matrix: samples.map(({ file }) => features(kind, file, vectors.get(file.name))),
    })
    const fit = spawnSync('.venv/bin/python', ['-I', 'training/fit.py'], {
      input,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 ** 2,
      env: { ...process.env, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
    })
    if (fit.status !== 0)
      throw new Error('训练失败')
    const { models, mean, scale }: Fit = JSON.parse(fit.stdout)
    for (const [head, { params, scores }] of Object.entries(models)) {
      if (scores.length !== evaluation.length || !scores.every(s => Number.isFinite(s) && s >= 0 && s <= 1))
        throw new Error('分数无效')
      let threshold = chooseThreshold(validation.map(s => s.y), scores.slice(0, validation.length))
      const id = `${kind}-${head}`
      const path = `${output}/${id}.json`
      const serialize = () => JSON.stringify({ version, kind, head, threshold, mean, scale, ...params })
      writeFileSync(path, serialize())
      let maxError = null
      if (head === 'linear') {
        const model: LinearModel = JSON.parse(readFileSync(path, 'utf8'))
        const predict = createClassifier(model, names => names.map(n => vectors.get(n)!))
        const actual = predict(evaluation.map(s => s.file))
        maxError = actual.reduce((max, r, i) => Math.max(max, Math.abs(r.score - scores[i])), 0)
        // 验证边界可能因浮点求和顺序而翻转，仅用验证区校准。
        if (frozen) {
          const chosen = threshold
          actual.slice(0, validation.length).forEach(({ score }, i) => {
            if (scores[i] >= chosen)
              threshold = Math.min(threshold, score)
          })
          if (actual.some(({ score }, i) => (score >= threshold) !== (scores[i] >= chosen) || (scores[i] >= threshold) !== (scores[i] >= chosen)))
            throw new Error('导出决策不一致')
          writeFileSync(path, serialize())
        }
        if (!(maxError < 1e-8))
          throw new Error('导出不一致')
      }
      const report = metrics(test.map(s => s.y), scores.slice(validation.length), threshold)
      if (head === 'linear' && (kind === 'grams' || kind === 'combined')) {
        const decisions = scores.slice(validation.length).map((s, i) => s >= threshold && (kind === 'grams' || candidates[i]))
        candidates = decisions
        stages[kind] = metrics(test.map(s => s.y), decisions.map(Number), 1)
      }
      results.push({ id, threshold, bytes: Buffer.byteLength(serialize()), maxError, ...report })
    }
  }
  const report = {
    version,
    snapshot: frozen?.hash,
    seed,
    cap,
    synthetic: values.input === undefined,
    stats,
    splits,
    trained: train.length,
    vectors: vectors.size,
    misses,
    stages,
    results,
  }
  writeFileSync(`${output}/report.json`, JSON.stringify(report, null, 2))
  console.table(results)
  console.table(stages)
  if (report.synthetic && !values.baseline)
    writeFileSync('.local/synthetic', output)
  console.log({ output, vectors: vectors.size, misses, trained: train.length })
}

run().catch((error) => {
  // 文件系统和解析器的异常可能包含私有路径或原始记录。
  console.error(error instanceof InsufficientData ? error.message : '训练中止。检查快照与输入版本。检查参数、分页格式、分区组数及类别数量、Python 依赖和权重缓存。')
  process.exitCode = 1
})
