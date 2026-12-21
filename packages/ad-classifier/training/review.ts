import type { Vote } from './cohort.ts'
import type { Row } from './pages.ts'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import process from 'node:process'
import { payload } from './luna.ts'
import { shuffled } from './pages.ts'

export interface Example {
  row: Row
  family: number
  size: number
  weak: number
  combined: number
  structure: number
  teacher?: { vote: Vote, other?: Vote, trained: boolean, y: number }
  largest?: boolean
}

function escapeName(name: string) {
  return name.replace(/[\p{Cc}\p{Cf}]/gu, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll('\'', '&#39;')
}

const labels = ['冲突', '弃权', '弱负', '弱正']
const votes = { A: '推广附件', B: '正片或水印', C: '正常配套', D: '不确定' }

export function render(examples: Example[], combined: number, structure: number, seed: number) {
  const html = [`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<title>私有样本复核</title><style>
body{max-width:56rem;margin:auto;padding:2rem;background:#f4f6fa;color:#16324a;font:16px/1.65 sans-serif}
article{background:white;border-left:4px solid #338779;padding:1rem;margin:1rem 0}
bdi{overflow-wrap:anywhere;font-size:18px;font-weight:bold}
</style><h1>私有样本复核</h1>
<p>仅供本地阅读。误报、漏报仅指与弱规则分歧。训练代表不能用于评估，教师票不是真值。</p>
<p>分数达到阈值即列入候选。组合树 ${combined}，结构树 ${structure}。分数未经概率校准。</p>`]
  const seen = new Set<Row>()
  const pool = shuffled(examples, seed)
  function section(title: string, match: (e: Example) => boolean) {
    const families = new Set<number>()
    for (const e of pool) {
      const { row, teacher, family } = e
      if (seen.has(row) || families.has(family) || !match(e))
        continue
      const name = row.name.replace(/[\w.+-]*@[\w.-]*/gu, '…')
      if (!payload({ row: { ...row, name }, k: 0, context: [] }, true))
        continue
      if (!families.size)
        html.push(`<h2>${title}</h2>`)
      families.add(family)
      seen.add(row)
      const split = teacher
        ? `训练区 · ${teacher.trained ? '入训' : '未入训'} · Luna ${votes[teacher.vote]}${teacher.other ? ` · 对照教师 ${votes[teacher.other]}` : ''} · 融合 ${labels[teacher.y + 2]}`
        : '测试区'
      html.push(`<article><bdi>${escapeName(name)}</bdi><br>
${split} · 家族共 ${e.size} 行 · ${row.size === undefined ? '大小未知' : `${Math.floor(row.size / 1024)} KiB`} · ${row.seconds === undefined ? '时长未知' : `${row.seconds} 秒`}<br>
规则 ${labels[e.weak + 2]} · 组合树 ${e.combined.toFixed(7)}（${e.combined >= combined ? '候选' : '未列入'}） · 结构树 ${e.structure.toFixed(7)}（${e.structure >= structure ? '候选' : '未列入'}）</article>`)
      if (families.size === 4)
        break
    }
  }
  section('教师与组合树分歧', e => !!e.teacher && e.teacher.vote !== 'D' && (e.teacher.vote === 'A') !== (e.combined >= combined))
  section('两位教师分歧', ({ teacher: t }) => !!t?.other && t.other !== 'D' && t.vote !== 'D' && t.other !== t.vote)
  section('原弃权补标', e => !!e.teacher?.trained && e.weak === -1)
  section('疑似误报', e => !e.teacher && e.weak === 0 && e.combined >= combined)
  section('疑似漏报', e => !e.teacher && e.weak === 1 && e.combined < combined)
  section('两树分歧', e => !e.teacher && (e.combined >= combined) !== (e.structure >= structure))
  section('弃权候选', e => !e.teacher && e.weak < 0 && e.combined >= combined)
  section('小家族弱正', e => !e.teacher && e.size <= 8 && e.weak === 1)
  section('最大弱正组命中', e => !!e.largest && e.weak === 1 && e.combined >= combined)
  section('常规负例', e => !e.teacher && e.weak === 0 && e.combined < combined)
  if (!seen.size)
    throw new Error('无可展示样本')
  return `${html.join('\n')}</html>`
}

export function savePrivate(html: string) {
  const dir = '.local/review'
  const file = `${dir}/samples.html`
  const tmp = `${dir}/samples.tmp`
  for (const path of ['.local', dir]) {
    if (!lstatSync(path, { throwIfNoEntry: false }))
      mkdirSync(path, { mode: 0o700 })
    const stat = lstatSync(path)
    if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (path === dir && (stat.mode & 0o077)))
      throw new Error('需要私有目录')
  }
  const git = (...args: string[]) => execFileSync('git', args, { stdio: 'pipe' })
  if (git('ls-files', '--', dir).length || git('check-ignore', '--', file, tmp).toString() !== `${file}\n${tmp}\n`
    || lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error('需要未跟踪的忽略目录')
  }
  writeFileSync(tmp, html, { flag: 'wx', mode: 0o600 })
  try {
    renameSync(tmp, file)
  }
  finally {
    rmSync(tmp, { force: true })
  }
}
