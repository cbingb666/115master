// @vitest-environment jsdom

import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { PopupHost } from '@115master/ui'
import { getByRole } from '@testing-library/dom'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { EventMitt } from '@/components/XPlayer/events'
import { PlayerSymbol } from '@/components/XPlayer/hooks/usePlayerProvide'

vi.mock('../Controls/VideoColorSettings', () => ({
  default: defineComponent({
    name: 'VideoColorSettingsStub',
    setup: () => () => h('div', { 'data-testid': 'video-color-settings-stub' }),
  }),
}))

vi.mock('../SubtitlePanel', () => ({
  default: defineComponent({
    name: 'SubtitlePanelStub',
    setup: () => () => h('div', { 'data-testid': 'subtitle-panel-stub' }),
  }),
}))

const { default: PlayerViewport } = await import('../PlayerViewport')

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
  vi.clearAllMocks()
})

it('视频色彩面板标题右侧展示图标全部重置按钮，未修改时 aria-disabled 且点击不触发重置，修改后点击触发 reset', async () => {
  const isModified = ref(false)
  const reset = vi.fn()
  const closePanel = vi.fn()
  const openPanel = vi.fn()

  const context = {
    subtitles: {
      panelOpen: ref(false),
      closePanel: vi.fn(),
    },
    videoColor: {
      panelOpen: ref(true),
      openPanel,
      closePanel,
      isModified,
      reset,
    },
    eventMitt: new EventMitt(),
    rootProps: {
      sources: ref([]),
    },
    rootPropsVm: {
      showPlaylist: ref(false),
    },
    modal: {
      active: ref(false),
    },
    popupActive: ref(false),
  } as unknown as PlayerContext

  const host = document.createElement('div')
  document.body.appendChild(host)
  app = createApp({
    setup: () => () => h(PopupHost, null, {
      default: () => h(PlayerViewport),
    }),
  })
  app.provide(PlayerSymbol, context)
  app.mount(host)
  await nextTick()

  const resetAllButton = getByRole(host, 'button', { name: '全部重置' }) as HTMLButtonElement
  expect(resetAllButton.textContent?.trim()).toBe('')
  expect(resetAllButton.disabled).toBe(false)
  expect(resetAllButton.getAttribute('aria-disabled')).toBe('true')

  resetAllButton.click()
  expect(reset).not.toHaveBeenCalled()

  isModified.value = true
  await nextTick()
  expect(resetAllButton.getAttribute('aria-disabled')).toBeNull()

  resetAllButton.click()
  expect(reset).toHaveBeenCalledOnce()
})
