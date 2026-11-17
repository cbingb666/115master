import type { ProcessedSubtitle, subtitleSource as Source, SubtitleDeps } from '@115master/subtitle-source'

export type { ProcessedSubtitle } from '@115master/subtitle-source'

class SubtitleCat {
  constructor(_deps: SubtitleDeps) {}
  async fetchSubtitle(...[keyword, language, options]: Parameters<Source.SubtitleCat['fetchSubtitle']>): Promise<ProcessedSubtitle[]> {
    options?.signal?.throwIfAborted()
    if (!keyword.trim())
      return []
    const response = await fetch('/mock-assets/demo.srt', { signal: options?.signal })
    return [{ id: 'mock-subtitlecat', title: '本地演示字幕', format: 'srt', raw: await response.blob(), targetLanguage: language, originLanguage: 'zh-CN', downloads: 0, comment: 0 }]
  }
}

class Thunder {
  constructor(_deps: SubtitleDeps) {}
  async fetchSubtitle(...[keyword, options]: Parameters<Source.Thunder['fetchSubtitle']>): ReturnType<Source.Thunder['fetchSubtitle']> {
    options?.signal?.throwIfAborted()
    if (!keyword.trim())
      return []
    const response = await fetch('/mock-assets/demo.srt', { signal: options?.signal })
    return [{ id: 'mock-thunder', title: '本地演示字幕', format: 'srt', raw: await response.blob(), extraName: '本地生成', score: 1 }]
  }
}

export const subtitleSource = { SubtitleCat, Thunder }
