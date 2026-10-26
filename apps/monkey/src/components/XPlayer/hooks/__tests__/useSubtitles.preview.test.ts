// @vitest-environment jsdom

import type { Subtitle, VideoSource } from '../../types'
import type { PlayerContext } from '../usePlayerProvide'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { PlayerCoreType } from '../playerCore/types'
import { useSubtitles } from '../useSubtitles'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const chinese: Subtitle = { id: 'zh', label: '中文', format: 'srt', srclang: 'zh', kind: 'subtitles', default: true, raw: new Blob(['你好']) }
const english: Subtitle = { id: 'en', label: 'English', format: 'vtt', srclang: 'en', kind: 'subtitles', url: 'https://example.com/en.vtt' }

function setup() {
  const list = ref<Subtitle[]>([])
  const sources = ref<VideoSource[]>([])
  const onSubtitleChange = vi.fn()
  const core = {
    type: PlayerCoreType.AvPlayer,
    currentTime: 42,
    paused: false,
    canplay: true,
    duration: 120,
    loadError: undefined as unknown,
    seek: vi.fn(async (time: number) => { core.currentTime = time }),
    play: vi.fn(async () => { core.paused = false }),
    pause: vi.fn(async () => { core.paused = true }),
  }
  const source = shallowRef<VideoSource | null>(null)
  const logger = { error: vi.fn() }
  const ctx = {
    rootProps: { subtitles: list, sources, subtitlesReady: ref(true), subtitlesLoading: ref(false), onSubtitleChange },
    controls: { wake: vi.fn() },
    playerCore: shallowRef(core),
    source: { current: source },
    logger,
  } as unknown as PlayerContext
  const scope = effectScope()
  scopes.push(scope)
  const subtitles = scope.run(() => useSubtitles(ctx))!
  return { list, sources, subtitles, core, onSubtitleChange, ctx, source, logger, scope }
}

