// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import { useControls } from '../useControls'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => {
  app?.unmount()
  app = undefined
  vi.useRealTimers()
})

it('阅读字幕时保留播放器操作，关闭预览后恢复自动隐藏', async () => {
  vi.useFakeTimers()
  const previewed = shallowRef<PlayerContext['subtitles']['previewed']['value']>(null)
  const host = document.createElement('div')
  const ctx = {
    refs: { rootRef: shallowRef(null) },
    rootPropsVm: { showPlaylist: ref(false) },
    subtitles: { previewed },
  } as unknown as PlayerContext
  let controls: ReturnType<typeof useControls>
  app = createApp({
    setup() {
      controls = useControls(ctx)
      return () => h('output', controls.visible.value ? '播放器操作可用' : '播放器操作已隐藏')
    },
  })
  app.mount(host)
  previewed.value = { id: 'zh', label: '中文', srclang: 'zh', kind: 'subtitles', format: 'srt', raw: new Blob(['你好']) }
  controls!.wake()
  await vi.advanceTimersByTimeAsync(1100)
  expect(host.textContent).toBe('播放器操作可用')

  previewed.value = null
  await nextTick()
  await vi.advanceTimersByTimeAsync(1100)
  await nextTick()
  expect(host.textContent).toBe('播放器操作已隐藏')
})
