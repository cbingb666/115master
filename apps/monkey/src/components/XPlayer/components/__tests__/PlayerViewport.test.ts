// @vitest-environment jsdom

import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { PopupHost } from '@115master/ui'
import { fireEvent, getByRole, waitFor, within } from '@testing-library/dom'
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

it('打开视频色彩面板时不显示全部重置提示，悬停后显示，修改后可重置', async () => {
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

  const panel = getByRole(host, 'dialog', { name: '视频色彩' })
  expect(getByRole(panel, 'heading', { name: '视频色彩' }).getAttribute('title')).toBe('视频色彩')
  const closeButton = getByRole(panel, 'button', { name: '关闭视频色彩面板' })
  await waitFor(() => expect(document.activeElement).toBe(closeButton))
  await nextTick()
  const page = within(document.body)
  expect(page.queryByRole('tooltip', { name: '全部重置' })).toBeNull()

  const resetAllButton = getByRole(host, 'button', { name: '全部重置' }) as HTMLButtonElement
  expect(resetAllButton.textContent?.trim()).toBe('')
  expect(resetAllButton.disabled).toBe(false)
  expect(resetAllButton.getAttribute('aria-disabled')).toBe('true')

  fireEvent.mouseEnter(resetAllButton)
  expect(await page.findByRole('tooltip', { name: '全部重置' })).toBeTruthy()

  resetAllButton.click()
  expect(reset).not.toHaveBeenCalled()

  isModified.value = true
  await nextTick()
  expect(resetAllButton.getAttribute('aria-disabled')).toBeNull()

  resetAllButton.click()
  expect(reset).toHaveBeenCalledOnce()
})
