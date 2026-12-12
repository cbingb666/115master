// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, reactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import Loading from '../index'

let app: ReturnType<typeof createApp>

afterEach(() => app.unmount())

function mount() {
  const host = document.createElement('div')
  const pip = document.implementation.createHTMLDocument().body
  const overlayHost = shallowRef<HTMLElement | null>(null)
  const core = reactive({
    type: PlayerCoreType.AvPlayer,
    stats: { bandwidth: 2 * 1024 * 1024 },
    isLoading: true,
    manualStart: 'none',
  })
  const recovery = shallowRef<{ kind: 'switching' }>()
  const isVideoPreviewVisible = shallowRef(false)
  app = createApp({ render: () => h(Loading) })
  app.provide(PlayerSymbol, {
    playerCore: shallowRef(core),
    pictureInPicture: { overlayHost },
    source: { recovery },
    progressBar: { isVideoPreviewVisible },
  } as unknown as PlayerContext)
  app.mount(host)
  return { host, pip, overlayHost, core, recovery, isVideoPreviewVisible }
}

it('缓冲提示随画面进入和退出小窗，恢复播放后消失', async () => {
  const { host, pip, overlayHost, core } = mount()
  const buffering = '[role="status"][aria-label="正在缓冲"]'
  expect(host.querySelector(buffering)).not.toBeNull()

  overlayHost.value = pip
  await nextTick()
  expect(host.querySelector(buffering)).toBeNull()
  expect(pip.querySelector(buffering)?.closest('.pointer-events-none')).toBeTruthy()

  core.isLoading = false
  await nextTick()
  expect(pip.querySelector(buffering)).toBeNull()

  core.isLoading = true
  await nextTick()
  expect(pip.querySelector(buffering)).not.toBeNull()
  overlayHost.value = null
  await nextTick()
  expect(pip.querySelector(buffering)).toBeNull()
  expect(host.querySelector(buffering)).not.toBeNull()
})

it('主窗口的进度预览不影响小窗缓冲提示', async () => {
  const { host, pip, overlayHost, isVideoPreviewVisible } = mount()
  isVideoPreviewVisible.value = true
  await nextTick()
  expect(host.querySelector('[role="status"]')).toBeNull()

  overlayHost.value = pip
  await nextTick()
  expect(pip.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('正在缓冲')
  expect(pip.textContent).toContain('2 Mbps')
})

it('等待手动播放时隐藏缓冲提示，切换播放方式时只显示动画', async () => {
  const { pip, overlayHost, core, recovery } = mount()
  overlayHost.value = pip
  core.manualStart = 'ready'
  await nextTick()
  expect(pip.querySelector('[role="status"]')).toBeNull()

  recovery.value = { kind: 'switching' }
  await nextTick()
  expect(pip.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe('正在切换播放方式')
  expect(pip.textContent).not.toContain('Mbps')
})
