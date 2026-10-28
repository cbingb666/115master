// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { Subtitle } from '../../../types'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import SubtitleSettings from '../SubtitleSettings.vue'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each([
  ['自动匹配中文字幕', 'srt', '自动匹配中文字幕.srt'],
  ['我的字幕.srt', 'srt', '我的字幕.srt'],
  ['English.VTT', 'vtt', 'English.VTT'],
  ['双语字幕.Ass', 'ass', '双语字幕.Ass'],
])('从列表下载 %s 时使用正确文件名', (label, format, filename) => {
  const createObjectURL = vi.fn(() => 'blob:subtitle-download')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  })
  const downloads: { filename: string, href: string }[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ filename: this.download, href: this.href })
  })
  const subtitle: Subtitle = { id: 'download', label, format, srclang: 'zh', kind: 'subtitles', raw: new Blob(['字幕内容']) }
  const context = {
    rootProps: {},
    shortcuts: { getShortcutsTip: () => undefined },
    subtitles: {
      current: ref(null),
      pending: ref(null),
      loading: ref(false),
      ready: ref(true),
      hasSubtitles: ref(true),
      loadError: ref(null),
      list: ref([subtitle]),
      total: ref(1),
    },
  } as unknown as PlayerContext
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(SubtitleSettings) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  const download = [...host.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === `下载 ${label}`)
  expect(download).toBeDefined()
  expect(download!.disabled).toBe(false)
  download!.click()

  expect(downloads).toEqual([{ filename, href: 'blob:subtitle-download' }])
  expect(createObjectURL).toHaveBeenCalledWith(expect.objectContaining({ type: 'text/plain;charset=utf-8' }))
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:subtitle-download')
  expect(document.querySelector('a[download]')).toBeNull()
})
