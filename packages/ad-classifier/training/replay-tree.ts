import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { createTree } from '../src/tree.ts'
import { readPages } from './pages.ts'

const [, , input, dir] = process.argv
const model = JSON.parse(readFileSync(join(dir, 'forest.json'), 'utf8'))
const scores: number[] = JSON.parse(readFileSync(join(dir, 'scores.json'), 'utf8'))
const { rows } = readPages(readFileSync(input, 'utf8'), input.endsWith('.jsonl'))
const score = createTree(model)
if (rows.length !== scores.length)
  throw new Error('样本数量不符')
let maxError = 0
let flipped = 0
let candidates = 0
rows.forEach((row, i) => {
  const output = score(row)
  maxError = Math.max(maxError, Math.abs(output.score - scores[i]))
  flipped += Number(output.candidate !== (scores[i] >= model.threshold))
  candidates += Number(output.candidate)
})
console.log({ rows: rows.length, candidates, maxError, flipped })
if (flipped || !(maxError < 1e-12))
  throw new Error('部署分数不一致')
const times = []
for (let n = 0; n < 5; n++) {
  const start = performance.now()
  let count = 0
  for (const row of rows)
    count += Number(score(row).candidate)
  times.push(performance.now() - start)
  if (count !== candidates)
    throw new Error('回放不稳定')
}
console.log(times.sort((a, b) => a - b))
