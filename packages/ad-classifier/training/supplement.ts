import type { Vote } from './cohort.ts'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { args, batchSize, model, payload, prompt, request } from './luna.ts'
import { readPages } from './pages.ts'

process.umask(0o077)
function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'generate': { type: 'boolean' }, 'luna-names': { type: 'boolean' } },
  })
  const [input, dir, mode] = positionals
  if (!['extra', 'blind'].includes(mode) || (values.generate && !values['luna-names']))
    throw new Error('补标参数或数据不一致')
  const data = JSON.parse(readFileSync(join(dir, 'data.json'), 'utf8'))
  const allowed = new Set(data.final[mode === 'extra' ? 'train' : 'test'].map(([i]: number[]) => i))
  const text = readFileSync(input, 'utf8')
  if (createHash('sha256').update(text).digest('hex') !== data.input)
    throw new Error('补标参数或数据不一致')
  const { rows } = readPages(text, input.endsWith('.jsonl'))
  const queue: [number, string][] = JSON.parse(readFileSync(join(dir, `${mode}.json`), 'utf8'))
  if (queue.length > 5 * batchSize || queue.some(([i]) => !allowed.has(i)))
    throw new Error('补标参数或数据不一致')
  const answers: [number, Vote][] = []
  let sent = 0
  for (let j = 0; j < queue.length; j += batchSize) {
    const items = queue.slice(j, j + batchSize)
    const inputs = items.map(([i]) => payload({ row: rows[i], k: 0, context: [] }, true))
    const batch = inputs.filter(v => v !== null)
    const digest = (votes: Vote[]) => createHash('sha256').update(JSON.stringify([model, prompt, args, items, inputs, votes])).digest('hex')
    const file = join(dir, `${mode}-${j}.json`)
    if (!existsSync(file) && values.generate && values['luna-names']) {
      const votes = batch.length ? request(batch) : []
      sent += batch.length
      writeFileSync(`${file}.tmp`, JSON.stringify({ votes, check: digest(votes) }))
      renameSync(`${file}.tmp`, file)
    }
    const { votes, check } = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(votes) || votes.length !== batch.length || votes.some(v => !['A', 'B', 'C', 'D'].includes(v)) || check !== digest(votes))
      throw new Error('补标参数或数据不一致')
    let n = 0
    items.forEach(([i], k) => answers.push([i, inputs[k] ? votes[n++] : 'D']))
  }
  writeFileSync(join(dir, `${mode}-votes.json`), JSON.stringify(answers))
  console.log({ sent, total: answers.length })
}

try {
  run()
}
catch {
  console.error('校验或标注失败，检查批次及输入')
  process.exitCode = 1
}