function deferred() {
  let resolve!: () => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function preview(paused = false) {
  const state = setup()
  state.core.paused = paused
  state.list.value = [chinese, english]
  await nextTick()
  state.subtitles.openPreview(english)
  return state
}

describe('字幕预览', () => {
  it('只预览时保留正在使用的字幕、播放状态和进度，明确使用才切换字幕', async () => {
    const { list, subtitles, core, onSubtitleChange } = setup()
    list.value = [chinese, english]
    await nextTick()
    subtitles.openPreview(english)
    expect(subtitles.previewId.value).toBe('en')
    expect(subtitles.previewed.value?.id).toBe('en')
    expect(subtitles.current.value?.id).toBe('zh')
    expect(onSubtitleChange).not.toHaveBeenCalled()
    expect(core.currentTime).toBe(42)
    expect(core.paused).toBe(false)
    expect(core.seek).not.toHaveBeenCalled()
    expect(core.play).not.toHaveBeenCalled()
    expect(core.pause).not.toHaveBeenCalled()

    subtitles.applyPreview('en')
    expect(subtitles.current.value?.id).toBe('en')
    expect(onSubtitleChange).toHaveBeenCalledTimes(1)
    subtitles.applyPreview('en')
    expect(onSubtitleChange).toHaveBeenCalledTimes(1)
    subtitles.closePreview()
    expect(subtitles.previewId.value).toBeNull()
    expect(subtitles.current.value?.id).toBe('en')
  })

  it('字幕列表或视频源更换时清除预览，拒绝应用已经离开的字幕', async () => {
    const { list, sources, subtitles, onSubtitleChange } = setup()
    list.value = [chinese, english]
    await nextTick()
    subtitles.openPreview(english)
    list.value = [chinese]
    await nextTick()
    expect(subtitles.previewed.value).toBeNull()
    subtitles.applyPreview('en')
    expect(onSubtitleChange).not.toHaveBeenCalled()
    subtitles.openPreview(chinese)
    sources.value = [{ name: '下一集', url: '/next.mp4', type: 'auto', extension: 'mp4', quality: 100 }]
    await nextTick()
    expect(subtitles.previewId.value).toBeNull()
  })

  it('读取现有文本或带中止信号请求字幕，并显示网络失败', async () => {
    const { list, subtitles } = setup()
    list.value = [chinese, english]
    const signal = new AbortController().signal
    expect(await subtitles.loadPreview('zh', signal)).toBe(chinese.raw)
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['WEBVTT']) })
    vi.stubGlobal('fetch', fetch)
    expect(await subtitles.loadPreview('en', signal)).toBeInstanceOf(Blob)
    expect(fetch).toHaveBeenCalledWith(english.url, { signal })
    fetch.mockResolvedValueOnce({ ok: false })
    await expect(subtitles.loadPreview('en', signal)).rejects.toThrow('字幕加载失败')
    await expect(subtitles.loadPreview('missing', signal)).rejects.toThrow('字幕不存在')
  })

  it.each([true, false])('跳到台词的毫秒位置并使用预览字幕，保留侧栏和原暂停状态：%s', async (paused) => {
    const { subtitles, core, onSubtitleChange } = await preview(paused)
    await subtitles.seekPreview(15.125)
    expect(core.seek).toHaveBeenCalledWith(15.125)
    expect(core.currentTime).toBe(15.125)
    expect(core.paused).toBe(paused)
    expect(core.play).not.toHaveBeenCalled()
    expect(core.pause).not.toHaveBeenCalled()
    expect(subtitles.current.value?.id).toBe('en')
    expect(subtitles.previewId.value).toBe('en')
    expect(onSubtitleChange).toHaveBeenCalledTimes(1)
    expect(subtitles.previewSeeking.value).toBe(false)
    await subtitles.seekPreview(16)
    expect(onSubtitleChange).toHaveBeenCalledTimes(1)
  })

  it.each([PlayerCoreType.Native, PlayerCoreType.Hls, PlayerCoreType.AvPlayer])('等待字幕跳转期间主动播放，不被暂停恢复覆盖：%s', async (type) => {
    const { subtitles, core } = await preview(true)
    core.type = type
    const pending = deferred()
    core.seek.mockReturnValueOnce(pending.promise)
    const request = subtitles.seekPreview(10)
    await core.play()
    expect(core.paused).toBe(false)
    pending.resolve()
    await request
    expect(core.paused).toBe(false)
    expect(core.pause).not.toHaveBeenCalled()
    expect(subtitles.previewSeeking.value).toBe(false)
  })

  it('只对已准备好的视频和有效秒数跳转，并沿用视频时长范围', async () => {
    const { subtitles, core } = await preview()
    subtitles.closePreview()
    await subtitles.seekPreview(10)
    subtitles.openPreview(english)
    for (const [canplay, duration, time] of [
      [false, 120, 10],
      [true, 0, 10],
      [true, Number.POSITIVE_INFINITY, 10],
      [true, Number.NaN, 10],
      [true, 120, -1],
      [true, 120, Number.NaN],
      [true, 120, Number.POSITIVE_INFINITY],
    ] as const) {
      core.canplay = canplay
      core.duration = duration
      await subtitles.seekPreview(time)
    }
    expect(core.seek).not.toHaveBeenCalled()
    core.canplay = true
    core.duration = 120
    await subtitles.seekPreview(150)
    expect(core.seek).toHaveBeenCalledWith(120)
  })

  it('等待一次跳转结束后再接收后续台词，避免并发跳转被播放器忽略', async () => {
    const { subtitles, core } = await preview()
    const pending = deferred()
    core.seek.mockReturnValueOnce(pending.promise)
    const first = subtitles.seekPreview(10)
    expect(subtitles.previewSeeking.value).toBe(true)
    await subtitles.seekPreview(20)
    expect(core.seek).toHaveBeenCalledTimes(1)
    pending.resolve()
    await first
    expect(subtitles.previewSeeking.value).toBe(false)
    await subtitles.seekPreview(30)
    expect(core.seek).toHaveBeenCalledTimes(2)
    expect(core.currentTime).toBe(30)
  })

  it('跳转失败显示播放器错误并释放等待状态，可以再次跳转', async () => {
    const { subtitles, core, logger } = await preview()
    const error = new Error('seek failed')
    core.seek.mockRejectedValueOnce(error)
    await subtitles.seekPreview(10)
    expect(core.loadError).toBe(error)
    expect(logger.error).toHaveBeenCalledWith('字幕跳转失败:', error)
    expect(subtitles.previewSeeking.value).toBe(false)
    await subtitles.seekPreview(20)
    expect(core.currentTime).toBe(20)
  })

  it.each(['preview', 'source', 'core'] as const)('旧跳转完成后不暂停已经变化的会话：%s', async (change) => {
    const { subtitles, core, ctx, source } = await preview(true)
    const pending = deferred()
    core.seek.mockReturnValueOnce(pending.promise)
    const request = subtitles.seekPreview(10)
    if (change === 'preview') {
      subtitles.closePreview()
      subtitles.openPreview(english)
    }
    else if (change === 'source') {
      source.value = { name: '其他画质', url: '/other.mp4', type: 'auto', extension: 'mp4', quality: 100 }
    }
    else {
      ctx.playerCore.value = { ...core } as unknown as NonNullable<PlayerContext['playerCore']['value']>
      await nextTick()
    }
    pending.resolve()
    await request
    expect(core.pause).not.toHaveBeenCalled()
  })

  it('换片后旧跳转的失败与结束不能覆盖新预览的等待状态或错误', async () => {
    const { subtitles, core, sources, list, ctx, logger } = await preview(true)
    const oldPending = deferred()
    core.seek.mockReturnValueOnce(oldPending.promise)
    const oldRequest = subtitles.seekPreview(10)
    sources.value = [{ name: '下一集', url: '/next.mp4', type: 'auto', extension: 'mp4', quality: 100 }]
    list.value = [english]
    const newPending = deferred()
    const nextCore = { ...core, paused: false, loadError: undefined as unknown, seek: vi.fn(() => newPending.promise), pause: vi.fn() }
    ctx.playerCore.value = nextCore as unknown as NonNullable<PlayerContext['playerCore']['value']>
    await nextTick()
    subtitles.openPreview(english)
    const newRequest = subtitles.seekPreview(20)
    expect(subtitles.previewSeeking.value).toBe(true)
    oldPending.reject(new Error('old seek failed'))
    await oldRequest
    expect(subtitles.previewSeeking.value).toBe(true)
    expect(nextCore.loadError).toBeUndefined()
    expect(logger.error).not.toHaveBeenCalled()
    expect(core.pause).not.toHaveBeenCalled()
    expect(nextCore.pause).not.toHaveBeenCalled()
    expect(subtitles.previewId.value).toBe('en')
    newPending.resolve()
    await newRequest
    expect(subtitles.previewSeeking.value).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)('播放器离开后，未结束的跳转不能再暂停或显示错误：%s', async (outcome) => {
    const { subtitles, core, scope, logger } = await preview(true)
    const pending = deferred()
    core.seek.mockReturnValueOnce(pending.promise)
    const request = subtitles.seekPreview(10)
    expect(subtitles.previewSeeking.value).toBe(true)
    scope.stop()
    expect(subtitles.previewSeeking.value).toBe(false)
    if (outcome === 'resolve')
      pending.resolve()
    else
      pending.reject(new Error('disposed seek failed'))
    await request
    expect(core.pause).not.toHaveBeenCalled()
    expect(core.loadError).toBeUndefined()
    expect(logger.error).not.toHaveBeenCalled()
    expect(subtitles.previewSeeking.value).toBe(false)
  })
})
