// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { useFullscreen } from '../useFullscreen'

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'fullscreenElement')
})

it('进入和退出全屏时保留播放列表状态', async () => {
  const showPlaylist = ref(true)
  let fullscreenElement: Element | null = null
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement })
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: async () => { fullscreenElement = document.documentElement },
  })
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    value: async () => { fullscreenElement = null },
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const ctx = {
    logger: { sub: () => ({ error: vi.fn() }) },
    rootPropsVm: { showPlaylist },
    controls: { lockControlsWithTimeoutUnlock: vi.fn() },
  } as unknown as PlayerContext
  let fullscreen: ReturnType<typeof useFullscreen>
  const app = createApp({ setup: () => {
    fullscreen = useFullscreen(ctx)
    return () => h('div')
  } })
  app.mount(document.createElement('div'))
  try {
    await fullscreen!.toggleFullscreen()
    expect(fullscreenElement).toBe(document.documentElement)
    expect(showPlaylist.value).toBe(true)
    await fullscreen!.toggleFullscreen()
    expect(fullscreenElement).toBeNull()
    expect(showPlaylist.value).toBe(true)
  }
  finally {
    app.unmount()
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen')
    Reflect.deleteProperty(document, 'exitFullscreen')
  }
})
