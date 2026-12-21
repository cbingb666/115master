import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { encoder } from './encoder.ts'

async function prepare() {
  const revision = '410b62bff1a95d0354ddf009660b2ea33ffe9b20'
  const repo = '.local/upstream'
  mkdirSync('.local', { recursive: true })
  if (!existsSync(repo))
    execFileSync('git', ['clone', '--no-checkout', 'https://github.com/google-research/retvec.git', repo])
  function upstream(path: string) {
    return execFileSync('git', ['-C', repo, 'show', `${revision}:retvecjs/${path}`])
  }
  for (const file of ['model.json', 'group1-shard1of1.bin'])
    writeFileSync(`.local/${file}`, upstream(`src/model/v1/${file}`))

  const raw = upstream('tests/vectors.json').toString()
  if (createHash('sha256').update(raw).digest('hex') !== 'f5c553a2cd39c8c213d4420d8bfb661522ee3f84db8adefb79eac92726143e09')
    throw new Error('官方参考向量校验失败')
  /** 固定版本的最后一条记录不完整，只取完整对象。 */
  const fixtures: { word: string, embedding: number[] }[] = JSON.parse(`${raw.slice(0, raw.lastIndexOf('}') + 1)}]`)
  const model = await encoder()
  const actual = model.embed(fixtures.map(f => f.word))
  const maxError = Math.max(...fixtures.flatMap((f, i) => actual[i].map((n, j) => Math.abs(n - f.embedding[j]))))
  const prefix = '这是没有空格的中文文件名测试前缀'
  const [a, b] = model.embed([`${prefix}免费加群.txt`, `${prefix}第八集.srt`])
  model.dispose()
  if (fixtures.length !== 3 || !(maxError < 1e-4) || !a.some((v, j) => Math.abs(v - b[j]) > 1e-4))
    throw new Error('对齐或保尾失败')
  console.log({ revision, fixtures: fixtures.length, maxError, tail: true })
}
prepare()
