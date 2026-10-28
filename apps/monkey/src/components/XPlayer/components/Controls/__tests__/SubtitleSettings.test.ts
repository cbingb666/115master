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
})

it('文件行通过查看台词进入预览，不切换正在使用的字幕', () => {
  const playing: Subtitle = { id: 'zh', label: '简体中文', format: 'srt', srclang: 'zh', kind: 'subtitles', raw: new Blob(['中文字幕']) }
  const previewed: Subtitle = { id: 'en', label: 'English', format: 'srt', srclang: 'en', kind: 'subtitles', raw: new Blob(['English subtitles']) }
  const current = ref(playing)
  const change = vi.fn()
  const preview = vi.fn()
  const context = {
    rootProps: {},
    subtitles: {
      current,
      pending: ref(null),
      loading: ref(false),
      ready: ref(true),
      hasSubtitles: ref(true),
      loadError: ref(null),
      list: ref([playing, previewed]),
      total: ref(2),
      change,
    },
  } as unknown as PlayerContext
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(SubtitleSettings, { onPreview: preview }) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  const view = host.querySelector<HTMLButtonElement>('button[aria-label="查看 English"]')
  expect(view).not.toBeNull()
  expect(view!.textContent?.trim()).toBe('查看台词')
  expect(view!.disabled).toBe(false)
  expect(host.querySelector('button[aria-label^="下载 "]')).toBeNull()
  view!.click()

  expect(preview).toHaveBeenCalledExactlyOnceWith(previewed, 0)
  expect(change).not.toHaveBeenCalled()
  expect(current.value.id).toBe('zh')
  expect(host.querySelector('button[aria-label="简体中文"]')?.getAttribute('aria-pressed')).toBe('true')
  expect(host.querySelector('button[aria-label="English"]')?.getAttribute('aria-pressed')).toBe('false')
})
