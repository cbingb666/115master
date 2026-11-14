import type { Subtitle } from '@/components/XPlayer/types'
import { describe, expect, it } from 'vitest'
import { decodeSubtitleText } from '../encoding'
import { inspectSubtitle, inspectSubtitleText, preferReadableVariants, resolvePreferredSubtitle, resolveSubtitleTextIntegrity } from '../subtitleIntegrity'
import { subtitleIntegrityFixtures } from './fixtures/subtitles/integrity'

function candidate(id: string, overrides: Partial<Subtitle> = {}): Subtitle {
  return {
    id,
    label: 'fictional.movie.2024.ssa',
    format: 'ssa',
    srclang: 'zh-CN',
    kind: 'subtitles',
    ...overrides,
    raw: overrides.raw ?? new Blob(['1\n00:00:01,000 --> 00:00:04,000\n虚构字幕']),
  }
}

describe('字幕正文完整性', () => {
  it.each(subtitleIntegrityFixtures)('检查 $file 的可见正文并保留原始文件', async (sample) => {
    const raw = new Blob([sample.bytes], { type: sample.contentType })
    expect(await decodeSubtitleText(raw)).toBe(sample.text)
    const inspected = await inspectSubtitle(candidate(sample.id, { raw }))
    expect(inspected.textIntegrity).toEqual(sample.id === 'damaged'
      ? { kind: 'replacement-characters', count: 1 }
      : { kind: 'no-replacements' })
    expect(inspected.raw).toBe(raw)
    expect(new Uint8Array(await inspected.raw!.arrayBuffer())).toEqual(sample.bytes)
  })

  it('无法识别的正文保持未检查，不冒充正常内容', () => {
    expect(inspectSubtitleText('[Script Info]\nTitle: �', 'ssa')).toBeUndefined()
    expect(inspectSubtitleText('�', 'unknown')).toBeUndefined()
  })

  it('统计 SRT 显示正文中的替代字符', () => {
    expect(inspectSubtitleText('1\n00:00:01,000 --> 00:00:04,000\n甲�乙�', 'srt'))
      .toEqual({ kind: 'replacement-characters', count: 2 })
  })

  it('带注释的 VTT 只检查正常对白', () => {
    expect(inspectSubtitleText('WEBVTT\n\nNOTE �\n\n00:00:01.000 --> 00:00:04.000\n虚构对白', 'vtt'))
      .toEqual({ kind: 'no-replacements' })
  })

  it('未加载的 URL 候选保持原对象和未检查状态', async () => {
    const remote: Subtitle = { id: 'remote', label: 'remote.ssa', format: 'ssa', srclang: 'zh-CN', kind: 'subtitles', url: 'https://example.com/remote.ssa' }
    expect(await inspectSubtitle(remote)).toBe(remote)
    expect(remote.textIntegrity).toBeUndefined()
  })

  it('只在等价候选原有位置内稳定优先已检查的正常正文', () => {
    const damaged = candidate('damaged', { textIntegrity: { kind: 'replacement-characters', count: 1 } })
    const unrelated = candidate('other', { label: 'another.movie.ssa' })
    const unknown = candidate('unknown')
    const clean = candidate('clean', { label: ' Fictional.Movie.2024 ', format: ' SSA ', textIntegrity: { kind: 'no-replacements' } })
    const anotherClean = candidate('clean-2', { textIntegrity: { kind: 'no-replacements' } })
    const original = Object.freeze([damaged, unrelated, unknown, clean, anotherClean])
    const ordered = preferReadableVariants(original)
    expect(ordered).toEqual([clean, unrelated, anotherClean, damaged, unknown])
    expect(original).toEqual([damaged, unrelated, unknown, clean, anotherClean])
    ordered.forEach(item => expect(original).toContain(item))
  })

  it('损坏历史首选只由同组正常副本替代，并保留替代者自己的偏移', () => {
    const damaged = candidate('damaged', { default: true, delay: 1.5, textIntegrity: { kind: 'replacement-characters', count: 1 } })
    const clean = candidate('clean', { delay: -2, textIntegrity: { kind: 'no-replacements' } })
    expect(resolvePreferredSubtitle([damaged, clean], damaged)).toBe(clean)
    expect(clean.delay).toBe(-2)
    expect(damaged.delay).toBe(1.5)
  })

  it('不同语言、不同格式或尚未检查的候选不替代首选', () => {
    const damaged = candidate('damaged', { textIntegrity: { kind: 'replacement-characters', count: 1 } })
    const unknown = candidate('unknown')
    const english = candidate('en', { srclang: 'en', textIntegrity: { kind: 'no-replacements' } })
    const ass = candidate('ass', { label: 'fictional.movie.2024.ass', format: 'ass', textIntegrity: { kind: 'no-replacements' } })
    expect(resolvePreferredSubtitle([damaged, unknown, english, ass], damaged)).toBe(damaged)
    const clean = candidate('clean', { textIntegrity: { kind: 'no-replacements' } })
    expect(resolvePreferredSubtitle([unknown, clean], unknown)).toBe(unknown)
  })

  it('复用同一 URL 的已加载正文状态，不误用同 ID 的新文件状态', () => {
    const remote: Subtitle = { id: 'remote', label: 'remote.ssa', format: 'ssa', srclang: 'zh-CN', kind: 'subtitles', url: 'https://example.com/remote.ssa' }
    const current = candidate('remote', { url: remote.url, textIntegrity: { kind: 'replacement-characters', count: 1 } })
    expect(resolveSubtitleTextIntegrity(remote, current)).toBe(current.textIntegrity)
    expect(resolveSubtitleTextIntegrity({ ...remote, url: 'https://example.com/changed.ssa' }, current)).toBeUndefined()
    expect(resolveSubtitleTextIntegrity(candidate('remote', { url: remote.url }), current)).toBeUndefined()
  })
})
