import process from 'node:process'
import { parseArgs } from 'node:util'
import { request } from './luna.ts'
import { snapshot } from './snapshot.ts'

process.umask(0o077)
try {
  const { values: v } = parseArgs({ options: {
    'input': { type: 'string' },
    'snapshot': { type: 'string' },
    'seed': { type: 'string', default: '42' },
    'cap': { type: 'string', default: '2000' },
    'limit': { type: 'string', default: '320' },
    'generate': { type: 'boolean' },
    'luna-names': { type: 'boolean' },
  } })
  if (!v.input || !v.snapshot)
    throw new Error('缺少输入或快照目录')
  const { sent, manifest } = snapshot(v.input, v.snapshot, Number(v.seed), Number(v.cap), Number(v.limit), !!v['luna-names'], v.generate ? request : undefined)
  console.log({ sent, selected: manifest.labels.length, blocked: manifest.labels.filter(l => l.blocked).length, trained: manifest.trained.length })
}
catch {
  console.error('标注中止。请检查输入、参数、快照版本和批次完整性。仅显式生成需要 Codex。')
  process.exitCode = 1
}
