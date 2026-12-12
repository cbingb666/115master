// @vitest-environment jsdom

import type { MediaEvents } from '@115master/player-session'
import type { HlsConfig } from 'hls.js'
import { EventMitt, EVENTS } from '@115master/player-session'
import { Logger } from '@115master/shared'
import Hls from 'hls.js'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useHlsPlayerCore } from '../src/useHlsPlayerCore.js'

vi.mock('hls.js', () => {
  class MockHls {
    static Events = { ERROR: 'error', AUDIO_TRACK_LOADED: 'audioTrackLoaded' }
    static ErrorDetails = { AUDIO_TRACK_LOAD_ERROR: 'audioTrackLoadError', AUDIO_TRACK_LOAD_TIMEOUT: 'audioTrackLoadTimeOut' }
    static instances: MockHls[] = []
    listeners = new Map<string, (event: string, data: unknown) => void>()
    constructor(readonly config: Partial<HlsConfig>) { MockHls.instances.push(this) }
    on(event: string, callback: (event: string, data: unknown) => void) { this.listeners.set(event, callback) }
    off(event: string) { this.listeners.delete(event) }
    loadSource() {}
    attachMedia() {}
    destroy() { this.listeners.get('error')?.('error', { fatal: true, details: 'destroy' }) }
  }
  return { default: MockHls }
})

afterEach(() => vi.restoreAllMocks())

it('hLS 只转发一次致命错误并拒绝加载，销毁时取消新加载且移除监听', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const eventMitt = new EventMitt<MediaEvents>()
  const errors = vi.fn()
  eventMitt.on(EVENTS.ERROR, errors)
  const environment = { events: eventMitt, logger: new Logger('test') }
  const scope = effectScope()
  const core = scope.run(() => useHlsPlayerCore(environment))!
  try {
    await core.init(document.createElement('div'))
    const instances = (Hls as unknown as { instances: (Hls & { listeners: Map<string, (event: string, data: unknown) => void> })[] }).instances
    const hls = instances[instances.length - 1]!
    expect(hls.config).toMatchObject({ maxBufferLength: 15, maxMaxBufferLength: 60, backBufferLength: 15 })
    const handler = hls.listeners.get('error')!
    const emit = (data: unknown) => handler('error', data)
    const loading = core.load('/stream.m3u8', undefined, false)
    const failure = expect(loading).rejects.toThrow('fatal')
    emit({ fatal: false, details: 'retry' })
    expect(errors).not.toHaveBeenCalled()
    const audioError = new Error('audio track unavailable')
    const audioFailure = { fatal: false, details: Hls.ErrorDetails.AUDIO_TRACK_LOAD_ERROR, error: audioError }
    emit({ ...audioFailure, levelRetry: true })
    expect(core.audioWarning.value).toBeUndefined()
    emit(audioFailure)
    expect(core.audioWarning.value).toEqual({ message: '音轨加载失败', cause: audioError })
    expect(errors).not.toHaveBeenCalled()
    expect(core.loadError.value).toBeUndefined()
    hls.listeners.get('audioTrackLoaded')?.('audioTrackLoaded', {})
    expect(core.audioWarning.value).toBeUndefined()
    emit({ fatal: true, details: 'fatal' })
    emit({ fatal: true, details: 'duplicate' })
    await failure
    expect(errors).toHaveBeenCalledOnce()
    const pending = core.load('/next.m3u8', undefined, false)
    const canceled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await core.destroy()
    await canceled
    emit({ fatal: true, details: 'late' })
    expect(hls.listeners.size).toBe(0)
    expect(errors).toHaveBeenCalledOnce()
  }
  finally {
    await core.destroy()
    scope.stop()
  }
})

it('初始化中途销毁不会构造 HLS 内核', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const core = useHlsPlayerCore({ events: new EventMitt<MediaEvents>(), logger: new Logger('test') })
  const instances = (Hls as unknown as { instances: Hls[] }).instances
  const count = instances.length
  const container = document.createElement('div')
  const initialized = expect(core.init(container)).rejects.toMatchObject({ name: 'AbortError' })
  await core.destroy()
  await initialized
  expect(instances).toHaveLength(count)
  expect(container.children).toHaveLength(0)
})
