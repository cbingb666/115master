import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { prepareDevelopment, review, supplement } from './development.ts'

process.umask(0o077)
const [mode, input, listing, baseline, dir, ...flags] = process.argv.slice(2)
if (!['prepare', 'review'].includes(mode) || (flags.length && flags.join(' ') !== '--generate --luna-names'))
  throw new Error('开发参数错误')
const { rows, records } = prepareDevelopment(input, listing, baseline)
if (mode === 'review') {
  const queue = JSON.parse(readFileSync(join(dir, 'queue.json'), 'utf8'))
  const answers = supplement(rows, queue, dir, flags.length > 0)
  for (const [i, vote] of answers)
    records[i].y = review(records[i].y, vote)
  writeFileSync(join(dir, 'answers.json'), JSON.stringify(answers))
}
writeFileSync(join(dir, `${mode}.json`), JSON.stringify(records))
