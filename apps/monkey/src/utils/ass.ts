import { normalizeSsa } from './ssa'

export interface AssSubtitleCue {
  start: number
  end: number
  text: string
  rawText: string
}

function seconds(time: string) {
  const match = time.trim().match(/^(\d+):(\d{2}):(\d{2})\.(\d{2,3})$/)
  if (!match || Number(match[2]) >= 60 || Number(match[3]) >= 60)
    return Number.NaN
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(`0.${match[4]}`)
}

/** 只读取顶层覆盖标签，不让动画参数里的标签改变文本/绘图状态。 */
function overrideTags(block: string) {
  const tags: string[] = []
  let start = -1
  let depth = 0
  for (let index = 0; index < block.length; index++) {
    const char = block[index]
    if (char === '(') {
      depth++
    }
    else if (char === ')') {
      depth = Math.max(0, depth - 1)
    }
    else if (char === '\\' && depth === 0) {
      if (start >= 0)
        tags.push(block.slice(start, index))
      start = index + 1
    }
  }
  if (start >= 0)
    tags.push(block.slice(start))
  return tags
}

function plainText(raw: string, wrapStyle: number) {
  let drawing = false
  let wrap = wrapStyle
  let text = ''
  for (const match of raw.matchAll(/\{([^{}]*)\}|([^{}]+|[{}])/g)) {
    if (match[1] !== undefined) {
      for (const tag of overrideTags(match[1])) {
        if (/^p-?\d+\s*$/.test(tag)) {
          drawing = Number(tag.slice(1)) > 0
        }
        else if (/^q[0-3]\s*$/.test(tag)) {
          wrap = Number(tag.slice(1))
        }
        else if (tag.startsWith('r')) {
          drawing = false
        }
      }
    }
    else if (!drawing) {
      text += match[2]
    }
  }
  // 换行方式作用于整条事件，与原始渲染器保持一致。
  return text.replace(/\\([Nnh])/g, (_, code: string) => code === 'h' ? '\u00A0' : code === 'N' || wrap === 2 ? '\n' : ' ').trim()
}

/** 保留原事件供校验，同时提取统一样式所需正文；不将绘图或覆盖标签作为文本显示。 */
export function parseAssSubtitle(source: string): AssSubtitleCue[] {
  let section = ''
  let columns: string[] = []
  let wrapStyle = 2
  const cues: AssSubtitleCue[] = []
  for (const rawLine of normalizeSsa(source).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.trim()
    if (line.startsWith('[')) {
      section = line.toLowerCase()
      if (section === '[events]')
        columns = []
      continue
    }
    if (section === '[script info]' && /^WrapStyle\s*:\s*[0-3]\s*$/i.test(line))
      wrapStyle = Number(line.slice(line.indexOf(':') + 1))
    if (section !== '[events]')
      continue
    if (/^Format\s*:/i.test(line)) {
      columns = line.slice(line.indexOf(':') + 1).split(',').map(column => column.trim().toLowerCase())
      continue
    }
    if (!/^Dialogue\s*:/i.test(line))
      continue
    const fields = line.slice(line.indexOf(':') + 1).split(',')
    const start = seconds(fields[columns.indexOf('start')] ?? '')
    const end = seconds(fields[columns.indexOf('end')] ?? '')
    const textIndex = columns.indexOf('text')
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || textIndex < 0)
      continue
    const rawText = fields.slice(textIndex).join(',')
    if (rawText.trim())
      cues.push({ start, end, rawText, text: plainText(rawText, wrapStyle) })
  }
  return cues
}
