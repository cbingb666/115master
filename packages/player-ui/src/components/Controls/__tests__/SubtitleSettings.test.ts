// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { Subtitle } from '../../../types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { EventMitt } from '../../../events'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import SubtitlePanel from '../../SubtitlePanel'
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
  expect(host.querySelectorAll('[data-ui-skeleton]').length).toBeGreaterThan(0)
})

it('查找字幕期间显示行骨架屏，并在已有部分字幕时追加骨架屏提示，完成后清除骨架屏', async () => {
  const loading = ref(true)
  const ready = ref(false)
  const list = ref<Subtitle[]>([])
  const hasSubtitles = ref(false)
  const total = ref(0)
  const context = {
    rootProps: {},
    subtitles: {
      current: ref(null),
      pending: ref(null),
      loading,
      ready,
      hasSubtitles,
      loadError: ref(null),
      unavailableReason: () => null,
      list,
      total,
      change: vi.fn(),
    },
  } as unknown as PlayerContext
  const host = document.createElement('div')
  host.style.overflowY = 'auto'
  document.body.append(host)
  app = createApp({ render: () => h(SubtitleSettings) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  expect(host.querySelector('[role="status"]')?.textContent).toContain('正在查找字幕…')
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(15)
  expect([...host.querySelectorAll('[data-ui-skeleton]')].every(node => node.getAttribute('aria-hidden') === 'true')).toBe(true)

  list.value = [{ id: 'zh', label: '简体中文', format: 'srt', srclang: 'zh', kind: 'subtitles', raw: new Blob(['字幕']) }]
  hasSubtitles.value = true
  total.value = 1
  await nextTick()

  expect(host.querySelector('[role="status"]')?.textContent).toContain('正在查找更多字幕')
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(6)

  loading.value = false
  ready.value = true
  await nextTick()

  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
})

it('字幕面板加载期间不渲染进度条且不垂直居中空态，无结果时恢复空态居中', async () => {
  const loading = ref(true)
  const ready = ref(false)
  const context = {
    rootProps: {},
    playerCore: ref(null),
    eventMitt: new EventMitt(),
    subtitles: {
      current: ref(null),
      pending: ref(null),
      loading,
      ready,
      hasSubtitles: ref(false),
      previewed: ref(null),
      previewSeeking: ref(false),
      loadError: ref(null),
      importError: ref(null),
      importing: ref(false),
      failedSubtitle: ref(null),
      panelOpen: ref(true),
      unavailableReason: () => null,
      list: ref([]),
      total: ref(0),
      closePanel: vi.fn(),
    },
  } as unknown as PlayerContext
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({ render: () => h(SubtitlePanel) })
  app.provide(PlayerSymbol, context)
  app.mount(host)

  expect(host.querySelector('[data-ui-progress]')).toBeNull()
  expect(host.querySelector('[data-app-subtitle-empty]')).toBeNull()
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(15)

  loading.value = false
  ready.value = true
  await nextTick()

  expect(host.querySelector('[data-ui-progress]')).toBeNull()
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(host.querySelector('[data-app-subtitle-empty]')).not.toBeNull()
})
