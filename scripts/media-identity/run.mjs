import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [split, method] = process.argv.slice(2)
if (!['development', 'holdout'].includes(split) || !['current', 'compare'].includes(method))
  throw new Error('Usage: node scripts/media-identity/run.mjs development|holdout current|compare')

const baselineSha = 'c253d52f'
const cases = (await import(`./${split}.mjs`)).default
const modulePath = 'packages/movie-code/src/identify/index.ts'
const { identifyMedia } = await import('../../packages/movie-code/src/identify/index.ts')
const fields = ['title', 'year', 'releaseDate']

function ratio(numerator, denominator) {
  return { numerator, denominator, percent: denominator ? Number((100 * numerator / denominator).toFixed(2)) : null }
}

function measure(identify, mode) {
  const rows = cases.map(([id, , input, expected]) => {
    const { code, parsed } = identify(input, { mode })
    return { id, expected, actual: { code, title: parsed.title, year: parsed.year, releaseDate: parsed.releaseDate } }
  })
  const count = predicate => rows.filter(predicate).length
  const positive = count(r => r.expected.code)
  const negative = rows.length - positive
  const tp = count(r => r.actual.code && r.actual.code === r.expected.code)
  const fp = count(r => r.actual.code && r.actual.code !== r.expected.code)
  const fn = positive - tp
  return {
    rows,
    metrics: {
      processed: rows.length,
      positives: positive,
      negatives: negative,
      tp,
      fp,
      fn,
      precision: ratio(tp, tp + fp),
      recall: ratio(tp, positive),
      falsePositiveRate: ratio(count(r => !r.expected.code && r.actual.code), negative),
      fields: Object.fromEntries(fields.map(field => [
        field,
        {
          accuracy: ratio(count(r => r.actual[field] === r.expected[field]), rows.length),
          presentAccuracy: ratio(count(r => r.expected[field] !== undefined && r.actual[field] === r.expected[field]), count(r => r.expected[field] !== undefined)),
          missing: count(r => r.expected[field] !== undefined && r.actual[field] === undefined),
          spurious: count(r => r.expected[field] === undefined && r.actual[field] !== undefined),
          wrong: count(r => r.expected[field] !== undefined && r.actual[field] !== undefined && r.actual[field] !== r.expected[field]),
        },
      ])),
    },
  }
}

let baseline
if (method === 'compare') {
  const directory = mkdtempSync(join(tmpdir(), 'media-identity-baseline-'))
  try {
    const archive = execFileSync('git', ['archive', baselineSha, 'packages/movie-code/src'], { cwd: fileURLToPath(new URL('../../', import.meta.url)) })
    execFileSync('tar', ['-xf', '-', '-C', directory], { input: archive })
    // eslint-disable-next-line no-restricted-syntax -- 载入从 Git 取出的本地基线快照。
    const old = await import(pathToFileURL(join(directory, modulePath)))
    baseline = Object.fromEntries(['lenient', 'strict'].map(mode => [mode, measure(old.identifyMedia, mode)]))
  }
  finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

const results = Object.fromEntries(['lenient', 'strict'].map((mode) => {
  const { rows, metrics } = measure(identifyMedia, mode)
  const previous = baseline?.[mode]
  const allFields = ['code', ...fields]
  const errors = rows.flatMap(({ id, expected, actual }) => {
    const wrong = allFields.filter(field => actual[field] !== expected[field])
    return wrong.length ? [{ id, fields: wrong }] : []
  })
  const regressions = previous?.rows.flatMap(({ id, expected, actual }, index) => {
    const wrong = allFields.filter(field => actual[field] === expected[field] && rows[index].actual[field] !== expected[field])
    return wrong.length ? [{ id, fields: wrong }] : []
  })
  return [mode, { baseline: previous?.metrics, current: metrics, errors, regressions }]
}))
const sources = Object.fromEntries([...new Set(cases.map(([, source]) => source))].map(source => [source, cases.filter(row => row[1] === source).length]))
console.log(JSON.stringify({ split, baselineSha, sources, results }, null, 2))
