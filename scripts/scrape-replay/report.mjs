import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'

const arms = ['baseline', 'A', 'B', 'C', 'AB', 'AC', 'BC', 'ABC']
const [directory] = process.argv.slice(2)
assert(directory, 'Usage: node scripts/scrape-replay/report.mjs OUT')
const read = async file => JSON.parse(await readFile(join(directory, file), 'utf8'))
const rounds = await Promise.all(Array.from({ length: 6 }, (_, i) =>
  Promise.all(arms.map(async arm => [arm, await read(`${i + 1}-${arm}.json`)]))
    .then(entries => Object.fromEntries(entries))))

function percentile(values, fraction) {
  return values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1] : null
}

function percentage(part, total) {
  return total ? (100 * part / total).toFixed(1) : '—'
}

function groupBy(rows) {
  const groups = new Map()
  for (const row of rows) {
    const group = groups.get(row.group) ?? []
    group.push(row)
    groups.set(row.group, group)
  }
  return [...groups.values()]
}

function measure(rows, baselineRows) {
  assert.deepEqual(rows.map(row => row.id), baselineRows.map(row => row.id))
  const known = rows.filter(row => row.expected !== 'unknown')
  const correct = row => row.expected !== null && row.expected !== 'unknown' && row.bound === row.expected
  const groups = groupBy(known)
  const wrong = row => row.bound !== null && row.bound !== row.expected
  const missed = row => row.expected !== null && row.bound !== row.expected
  const settled = rows.filter(row => row.status !== 'cancelled' && row.elapsedMs !== null)
  const common = rows.filter((row, i) => correct(row) && correct(baselineRows[i]))
  const loses = row => baselineRows.some(base => base.id === row.id && correct(base)) && !correct(row)
  const regressions = known.filter(loses)
  return {
    files: rows.length,
    groups: groupBy(rows).length,
    unknown: rows.length - known.length,
    correct: known.filter(correct).length,
    correctRejections: known.filter(row => row.expected === null && row.status === 'unmatched').length,
    wrong: known.filter(wrong).length,
    missed: known.filter(missed).length,
    accuracy: percentage(known.filter(correct).length, known.filter(row => row.bound !== null).length),
    recall: percentage(known.filter(correct).length, known.filter(row => row.expected !== null).length),
    groupWrong: groups.filter(group => group.some(wrong)).length,
    groupMissed: groups.filter(group => group.some(missed)).length,
    groupCorrect: groups.filter(group => group.some(correct) && !group.some(row => wrong(row) || missed(row))).length,
    groupBound: groups.filter(group => group.some(row => row.bound !== null)).length,
    groupTargets: groups.filter(group => group.some(row => row.expected !== null)).length,
    correctToWrong: regressions.filter(wrong).length,
    correctToUnbound: regressions.filter(row => row.bound === null).length,
    groupCorrectToWrong: groupBy(regressions.filter(wrong)).length,
    groupCorrectToUnbound: groupBy(regressions.filter(row => row.bound === null)).length,
    timeouts: rows.filter(row => row.status === 'queue_timeout' || row.status === 'timeout').length,
    queueTimeouts: rows.filter(row => row.status === 'queue_timeout').length,
    notStarted: rows.filter(row => row.status === 'not_started').length,
    noResponse: rows.filter(row => row.status === 'no_response').length,
    pending: rows.filter(row => row.status === 'pending').length,
    cancelled: rows.filter(row => row.status === 'cancelled').length,
    correct5s: rows.filter(row => correct(row) && row.elapsedMs <= 5000).length,
    correct20s: rows.filter(row => correct(row) && row.elapsedMs <= 20000).length,
    p95: percentile(settled.map(row => row.elapsedMs), 0.95),
    commonP95: percentile(common.map(row => row.elapsedMs), 0.95),
    foregroundP95: percentile(rows.filter(row => row.foreground && row.elapsedMs !== null).map(row => row.elapsedMs), 0.95),
    requests: rows.reduce((total, row) => total + row.requests, 0),
  }
}

function forScope(run, scope) {
  return (scope === 'labels' ? run.labels : run.queues.flatMap(queue => queue.rows))
    .filter(row => row.fold === 'holdout')
}

function spread(values) {
  if (values.every(value => value === null))
    return '—'
  assert(values.every(Number.isFinite))
  const sorted = [...values].sort((a, b) => a - b)
  const median = (sorted[2] + sorted[3]) / 2
  return `${median} [${sorted[0]}, ${sorted.at(-1)}]`
}

function table(columns, data) {
  const line = row => `| ${row.join(' | ')} |`
  return [line(columns), line(columns.map(() => '---')), ...data.map(line)].join('\n')
}

function displayArm(arm) {
  return arm === 'baseline' ? '基线' : arm
}

