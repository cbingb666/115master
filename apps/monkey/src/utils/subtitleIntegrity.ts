import type { Subtitle, SubtitleTextIntegrity } from '@/components/XPlayer/types'
import { parseSubtitlePreview } from '@/components/SubtitlePreview/parseSubtitlePreview'
import { decodeSubtitleText } from './encoding'

export function inspectSubtitleText(text: string, format: string): SubtitleTextIntegrity | undefined {
  const cues = parseSubtitlePreview(text, format)
  if (!cues.length)
    return undefined

  let count = 0
  for (const cue of cues) {
    for (const character of cue.text) {
      if (character === '\uFFFD')
        count++
    }
  }
  return count > 0 ? { kind: 'replacement-characters', count } : { kind: 'no-replacements' }
}

export async function inspectSubtitle(subtitle: Subtitle): Promise<Subtitle> {
  if (!subtitle.raw)
    return subtitle
  const text = await decodeSubtitleText(subtitle.raw)
  return { ...subtitle, textIntegrity: inspectSubtitleText(text, subtitle.format) }
}

export function resolveSubtitleTextIntegrity(subtitle: Subtitle, current: Subtitle | null): SubtitleTextIntegrity | undefined {
  if (subtitle.textIntegrity)
    return subtitle.textIntegrity
  if (!current || current.id !== subtitle.id || current.url !== subtitle.url)
    return undefined
  if (subtitle.raw ? current.raw !== subtitle.raw : !subtitle.url)
    return undefined
  return current.textIntegrity
}

function variantKey(subtitle: Subtitle): string {
  const format = subtitle.format.trim().toLowerCase()
  const label = subtitle.label.trim().toLowerCase()
  const suffix = `.${format}`
  const name = format && label.endsWith(suffix) ? label.slice(0, -suffix.length).trim() : label
  return JSON.stringify([name, format, subtitle.srclang.trim().toLowerCase()])
}

export function preferReadableVariants(items: readonly Subtitle[]): Subtitle[] {
  const groups = new Map<string, { positions: number[], subtitles: Subtitle[] }>()
  items.forEach((subtitle, index) => {
    const key = variantKey(subtitle)
    let group = groups.get(key)
    if (!group) {
      group = { positions: [], subtitles: [] }
      groups.set(key, group)
    }
    group.positions.push(index)
    group.subtitles.push(subtitle)
  })

  const result = [...items]
  for (const { positions, subtitles } of groups.values()) {
    const readable = subtitles.filter(subtitle => subtitle.textIntegrity?.kind === 'no-replacements')
    const remaining = subtitles.filter(subtitle => subtitle.textIntegrity?.kind !== 'no-replacements')
    const ordered = [...readable, ...remaining]
    positions.forEach((position, index) => result[position] = ordered[index]!)
  }
  return result
}

export function resolvePreferredSubtitle(items: readonly Subtitle[], preferred: Subtitle): Subtitle {
  if (preferred.textIntegrity?.kind !== 'replacement-characters')
    return preferred
  const key = variantKey(preferred)
  return items.find(subtitle => subtitle.textIntegrity?.kind === 'no-replacements' && variantKey(subtitle) === key) ?? preferred
}
