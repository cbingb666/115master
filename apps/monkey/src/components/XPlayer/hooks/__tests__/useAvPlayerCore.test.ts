// @vitest-environment jsdom

import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { EventMitt } from '../../events'
import { xPlayerLogger } from '../../utils/logger'
import { useAvPlayerCore } from '../playerCore/useAvPlayerCore'

const scopes: ReturnType<typeof effectScope>[] = []
const cores: ReturnType<typeof useAvPlayerCore>[] = []
const load = vi.fn<() => Promise<void>>()
const handlers = new Map<string, (value?: number | Error) => void>()
const playerEvents = {
  PLAYING: 'avplayer-playing',
  PAUSED: 'avplayer-paused',
  ENDED: 'avplayer-ended',
  LOADED: 'avplayer-loaded',
  SEEKING: 'avplayer-seeking',
  SEEKED: 'avplayer-seeked',
  TIMEOUT: 'avplayer-timeout',
  TIME: 'avplayer-time',
  ERROR: 'avplayer-error',
}

beforeEach(() => {
  handlers.clear()
  load.mockReset()
  load.mockImplementation(() => new Promise(() => {}))
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:avplayer' }
    static revokeObjectURL() {}
  })
  vi.stubGlobal('AVPlayer', {
    default: class {
      canvas = document.createElement('canvas')
      listeners = {}
      load = load
      constructor(options: { container: HTMLElement }) {
        options.container.append(this.canvas)
      }

      on(event: string, handler: (value?: number | Error) => void) {
        handlers.set(event, handler)
      }

      pause() {}
      async destroy() { this.canvas.remove() }
    },
    Events: playerEvents,
  })
})

afterEach(async () => {
  await Promise.all(cores.splice(0).map(core => core.destroy()))
  scopes.splice(0).forEach(scope => scope.stop())
  document.head.querySelectorAll('script[src="blob:avplayer"]').forEach(script => script.remove())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const eventMitt = new EventMitt()
  const core = scope.run(() => useAvPlayerCore({
    logger: xPlayerLogger,
    rootProps: {},
    eventMitt,
  } as unknown as PlayerContext))!
  cores.push(core)
  const container = document.createElement('div')
  document.body.append(container)
  return { core, container, eventMitt }
}

it('使用外部模块的构造函数和事件初始化播放器并更新播放状态', async () => {
  const { core, container, eventMitt } = setup()
  const onPlaying = vi.fn()
  const onEnded = vi.fn()
  const onError = vi.fn()
  eventMitt.on('playing', onPlaying)
  eventMitt.on('ended', onEnded)
  eventMitt.on('error', onError)
  const pending = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await pending

  expect(core.loadError.value).toBeNull()
  expect(core.getRenderElement()).toBe(container.querySelector('canvas'))
  expect(core.getRenderElement()).not.toBeNull()

  handlers.get(playerEvents.PLAYING)?.()
  expect(core.paused.value).toBe(false)
  expect(onPlaying).toHaveBeenCalledOnce()
  handlers.get(playerEvents.PAUSED)?.()
  expect(core.paused.value).toBe(true)

  handlers.get(playerEvents.PLAYING)?.()
  handlers.get(playerEvents.ENDED)?.()
  expect(onEnded).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ eventMitt }))
  expect(core.paused.value).toBe(true)

  handlers.get(playerEvents.LOADED)?.()
  expect(core.loaded.value).toBe(true)
  expect(core.isLoading.value).toBe(false)
  handlers.get(playerEvents.SEEKING)?.()
  expect(core.isLoading.value).toBe(true)
  handlers.get(playerEvents.SEEKED)?.()
  expect(core.isLoading.value).toBe(false)
  handlers.get(playerEvents.TIME)?.(1250)
  expect(core.currentTime.value).toBe(1.25)

  const error = new Error('视频加载失败')
  handlers.get(playerEvents.ERROR)?.(error)
  expect(core.loadError.value).toBe(error)
  expect(onError).toHaveBeenCalledWith([expect.objectContaining({ eventMitt }), error])
})

it('外部播放器模块加载失败时上报错误', async () => {
  const { core, container, eventMitt } = setup()
  const onError = vi.fn()
  eventMitt.on('error', onError)
  const pending = core.init(container)
  const failure = expect(pending).rejects.toThrow('加载 @libmedia/avplayer 模块失败')
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('error'))
  await failure

  expect(core.getRenderElement()).toBeNull()
  expect(core.loadError.value).toEqual(expect.objectContaining({ message: expect.stringContaining('加载 @libmedia/avplayer 模块失败') }))
  expect(onError).toHaveBeenCalledWith([expect.objectContaining({ eventMitt }), core.loadError.value])
})

it('销毁播放器后迟到的外部解码器加载不得重新创建渲染实例', async () => {
  const { core, container } = setup()

  const pending = core.init(container)
  const script = document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!
  await core.destroy()
  const canceled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  script.dispatchEvent(new Event('load'))
  await canceled

  expect(core.getRenderElement()).toBeNull()
  expect(container.children).toHaveLength(0)
})

it('销毁取消待完成加载并忽略旧播放器事件', async () => {
  const { core, container, eventMitt } = setup()
  const errors = vi.fn()
  eventMitt.on('error', errors)
  const initialized = core.init(container)
  document.head.querySelector<HTMLScriptElement>('script[src="blob:avplayer"]')!.dispatchEvent(new Event('load'))
  await initialized
  const loading = core.load('/pending.mkv', 42, false)
  expect(core.currentTime.value).toBe(42)
  const canceled = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  await core.destroy()
  await canceled
  handlers.get(playerEvents.ERROR)?.(new Error('late'))
  handlers.get(playerEvents.TIME)?.(12000)
  expect(errors).not.toHaveBeenCalled()
  expect(core.currentTime.value).toBe(0)
})
