import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { getSeries, identifyMedia } from '@115master/movie-code'

function getAvNumber(filename) {
  return identifyMedia({ filename }).code ?? null
}

/** 只用已确认系列的显式前置编号作为核查线索，不能当成人工标注。 */
function leadingCode(name) {
  const match = name.match(/^[\s[(【]*([a-z]{2,6})\s*[-_－–—]\s*(\d{3})(?!\d)/i)
  if (!match)
    return null
  const series = getSeries(match[1])
  if (!series || (series.source.kind === 'existing-rule' && series.compactSerialNormalization === 'preserve'))
    return null
  return `${series.prefix}-${match[2]}`
}

process.umask(0o077)
const root = join(homedir(), '.local/share/115master/movie-code-audit')
const samples = new DatabaseSync(join(root, 'samples.sqlite'), { readOnly: true })
const out = join(root, 'results')
mkdirSync(out, { recursive: true })
const temp = join(out, 'audit.sqlite.part')
rmSync(temp, { force: true })
const results = new DatabaseSync(temp)
results.exec(`
  CREATE TABLE checks(id INTEGER PRIMARY KEY, actual TEXT, video TEXT, candidate TEXT);
  BEGIN;
`)
const insert = results.prepare('INSERT INTO checks VALUES (?,?,?,?)')
const groups = new Map()
let total = 0
for (const { id, source, category, name } of samples.prepare('SELECT * FROM samples').iterate()) {
  const key = `${source}/${category}`
  if (!groups.has(key))
    groups.set(key, { rows: 0, hits: 0, simulated: 0, changed: 0, candidates: 0, mismatches: 0 })
  const group = groups.get(key)
  const actual = getAvNumber(name)
  const candidate = leadingCode(name)
  /** 仅对没有视频扩展名的发布标题补 .mkv，对比清理末段前后的差异。 */
  const simulate = source !== 'nyaa' && !/\.(?:mkv|mp4|avi|wmv|mov|ts|m2ts|flv|webm|mpg|mpeg|rmvb|m4v)$/i.test(name)
  const video = simulate ? getAvNumber(`${name}.mkv`) : actual
  insert.run(id, actual, video, candidate)
  group.rows++
  group.hits += Number(actual !== null)
  group.simulated += Number(simulate)
  group.changed += Number(actual !== video)
  group.candidates += Number(candidate !== null)
  group.mismatches += Number(candidate !== null && candidate !== actual)
  if (++total % 500000 === 0)
    console.log(total)
}
results.exec('COMMIT')
results.close()
samples.close()
renameSync(temp, join(out, 'audit.sqlite'))
writeFileSync(join(out, 'summary.json'), JSON.stringify(Object.fromEntries(groups), null, 2))
console.log(total, out)
