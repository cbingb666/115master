import { time as timeUtils } from '@115master/utils'
import { normalizeSsaStyles } from './ssa.js'

export interface AssSubtitleCue {
  start: number
  end: number
  text: string
  rawText: string
}

interface AssEventFormat {
  columns: string[]
  startIndex: number
  endIndex: number
  textIndex: number
}

interface AssEvent {
  kind: 'Dialogue' | 'Comment'
  start: number
  end: number
  layer: string
  style: string
  name: string
  marginL: string
  marginR: string
  marginV: string
  effect: string
  rawText: string
  wrapStyle: number
}

type AssDocumentLine
  = | { kind: 'raw', source: string }
    | { kind: 'events-header', source: string, ending: string }
    | { kind: 'event', event: AssEvent, ending: string }

const eventColumns = 'Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
const defaultEventFormat: AssEventFormat = {
  columns: eventColumns.toLowerCase().split(', '),
  startIndex: 1,
  endIndex: 2,
  textIndex: 9,
}

function seconds(time: string) {
  const match = time.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/)
  if (!match || Number(match[2]) >= 60 || Number(match[3]) >= 60)
    return Number.NaN
  const milliseconds = timeUtils.secondsToMilliseconds(Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]), 'none')
    + Number((match[4] ?? '').padEnd(3, '0'))
  return timeUtils.millisecondsToSeconds(milliseconds)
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

function readAssDocument(source: string) {
  let section = ''
  let eventFormat = defaultEventFormat
  let wrapStyle = 2
  let scriptWidth = 0
  const lines: AssDocumentLine[] = []
  for (const rawLine of normalizeSsaStyles(source).match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? []) {
    const ending = rawLine.match(/(?:\r\n|\r|\n)$/)?.[0] ?? ''
    const content = rawLine.slice(0, rawLine.length - ending.length)
    const line = content.trim()
    if (line.startsWith('[')) {
      section = line.toLowerCase()
      if (section === '[events]') {
        eventFormat = defaultEventFormat
        lines.push({ kind: 'events-header', source: rawLine, ending })
      }
      else {
        lines.push({ kind: 'raw', source: rawLine })
      }
      continue
    }
    if (section === '[script info]' && /^WrapStyle\s*:\s*[0-3]\s*$/i.test(line))
      wrapStyle = Number(line.slice(line.indexOf(':') + 1))
    if (section === '[script info]' && /^PlayResX\s*:\s*\d+$/i.test(line))
      scriptWidth = Number(line.slice(line.indexOf(':') + 1))
    if (section !== '[events]') {
      lines.push({ kind: 'raw', source: rawLine })
      continue
    }
    if (/^Format\s*:/i.test(line)) {
      const columns = line.slice(line.indexOf(':') + 1).split(',').map(column => column.trim().toLowerCase())
      while (columns[columns.length - 1] === '')
        columns.pop()
      const startIndex = columns.indexOf('start')
      const endIndex = columns.indexOf('end')
      const textIndex = columns.indexOf('text')
      if (startIndex >= 0 && endIndex >= 0 && textIndex >= 0 && !columns.includes('') && new Set(columns).size === columns.length) {
        eventFormat = { columns, startIndex, endIndex, textIndex }
      }
      continue
    }
    const match = content.match(/^\s*(Dialogue|Comment)\s*:(.*)$/i)
    if (!match) {
      lines.push({ kind: 'raw', source: rawLine })
      continue
    }
    const fields = match[2].split(',')
    const { columns, startIndex, endIndex, textIndex } = eventFormat
    if (fields.length < columns.length)
      continue
    const textEnd = fields.length - (columns.length - textIndex - 1)
    const rawText = fields.slice(textIndex, textEnd).join(',')
    const values = [...fields.slice(0, textIndex), rawText, ...fields.slice(textEnd)]
    const start = seconds(values[startIndex])
    const end = seconds(values[endIndex])
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
      continue
    const value = (column: string, fallback = '') => values[columns.indexOf(column)]?.trim() || fallback
    const layer = value('layer', '0')
    lines.push({
      kind: 'event',
      ending,
      event: {
        kind: match[1].toLowerCase() === 'dialogue' ? 'Dialogue' : 'Comment',
        start,
        end,
        layer: /^Marked\s*=/i.test(layer) ? '0' : layer,
        style: value('style', 'Default'),
        name: value('name', value('actor')),
        marginL: value('marginl', '0'),
        marginR: value('marginr', '0'),
        marginV: value('marginv', '0'),
        effect: value('effect'),
        rawText,
        wrapStyle,
      },
    })
  }
  return { lines, scriptWidth }
}

/** 保留原事件供校验，同时提取统一样式所需正文；不将绘图或覆盖标签作为文本显示。 */
export function parseAssSubtitle(source: string): AssSubtitleCue[] {
  return readAssCues(readAssDocument(source).lines)
}

