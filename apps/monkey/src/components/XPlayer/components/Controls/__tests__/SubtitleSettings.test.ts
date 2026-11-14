// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { Subtitle } from '../../../types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import SubtitleSettings from '../SubtitleSettings'

let app: ReturnType<typeof createApp> | undefined
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'LI' ? 68 : 640
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value(this: HTMLElement, options: ScrollToOptions) {
    this.scrollTop = options.top ?? 0
    this.dispatchEvent(new Event('scroll'))
  } })
})
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo
})

it('文件行通过查看台词进入预览，不切换正在使用的字幕', async () => {
  const playing: Subtitle = { id: 'zh', label: '简体中文', format: 'srt', srclang: 'zh', kind: 'subtitles', raw: new Blob(['中文字幕']) }
  const previewed: Subtitle = { id: 'en', label: 'English', format: 'srt', srclang: 'en', kind: 'subtitles', raw: new Blob(['1\n00:00:01,000 --> 00:00:04,000\nEnglish � subtitles']), textIntegrity: { kind: 'replacement-characters', count: 1 } }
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
      unavailableReason: () => null,
      list: ref([playing, previewed]),
      total: ref(2),
      change,
    },
  } as unknown as PlayerContext
  const host = document.createElement('div')
  host.style.overflowY = 'auto'
  document.body.append(host)
  app = createApp({ render: () => h(SubtitleSettings, { onPreview: preview }) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  await vi.waitFor(() => expect(host.querySelector('button[aria-label="查看 English"]')).not.toBeNull())
  const view = host.querySelector<HTMLButtonElement>('button[aria-label="查看 English"]')
  expect(view).not.toBeNull()
  expect(view!.textContent?.trim()).toBe('English')
  expect(view!.title).toBe('English')
  expect(view!.disabled).toBe(false)
  expect(host.textContent).toContain('文字可能损坏')
  expect(host.querySelector('button[aria-label^="下载 "]')).toBeNull()
  view!.click()

  expect(preview).toHaveBeenCalledExactlyOnceWith(previewed, 0)
  expect(change).not.toHaveBeenCalled()
  expect(current.value.id).toBe('zh')
  expect(host.querySelector('button[aria-label="使用 简体中文"]')?.getAttribute('aria-pressed')).toBe('true')
  expect(host.querySelector('button[aria-label="使用 English"]')?.getAttribute('aria-pressed')).toBe('false')
})

it('正在启用的字幕尚未加入文件列表时优先显示准备状态', () => {
  const pending: Subtitle = { id: 'remote', label: '远程字幕', format: 'srt', srclang: 'zh', kind: 'subtitles', url: 'https://example.test/subtitle.srt' }
  const context = {
    rootProps: {},
    subtitles: {
      current: ref(null),
      pending: ref(pending),
      loading: ref(false),
      ready: ref(true),
      hasSubtitles: ref(false),
      loadError: ref(null),
      unavailableReason: () => null,
      list: ref([]),
      total: ref(0),
    },
  } as unknown as PlayerContext
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(SubtitleSettings) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  expect(host.textContent).toContain('正在准备字幕…')
  expect(host.textContent).not.toContain('未找到字幕')
})