function summarizes(scope) {
  return Object.fromEntries(arms.map(arm => [
    arm,
    rounds.map(round => measure(forScope(round[arm], scope), forScope(round.baseline, scope))),
  ]))
}
const labels = summarizes('labels')
const queues = summarizes('queue')
const first = Object.fromEntries(arms.map(arm => [arm, { labels: labels[arm][0], queue: queues[arm][0] }]))
for (const arm of arms) {
  const actual = first[arm]
  assert.equal(actual.labels.correctToWrong + actual.labels.correctToUnbound, 0, arm)
  assert.equal(actual.queue.correctToWrong + actual.queue.correctToUnbound, 0, arm)
  assert.equal(actual.queue.cancelled, 1, arm)
  assert.equal(actual.queue.pending, 0, arm)
  if (!arm.includes('C'))
    assert.equal(actual.queue.notStarted, first.baseline.queue.notStarted, arm)
}
assert(first.A.labels.wrong < first.baseline.labels.wrong)
assert(first.B.labels.correct > first.baseline.labels.correct)
assert(first.C.queue.correct20s > first.baseline.queue.correct20s)
assert(first.C.queue.queueTimeouts <= first.baseline.queue.queueTimeouts)
for (const arm of ['C', 'AC', 'BC', 'ABC']) {
  assert(rounds.every(round => forScope(round[arm], 'queue')
    .every(row => row.status === 'cancelled' || row.persistedMs === row.elapsedMs)), arm)
}

const qualityColumns = ['方案', '文件 / 作品组', '正确绑定', '误绑', '漏配', '正确拒绝', '准确率 %', '召回率 %', '作品组误绑 / 漏配', '作品组准确率 / 召回率 %', '原正确转错 / 转空', '未知 / 无响应']
function quality(arm, values) {
  return [
    displayArm(arm),
    `${values.files} / ${values.groups}`,
    values.correct,
    values.wrong,
    values.missed,
    values.correctRejections,
    values.accuracy,
    values.recall,
    `${values.groupWrong} / ${values.groupMissed}`,
    `${percentage(values.groupCorrect, values.groupBound)} / ${percentage(values.groupCorrect, values.groupTargets)}`,
    `${values.correctToWrong} / ${values.correctToUnbound}`,
    `${values.unknown} / ${values.noResponse}`,
  ]
}

const privateRows = []
let manifest
for (const arm of arms) {
  const snapshot = await read(`snapshot-${arm}.json`).catch((error) => {
    if (error.code !== 'ENOENT')
      throw error
    return undefined
  })
  if (!snapshot)
    continue
  manifest ??= snapshot.manifest
  assert.deepEqual(snapshot.manifest, manifest)
  const ratio = (label, outcome) => {
    const key = `${label}/${outcome}`
    return `${snapshot.counts[key] ?? 0} / ${Object.entries(snapshot.groups)
      .filter(([pattern]) => pattern.split(' + ').includes(key))
      .reduce((sum, [, count]) => sum + count, 0)}`
  }
  privateRows.push([
    displayArm(arm),
    `${snapshot.files} / ${snapshot.workGroups}`,
    ratio('agree', 'kept'),
    ratio('agree', 'rejected'),
    ratio('conflict', 'kept'),
    ratio('conflict', 'rejected'),
    ratio('uncertain_bound', 'rejected'),
    ratio('suspect_miss', 'no_recorded_response'),
  ])
}

const timing = table(
  ['方案', '正确 ≤5 秒', '正确 ≤20 秒', '超时（排队）', '未发包即结束', 'P95 总耗时（毫秒）', '共同正确 P95（毫秒）', '前台 P95（毫秒）', '请求数'],
  arms.map((arm) => {
    const { queue } = first[arm]
    return [displayArm(arm), queue.correct5s, queue.correct20s, `${queue.timeouts}（${queue.queueTimeouts}）`, queue.notStarted, ...['p95', 'commonP95', 'foregroundP95', 'requests'].map(metric => spread(queues[arm].map(run => run[metric])))]
  }),
)
const lookupTiming = table(
  ['方案', '正确 ≤5 秒', '正确 ≤20 秒', 'P95 总耗时（毫秒）', '请求数', '每轮本机开销（毫秒）'],
  arms.map(arm => [displayArm(arm), first[arm].labels.correct5s, first[arm].labels.correct20s, ...['p95', 'requests'].map(metric => spread(labels[arm].map(run => run[metric]))), spread(rounds.map(round => round[arm].wallMs))]),
)

console.log([
  '### 构造留出组的匹配结果',
  table(qualityColumns, arms.map(arm => quality(arm, first[arm].labels))),
  '### 构造留出组的队列结果',
  table(qualityColumns, arms.map(arm => quality(arm, first[arm].queue))),
  timing,
  '### 构造留出组的单条查询耗时',
  lookupTiming,
  ...(privateRows.length
    ? [
        '### 封存留出组的历史候选代理指标',
        table(['方案', '留出文件 / 作品组', '一致保留', '一致拒绝', '冲突保留', '冲突拒绝', '不确定拒绝', '疑似漏配且无响应'], privateRows),
      ]
    : []),
].join('\n\n'))