function readAssCues(document: AssDocumentLine[]): AssSubtitleCue[] {
  const cues: AssSubtitleCue[] = []
  for (const line of document) {
    if (line.kind !== 'event' || line.event.kind !== 'Dialogue' || !line.event.rawText.trim())
      continue
    const { start, end, rawText, wrapStyle } = line.event
    cues.push({ start, end, rawText, text: plainText(rawText, wrapStyle) })
  }
  return cues
}

function readEventPosition(event: AssEvent) {
  const tags = Array.from(event.rawText.matchAll(/\{([^{}]*)\}/g), ([, block]) => overrideTags(block)).flat()
  for (const tag of tags) {
    const match = tag.match(/^(pos|move)\(([^)]+)\)\s*$/)
    if (!match)
      continue
    const [, name, parameters] = match
    const values = parameters.split(',')
    const validCount = name === 'pos' ? values.length === 2 : values.length === 4 || values.length === 6
    if (validCount && values.every(value => value.trim() && Number.isFinite(Number(value))))
      return { name, coordinates: values.map(Number), tags }
  }
}

export function parseAssTimeline(source: string) {
  const { lines, scriptWidth } = readAssDocument(source)
  const danmaku = new Set<AssEvent>()
  const tracks = new Map<string, { events: AssEvent[], lanes: Set<number>, starts: Set<number> }>()

  if (scriptWidth > 0) {
    for (const line of lines) {
      if (line.kind !== 'event' || line.event.kind !== 'Dialogue' || /\\N/i.test(line.event.rawText))
        continue
      const event = line.event
      const position = readEventPosition(event)
      if (!position)
        continue
      const [x, y, endX, endY] = position.coordinates
      const acplay = event.style.toLowerCase() === 'acplaydefault'

      if (position.name === 'pos') {
        if (acplay && x * 2 === scriptWidth && position.tags.some(tag => /^a6\s*$/.test(tag))
          && timeUtils.secondsToMilliseconds(event.end - event.start) === 4000) {
          danmaku.add(event)
        }
        continue
      }

      if (y !== endY || Math.min(x, endX) > 0 || Math.max(x, endX) < scriptWidth)
        continue
      if (acplay) {
        danmaku.add(event)
        continue
      }
      const key = JSON.stringify([event.style, event.layer])
      let track = tracks.get(key)
      if (!track) {
        track = { events: [], lanes: new Set(), starts: new Set() }
        tracks.set(key, track)
      }
      track.events.push(event)
      track.lanes.add(y)
      track.starts.add(event.start)
    }
  }

  for (const { events, lanes, starts } of tracks.values()) {
    if (lanes.size < 4 || starts.size < 4)
      continue
    events.sort((a, b) => a.start - b.start)
    const overlaps = events.some((event, index) => index > 0 && event.start < events[index - 1].end)
    if (overlaps)
      events.forEach(event => danmaku.add(event))
  }
  return {
    cues: readAssCues(lines.filter(line => line.kind !== 'event' || !danmaku.has(line.event))),
    hasDanmaku: danmaku.size > 0,
  }
}

export function splitAssSubtitleForPlayback(source: string) {
  const plain: AssDocumentLine[] = []
  const positioned: AssDocumentLine[] = []
  let hasPositionedEvents = false
  for (const line of readAssDocument(source).lines) {
    if (line.kind !== 'event') {
      positioned.push(line)
    }
    else if (line.event.kind === 'Dialogue') {
      if (readEventPosition(line.event)) {
        positioned.push(line)
        hasPositionedEvents = true
      }
      else {
        plain.push(line)
      }
    }
  }
  return {
    cues: readAssCues(plain),
    positioned: hasPositionedEvents ? formatAssDocument(positioned) : null,
  }
}

function formatTime(seconds: number) {
  const milliseconds = timeUtils.secondsToMilliseconds(seconds)
  const hours = Math.floor(milliseconds / 3600000)
  const minutes = Math.floor(milliseconds / 60000) % 60
  const remainder = milliseconds % 60000
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(Math.floor(timeUtils.millisecondsToSeconds(remainder))).padStart(2, '0')}.${String(remainder % 1000).padStart(3, '0')}`
}

/** 规范事件并统一 LF 换行供原样渲染，保留作者样式、绘图、附件正文和事件顺序。 */
export function normalizeAss(source: string): string {
  return formatAssDocument(readAssDocument(source).lines)
}

function formatAssDocument(document: AssDocumentLine[]): string {
  return document.map((line) => {
    if (line.kind === 'raw')
      return line.source
    if (line.kind === 'events-header') {
      const ending = line.ending || '\n'
      return `${line.source}${line.ending ? '' : ending}Format: ${eventColumns}${ending}`
    }
    const { kind, start, end, layer, style, name, marginL, marginR, marginV, effect, rawText } = line.event
    return `${kind}: ${[layer, formatTime(start), formatTime(end), style, name, marginL, marginR, marginV, effect, rawText].join(',')}${line.ending}`
  }).join('').replace(/\r\n?/g, '\n')
}
