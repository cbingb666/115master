import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { identifyMedia } from '@115master/movie-code'

function getAvNumber(filename) {
  return identifyMedia({ filename }).code ?? null
}

/** 仅对命中指定片段的输入做单因素对照。样例全部虚构。 */
const rules = [
  {
    title: '已知系列连字符两侧的空格',
    example: 'ABP - 123 Sample.mp4',
    expected: 'ABP-123',
    pattern: /^([a-z]{2,6}) +- +(\d{3})(?!\d)/i,
    replacement: '$1-$2',
  },
  {
    title: '已知系列后紧接单个 s',
    example: 'ABP-123s.avi',
    expected: 'ABP-123',
    pattern: /^([a-z]{2,6}-\d{3})s(?=\.(?:avi|mp4|mkv)$)/i,
    replacement: '$1',
  },
  {
    title: '已知系列后紧接英文标题（待确认）',
    example: 'ABP-123Title.mkv',
    expected: 'ABP-123',
    pattern: /^([a-z]{2,6}-\d{3})(?=[a-z]{3})/i,
    replacement: '$1 ',
  },
  {
    title: '剧集发布组',
    example: 'Show.S02.WEBRip.x265-ION265.mkv',
    output: /^ION-265$/,
    pattern: /(?<=x265)-ION265\b/i,
  },
  {
    title: '高清画质或发布尾标',
    example: 'Sample hd-720.mp4',
    output: /^HD-(?:1080|720)$/,
    pattern: /(?<![a-z0-9])HD[-_]?(?:1080|720)(?!\d)/i,
  },
  {
    title: '方括号内八位十六进制校验码',
    example: 'Sample - 03 [123FC456].mkv',
    output: /^[A-F]{2,5}-\d+$/,
    pattern: /\[[0-9a-f]{8}\]/gi,
  },
  {
    title: '英文序数词与集数或年份',
    example: 'Sample_4th_16_[1920x1080].mkv',
    output: /^(?:TH|ND|RD|ST)-\d+$/,
    pattern: /\d+(?:th|nd|rd|st)(?=[_-]\d{2})/i,
  },
  {
    title: '动画片尾序号与附图',
    example: '【附NCOP_ED_01】',
    output: /^ED-\d{2}$/,
    pattern: /(?:NCOP_)?ED_\d{2}(?=】|\.jpg$)/i,
  },
  {
    title: 'MP3 码率',
    example: 'Sample [MP3-320].mkv',
    output: /^MP3-320$/,
    pattern: /MP3-320\b/i,
  },
  {
    title: '音乐合集日期',
    example: 'MP3-daily-2023-June-11-Sample',
    output: /^DAILY-20\d\d$/,
    pattern: /^(?:MP3|FLAC)-daily-20\d\d-/i,
  },
]

process.umask(0o077)
const root = join(homedir(), '.local/share/115master/movie-code-audit')
const out = join(root, 'results')
const db = new DatabaseSync(join(out, 'audit.sqlite'), { readOnly: true })
db.prepare('ATTACH DATABASE ? AS corpus').run(join(root, 'samples.sqlite'))
const sources = db.prepare('SELECT source, counts FROM corpus.sources').all()
const summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'))
const counts = Object.values(summary)
const sum = field => counts.reduce((n, row) => n + row[field], 0)
if (sum('rows') !== db.prepare('SELECT count(*) AS n FROM checks').get().n
  || sum('rows') !== db.prepare('SELECT count(*) AS n FROM corpus.samples').get().n) {
  throw new Error('样本与提取结果条数不一致，请重新运行 audit.mjs')
}

const rows = db.prepare(`
  SELECT c.*, s.name, s.source FROM checks c CROSS JOIN corpus.samples s ON c.id = s.id
  WHERE actual IS NOT NULL OR candidate IS NOT NULL
`)
const evidence = rules.map(() => [])
for (const { id, source, name, actual, candidate } of rows.iterate()) {
  for (const [index, rule] of rules.entries()) {
    if (rule.output ? !actual || !rule.output.test(actual) : !candidate || actual === candidate)
      continue
    const control = name.replace(rule.pattern, rule.replacement ?? '.')
    if (control === name)
      continue
    const expected = rule.output ? null : candidate
    const after = getAvNumber(control)
    if (after === actual)
      continue
    evidence[index].push({ id, source, actual, expected, after })
  }
}
const files = db.prepare(`
  SELECT count(*) AS total, count(actual) AS hits
  FROM corpus.samples s JOIN checks c USING (id)
  WHERE s.source = 'nyaa' AND (s.name LIKE '%.mkv' OR s.name LIKE '%.mp4')
`).get()
db.close()

const report = [
  '# 影片代码提取核查',
  '',
  `共检查 ${sum('rows')} 个去重名称，${sum('hits')} 个返回代码。数据未经逐条人工标注，无法据此计算总体准确率。`,
  '',
  '| 来源 | 输入 | 原始条数 | 去重保留 | 返回代码 |',
  '| --- | --- | ---: | ---: | ---: |',
]
for (const { source, counts } of sources) {
  const { read, saved } = JSON.parse(counts)
  const hits = Object.entries(summary).reduce((n, [key, row]) => n + (key.startsWith(`${source}/`) ? row.hits : 0), 0)
  const input = { rarbg: '种子标题', tpb: '混合标题', nyaa: '种子内文件名', garden: '字幕组发布标题' }[source]
  report.push(`| ${source} | ${input} | ${read} | ${saved} | ${hits} |`)
}
report.push(
  '',
  `Nyaa 的 ${files.total} 个 MKV 和 MP4 文件名中，${files.hits} 个返回代码。其余来源主要是发布标题。优先排查能够在真实视频文件名中复现的问题。`,
  '',
  `已知系列开头的三位编号候选共 ${sum('candidates')} 条，其中 ${sum('mismatches')} 条与提取结果不一致。候选依赖现有词典，无法覆盖所有特殊格式。`,
  '',
  `另对 ${sum('simulated')} 条无常见视频扩展名的标题追加 .mkv，${sum('changed')} 条结果变化。模拟输入不计入样本总量。`,
  '',
  '下文按问题分别记录。只统计替换相应片段后提取结果发生变化的原文。标题、非视频文件的命中不等于播放器误报，重复的发布格式也会放大计数。',
  '',
  '验收时复测各项示例，保留 `ABP-123.mkv` 的识别结果，并复跑相关回归测试和同一批样本。每条对照的样本 ID 和前后结果见同目录 evidence.json。',
  '',
)
const details = {}
for (const [index, { title, example, expected = null }] of rules.entries()) {
  const items = evidence[index]
  const matched = items.filter(row => row.after === row.expected)
  const distribution = [...new Set(items.map(row => row.source))]
  const actual = getAvNumber(example)
  details[title] = items
  report.push(
    `## ${index + 1}. ${title}`,
    '',
    `复现时将 \`${example}\` 传给 \`getAvNumber\`，当前得到 \`${actual}\`，建议预期为 \`${expected}\`。`,
    '',
    items.length
      ? `原文命中 ${items.length} 条，对照后符合预期 ${matched.length} 条。分布为 ${distribution.map(s => `${s} ${items.filter(row => row.source === s).length}`).join('、')}。可查样本 ID 为 ${items.slice(0, 5).map(row => row.id).join('、')}。`
      : '本轮未检出该模式的异常样本。',
    '',
  )
}
writeFileSync(join(out, 'evidence.json'), JSON.stringify(details))
writeFileSync(join(out, 'review.md'), report.join('\n'))
console.log(report.join('\n'))
