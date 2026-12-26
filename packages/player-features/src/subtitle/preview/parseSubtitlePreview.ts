import type { AssSubtitleCue } from '../ass.js'
import { subtitle } from '@115master/utils'
import { parseAssSubtitle, parseAssTimeline } from '../ass.js'

export interface SubtitlePreviewCue {
  start: string
  startSeconds: number
  end: string
  endSeconds: number
  text: string
}

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: '\'',
  nbsp: '\u00A0',
  lrm: '\u200E',
  rlm: '\u200F',
}

const timing = /^[ \t\f]*((?:\d+:)?\d{2}:\d{2}\.\d{3})[ \t\f]*-->[ \t\f]*((?:\d+:)?\d{2}:\d{2}\.\d{3})(?:[ \t\f].*)?$/

type VttState
  = | { kind: 'header' | 'metadata' | 'idle' }
    | { kind: 'cue', cue: Omit<SubtitlePreviewCue, 'text'>, lines: string[] }

function plainText(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][\w:.-]*(?:[ \t][^<>]*)?\/?>|<(?:\d+:)?\d{2}:\d{2}\.\d{3}>|<!--[^<>]*-->/gi, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match: string, entity: string) => {
      if (!entity.startsWith('#')) {
        const name = entity.toLowerCase()
        return Object.prototype.hasOwnProperty.call(entities, name) ? entities[name] : match
      }

      const hexadecimal = /^#x/i.test(entity)
      const codePoint = Number.parseInt(entity.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10)
      if (codePoint <= 0 || codePoint > 0x10FFFF || (codePoint >= 0xD800 && codePoint <= 0xDFFF))
        return match

      return String.fromCodePoint(codePoint)
    })
    .trim()
}

function seconds(timestamp: string): number | undefined {
  const [clock, milliseconds] = timestamp.split('.')
  const parts = clock.split(':').map(Number)
  const [hours, minutes, seconds] = parts.length === 3 ? parts : [0, ...parts]
  if (minutes >= 60 || seconds >= 60)
    return undefined

  const value = ((hours * 3600 + minutes * 60 + seconds) * 1000 + Number(milliseconds)) / 1000
  return Number.isFinite(value) ? value : undefined
}

function timestamp(seconds: number): string {
  const milliseconds = Math.round(seconds * 1000)
  const clock = [Math.floor(milliseconds / 3600000), Math.floor(milliseconds / 60000) % 60, Math.floor(milliseconds / 1000) % 60]
    .map(part => String(part).padStart(2, '0'))
    .join(':')
  return `${clock}.${String(milliseconds % 1000).padStart(3, '0')}`
}

function assPreviewCues(cues: AssSubtitleCue[]): SubtitlePreviewCue[] {
  const seen = new Set<string>()
  return cues
    .filter((cue) => {
      if (!cue.text)
        return false
      const key = JSON.stringify([cue.start, cue.end, cue.text])
      if (seen.has(key))
        return false
      seen.add(key)
      return true
    })
    .sort((a, b) => a.start - b.start)
    .map(cue => ({ start: timestamp(cue.start), startSeconds: cue.start, end: timestamp(cue.end), endSeconds: cue.end, text: cue.text }))
}

export function parseSubtitleTimeline(text: string, format: string) {
  if (!['ass', 'ssa'].includes(format.trim().toLowerCase()))
    return { cues: parseSubtitlePreview(text, format), hasDanmaku: false }
  const { cues, hasDanmaku } = parseAssTimeline(text)
  return { cues: assPreviewCues(cues), hasDanmaku }
}

/** 将可识别的字幕整理为纯文本台词；其他内容由调用方保留原文阅读。 */
export function parseSubtitlePreview(text: string, format: string): SubtitlePreviewCue[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const extension = format.trim().toLowerCase()
  if (extension === 'ass' || extension === 'ssa')
    return assPreviewCues(parseAssSubtitle(normalized))
  if (extension === 'srt') {
    return subtitle.parseSrt(normalized).flatMap((cue) => {
      const text = plainText(cue.text)
      return text ? [{ start: timestamp(cue.start), startSeconds: cue.start, end: timestamp(cue.end), endSeconds: cue.end, text }] : []
    })
  }
  if (extension !== 'vtt')
    return []

  const cues: SubtitlePreviewCue[] = []
  const lines = normalized.split('\n')
  const hasHeader = /^WEBVTT(?:[ \t]|$)/.test(lines[0])
  let state: VttState = { kind: hasHeader ? 'header' : 'idle' }
  for (const line of [...lines.slice(hasHeader ? 1 : 0), '']) {
    const blank = /^[ \t]*$/.test(line)
    const arrow = line.includes('-->')
    if (state.kind === 'cue') {
      if (!blank && !arrow) {
        state.lines.push(line)
        continue
      }
      const text = plainText(state.lines.join('\n'))
      if (text)
        cues.push({ ...state.cue, text })
      state = { kind: 'idle' }
    }
    if (blank) {
      state = { kind: 'idle' }
      continue
    }
    if (state.kind === 'metadata' || (state.kind === 'header' && !arrow))
      continue

    if (/^(?:NOTE(?:[ \t]|$)|STYLE[ \t]*$|REGION[ \t]*$)/.test(line)) {
      state = { kind: 'metadata' }
      continue
    }
    const match = line.match(timing)
    if (!match)
      continue

    const [, start, end] = match
    const startSeconds = seconds(start)
    const endSeconds = seconds(end)
    if (startSeconds === undefined || endSeconds === undefined || endSeconds <= startSeconds)
      continue

    state = { kind: 'cue', cue: { start, startSeconds, end, endSeconds }, lines: [] }
  }

  return cues
}
