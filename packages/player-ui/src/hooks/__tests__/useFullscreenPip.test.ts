// @vitest-environment jsdom

import type { DocumentPictureInPicture } from '@115master/player-features'
import type { PlayerContext } from '../usePlayerProvide'
import { usePictureInPicture } from '@115master/player-features'
import { EventMitt, PlayerCoreType } from '@115master/player-session'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, reactive, ref, shallowRef } from 'vue'
import { useFullscreen } from '../useFullscreen'

const disposers: Array<() => void> = []

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse())
    dispose()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function defineProperty<T extends object>(target: T, key: PropertyKey, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, value })
  disposers.push(() => {
    if (previous)
      Object.defineProperty(target, key, previous)
    else
      Reflect.deleteProperty(target, key)
  })
}

function windowFixture() {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  const pipWindow = iframe.contentWindow!
  const close = vi.spyOn(pipWindow, 'close').mockImplementation(() => {
    pipWindow.dispatchEvent(new Event('pagehide'))
  })
  disposers.push(() => iframe.remove())
  return { pipWindow, close }
}

function setup(type: PlayerCoreType, tag: 'canvas' | 'video', requestWindow?: DocumentPictureInPicture['requestWindow']) {
  const parent = document.createElement('div')
  const host = document.createElement('div')
  const sibling = document.createElement('span')
  const element = document.createElement(tag)
  parent.append(host, sibling)
  host.append(element)
  document.body.append(parent)

  const core = reactive({
    type,
    loaded: true,
    manualStart: 'none' as const,
    paused: true,
    canplay: true,
    isSuspended: false,
    play: vi.fn(async () => {}),
    resumeSuspended: vi.fn(async () => {}),
    videoWidth: 1920,
    videoHeight: 1080,
    getRenderElement: () => element,
  })
  const eventMitt = new EventMitt()
  const ctx = {
    playerCore: shallowRef<typeof core | undefined>(core),
    eventMitt,
    logger: { sub: () => ({ error: vi.fn() }) },
    refs: { playerElementRef: shallowRef(host) },
    rootPropsVm: { showPlaylist: ref(false) },
    controls: { lockControlsWithTimeoutUnlock: vi.fn() },
    transform: { rotate: ref(0) },
  }
  const scope = effectScope()
  disposers.push(() => {
    scope.stop()
    parent.remove()
  })
  const hooks = scope.run(() => {
    const context = ctx as unknown as PlayerContext
    const pageWindow = { documentPictureInPicture: { window: null, requestWindow } } as unknown as Window
    const pip = usePictureInPicture({
      playerCore: ctx.playerCore,
      playerElementRef: ctx.refs.playerElementRef,
      eventMitt,
      hostWindow: pageWindow,
    })
    context.pictureInPicture = pip
    return { pip, fullscreen: useFullscreen(context) }
  })!
  return { ...hooks, parent, host }
}

it('进入全屏会取消尚未返回的画中画请求', async () => {
  const { pipWindow, close } = windowFixture()
  let resolve!: (window: Window) => void
  const request = new Promise<Window>((done) => {
    resolve = done
  })
  const { pip, fullscreen, parent, host } = setup(PlayerCoreType.AvPlayer, 'canvas', () => request)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  const requestFullscreen = vi.fn(async () => {})
  defineProperty(document.documentElement, 'requestFullscreen', requestFullscreen)

  const entering = pip.toggle()
  await fullscreen.toggleFullscreen()
  resolve(pipWindow)
  await entering

  expect(requestFullscreen).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(pip.mode.value).toBeNull()
  expect(parent.firstChild).toBe(host)
})

it('在退出全屏之前立即请求小窗，进入全屏之前同步归还', async () => {
  const { pipWindow } = windowFixture()
  const requestWindow = vi.fn(async () => pipWindow)
  const { pip, host, fullscreen } = setup(PlayerCoreType.Native, 'video', requestWindow)
  defineProperty(document, 'fullscreenElement', document.documentElement)
  const exitFullscreen = vi.fn(async () => defineProperty(document, 'fullscreenElement', null))
  defineProperty(document, 'exitFullscreen', exitFullscreen)
  await pip.toggle()
  expect(requestWindow.mock.invocationCallOrder[0]).toBeLessThan(exitFullscreen.mock.invocationCallOrder[0]!)

  const requestFullscreen = vi.fn(async () => {
    expect(host.ownerDocument).toBe(document)
    expect(pip.mode.value).toBeNull()
  })
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  defineProperty(document.documentElement, 'requestFullscreen', requestFullscreen)
  await fullscreen.toggleFullscreen()
  expect(requestFullscreen).toHaveBeenCalledOnce()
})
