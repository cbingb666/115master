// @vitest-environment jsdom

import type { SeekResult, VideoSource } from '@115master/player-session'
import type { Subtitle } from '../../types.js'
import { PlayerCoreType } from '@115master/player-session'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { ssa } from '../../subtitle/__tests__/fixtures/ssa.js'
import { subtitleEncodingFixtures } from '../../subtitle/__tests__/fixtures/subtitles/encoding.js'
import { decodeSubtitleText } from '../../subtitle/encoding.js'
import { assTimeline, ssaTimeline } from '../../subtitle/preview/__tests__/fixtures/ass.js'
import { parseSubtitlePreview } from '../../subtitle/preview/parseSubtitlePreview.js'
import { useSubtitles } from '../useSubtitles.js'

const scopes: ReturnType<typeof effectScope>[] = []
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function raw(text: string | Promise<string>) {
  return typeof text === 'string'
    ? new Blob([text])
    : Object.assign(new Blob(), { arrayBuffer: async () => new TextEncoder().encode(await text).buffer })
}

const chinese: Subtitle = { id: 'zh', label: '中文', format: 'srt', srclang: 'zh', kind: 'subtitles', default: true, raw: raw('1\n00:00:01,000 --> 00:00:10,000\n你好') }
const english: Subtitle = { id: 'en', label: 'English', format: 'vtt', srclang: 'en', kind: 'subtitles', raw: raw('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello') }

function setup(decode = decodeSubtitleText) {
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
    seek: vi.fn(async (time: number): Promise<SeekResult> => {
      core.currentTime = time
      return 'completed'
    }),
    play: vi.fn(async () => { core.paused = false }),
    pause: vi.fn(async () => { core.paused = true }),
  }
  const source = shallowRef<VideoSource | null>(null)
  const logger = { error: vi.fn() }
  const ctx = {
    decodeSubtitleText: decode,
    subtitles: list,
    sources,
    subtitlesReady: ref(true),
    subtitlesLoading: ref(false),
    getSubtitleChange: () => onSubtitleChange,
    wakeControls: vi.fn(),
    playerCore: shallowRef(core),
    getCurrentSource: () => source.value,
    logger,
  }
  const scope = effectScope()
  scopes.push(scope)
  const subtitles = scope.run(() => useSubtitles(ctx))!
  return { list, sources, subtitles, core, onSubtitleChange, ctx, source, logger, scope }
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function preview(paused = false) {
  const state = setup()
  state.core.paused = paused
  state.list.value = [chinese, english]
  await vi.waitFor(() => expect(state.subtitles.current.value?.id).toBe('zh'))
  state.subtitles.openPreview(english)
  return state
}

it.each(subtitleEncodingFixtures)('原始字节回归：直接选择 $file 来源字幕后保留预览和下载字节', async ({ bytes, contentType }) => {
  const { subtitles, list } = await preview()
  const source = new Blob([bytes], { type: contentType })
  const subtitle: Subtitle = { id: 'encoded', label: 'sample.srt', format: 'srt', srclang: 'zh', kind: 'subtitles', raw: source }
  list.value = [...list.value, subtitle]
  const before = await subtitles.loadPreview(subtitle.id, new AbortController().signal)
  expect(new Uint8Array(await before.arrayBuffer())).toEqual(bytes)

  expect(await subtitles.change(subtitle)).toBe(true)
  const selected = subtitles.current.value?.raw
  expect(selected).toBeDefined()
  expect(new Uint8Array(await selected!.arrayBuffer())).toEqual(bytes)
  expect(selected!.type).toBe(contentType)
  const after = await subtitles.loadPreview(subtitle.id, new AbortController().signal)
  expect(new Uint8Array(await after.arrayBuffer())).toEqual(bytes)
})

it.each(subtitleEncodingFixtures)('本地导入 $file 字幕后，播放与预览保留原始文件字节', async ({ bytes, contentType, file, dialogue }) => {
  const { subtitles } = await preview()
  expect(await subtitles.addLocalFile(new File([bytes], file, { type: contentType }))).toBe(true)

  const selected = subtitles.current.value!
  expect(new Uint8Array(await selected.raw!.arrayBuffer())).toEqual(bytes)
  expect(selected.raw!.type).toBe(contentType)
  expect(await decodeSubtitleText(selected.raw!)).toContain(dialogue)
  const downloaded = await subtitles.loadPreview(selected.id, new AbortController().signal)
  expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(bytes)
})

describe('字幕侧栏', () => {
  it('没有字幕也能从入口打开列表，关闭侧栏后可以再次打开', () => {
    const { subtitles } = setup()
    expect(subtitles.panelOpen.value).toBe(false)
    subtitles.openPanel()
    expect(subtitles.panelOpen.value).toBe(true)
    expect(subtitles.previewId.value).toBeNull()
    subtitles.closePanel()
    expect(subtitles.panelOpen.value).toBe(false)
    subtitles.openPanel()
    expect(subtitles.panelOpen.value).toBe(true)
  })

  it('查看有效字幕时打开侧栏，返回列表与关闭侧栏均保留使用中的字幕', async () => {
    const { subtitles } = await preview()
    expect(subtitles.panelOpen.value).toBe(true)
    expect(subtitles.previewId.value).toBe('en')
    subtitles.returnToList()
    expect(subtitles.panelOpen.value).toBe(true)
    expect(subtitles.previewId.value).toBeNull()
    subtitles.openPreview(english)
    subtitles.closePanel()
    expect(subtitles.panelOpen.value).toBe(false)
    expect(subtitles.previewId.value).toBeNull()
    expect(subtitles.current.value?.id).toBe('zh')
    subtitles.openPreview({ ...english, id: 'missing' })
    expect(subtitles.panelOpen.value).toBe(false)
  })

  it('阅读时再次点击入口回到同一侧栏的列表，切换字幕不关闭侧栏', async () => {
    const { subtitles } = await preview()
    subtitles.openPanel()
    expect(subtitles.panelOpen.value).toBe(true)
    expect(subtitles.previewId.value).toBeNull()
    await subtitles.change(english)
    expect(subtitles.current.value?.id).toBe('en')
    expect(subtitles.panelOpen.value).toBe(true)
    await subtitles.change(null)
    expect(subtitles.panelOpen.value).toBe(true)
  })

  it('视频源更换或字幕会话清空时关闭侧栏', async () => {
    const { subtitles, list, sources } = await preview()
    sources.value = [{ name: '下一集', url: '/next.mp4', type: 'auto', extension: 'mp4', quality: 100 }]
    await nextTick()
    expect(subtitles.panelOpen.value).toBe(false)
    expect(subtitles.previewId.value).toBeNull()
    subtitles.openPanel()
    list.value = []
    expect(subtitles.panelOpen.value).toBe(false)
  })

  it('启用失败时只留警告，阅读中的失败保留当前台词', async () => {
    const { subtitles } = await preview()
    subtitles.closePanel()
    await subtitles.change({ ...english, raw: raw('无效字幕') })
    await nextTick()
    expect(subtitles.loadError.value).toBeTruthy()
    expect(subtitles.warning.value?.kind).toBe('load')
    expect(subtitles.panelOpen.value).toBe(false)
    expect(subtitles.previewId.value).toBeNull()
    subtitles.openPreview(english)
    await subtitles.change({ ...english, raw: raw('仍然无效') })
    await nextTick()
    expect(subtitles.panelOpen.value).toBe(true)
    expect(subtitles.previewId.value).toBe('en')
  })

  it('只记录内容不可用的字幕，同一会话切换后仍可查看原因，内容更新后不沿用旧错误', async () => {
    const { subtitles, list } = await preview()
    const invalid = { ...english, raw: raw('无效字幕') }
    expect(await subtitles.change(invalid)).toBe(false)
    expect(subtitles.unavailableReason(invalid)).toContain('没有可显示的内容')
    await subtitles.change(chinese)
    expect(subtitles.unavailableReason(invalid)).toBeTruthy()
    expect(subtitles.unavailableReason({ ...invalid, raw: english.raw })).toBeNull()
    list.value = []
    expect(subtitles.unavailableReason(invalid)).toBeNull()
  })

  it('离开搜索预览时取消正在准备的字幕跳转', async () => {
    const { subtitles, core } = await preview()
    const content = deferred<ArrayBuffer>()
    const blob = raw('1\n00:00:01,000 --> 00:00:02,000\n搜索字幕')
    vi.spyOn(blob, 'arrayBuffer').mockReturnValue(content.promise)
    const item = { ...english, id: 'search-result', raw: blob }
    const active = ref(true)
    const seek = subtitles.seekPreview(1, { subtitle: item, isCurrent: () => active.value })
    active.value = false
    content.resolve(new TextEncoder().encode('1\n00:00:01,000 --> 00:00:02,000\n搜索字幕').buffer)
    await seek
    expect(subtitles.current.value?.id).toBe('zh')
    expect(core.seek).not.toHaveBeenCalled()
    expect(core.play).not.toHaveBeenCalled()
    expect(subtitles.previewSeeking.value).toBe(false)
  })

  it.each([false, true])('关闭侧栏后，在途失败和新选择失败都只留下警告：导入 %s', async (isImport) => {
    const { subtitles } = await preview()
    const content = deferred<ArrayBuffer>()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers(),
      arrayBuffer: () => content.promise,
    }))
    const remote = { ...english, raw: undefined, url: 'https://example.com/late.vtt' }
    const request = isImport ? subtitles.addSubtitle(remote) : subtitles.change(remote)
    subtitles.closePanel()
    content.resolve(new TextEncoder().encode('无效字幕').buffer)
    expect(await request).toBe(false)
    await nextTick()
    expect(subtitles.loadError.value).toBeTruthy()
    expect(subtitles.failedSubtitle.value?.id).toBe('en')
    expect(subtitles.panelOpen.value).toBe(false)
    expect(subtitles.current.value?.id).toBe('zh')

    await subtitles.change({ ...english, raw: raw('再次选择的字幕仍然无效') })
    await nextTick()
    expect(subtitles.warning.value?.kind).toBe('load')
    expect(subtitles.panelOpen.value).toBe(false)
  })

  it('卸载后关闭侧栏和预览', async () => {
    const { subtitles, scope } = await preview()
    scope.stop()
    expect(subtitles.panelOpen.value).toBe(false)
    expect(subtitles.previewId.value).toBeNull()
  })
})

describe('字幕预览', () => {
  it('跳转被取消时不开始播放并结束等待', async () => {
    const { subtitles, core } = await preview(true)
    core.seek.mockResolvedValueOnce('cancelled')
    await subtitles.seekPreview(20)
    expect(core.play).not.toHaveBeenCalled()
    expect(subtitles.previewSeeking.value).toBe(false)
    expect(subtitles.warning.value).toBeUndefined()
  })

  it('只预览时保留正在使用的字幕、播放状态和进度，明确使用才切换字幕', async () => {
    const { list, subtitles, core, onSubtitleChange } = setup()
    list.value = [chinese, english]
    await vi.waitFor(() => expect(subtitles.current.value?.id).toBe('zh'))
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

    await subtitles.applyPreview('en')
    expect(subtitles.current.value?.id).toBe('en')
    expect(onSubtitleChange).toHaveBeenCalledTimes(1)
    await subtitles.applyPreview('en')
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
    await subtitles.applyPreview('en')
    expect(onSubtitleChange).not.toHaveBeenCalled()
    subtitles.openPreview(chinese)
    sources.value = [{ name: '下一集', url: '/next.mp4', type: 'auto', extension: 'mp4', quality: 100 }]
    await nextTick()
    expect(subtitles.previewId.value).toBeNull()
  })

  it('读取现有文本或带中止信号请求字幕，并显示网络失败', async () => {
    const { list, subtitles } = setup()
    const remote = { ...english, raw: undefined, url: 'https://example.com/en.vtt' }
    list.value = [chinese, remote]
    const signal = new AbortController().signal
    expect(await subtitles.loadPreview('zh', signal)).toBe(chinese.raw)
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['WEBVTT']) })
    vi.stubGlobal('fetch', fetch)
    expect(await subtitles.loadPreview('en', signal)).toBeInstanceOf(Blob)
    expect(fetch).toHaveBeenCalledWith(remote.url, { signal })
    fetch.mockResolvedValueOnce({ ok: false })
    await expect(subtitles.loadPreview('en', signal)).rejects.toThrow('字幕加载失败')
    await expect(subtitles.loadPreview('missing', signal)).rejects.toThrow('字幕不存在')
  })

  it.each([true, false])('点击时间轴台词时按顺序启用字幕、跳转到起点并开始播放，初始暂停：%s', async (paused) => {
    const { subtitles, core, onSubtitleChange } = await preview(paused)
    await subtitles.seekPreview(15.125)
    expect(core.seek).toHaveBeenCalledExactlyOnceWith(15.125)
    expect(core.play).toHaveBeenCalledOnce()
    expect(onSubtitleChange.mock.invocationCallOrder[0]).toBeLessThan(core.seek.mock.invocationCallOrder[0]!)
    expect(core.seek.mock.invocationCallOrder[0]).toBeLessThan(core.play.mock.invocationCallOrder[0]!)
    expect(core.currentTime).toBe(15.125)
    expect(core.paused).toBe(false)
    expect(core.pause).not.toHaveBeenCalled()
    expect(subtitles.current.value?.id).toBe('en')
    expect(subtitles.previewId.value).toBe('en')
    expect(onSubtitleChange).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'en' }))
    expect(subtitles.previewSeeking.value).toBe(false)

    core.paused = true
    await subtitles.seekPreview(16)
    expect(onSubtitleChange).toHaveBeenCalledOnce()
    expect(core.seek).toHaveBeenLastCalledWith(16)
    expect(core.play).toHaveBeenCalledTimes(2)
    expect(core.seek.mock.invocationCallOrder[1]).toBeLessThan(core.play.mock.invocationCallOrder[1]!)
    expect(core.paused).toBe(false)
  })

  it('字幕关闭时点击时间轴可启用字幕，并按这份字幕的偏移跳转', async () => {
    const { subtitles, list, core } = setup()
    const shifted = { ...english, delay: 1.5 }
    list.value = [shifted]
    subtitles.openPreview(shifted)
    await subtitles.seekPreview(15.125)
    expect(subtitles.current.value?.id).toBe('en')
    expect(core.seek).toHaveBeenCalledExactlyOnceWith(16.625)
  })

  it('时间轴目标字幕不可用时保留原字幕和进度，并允许重试', async () => {
    const { subtitles, list, core } = await preview()
    const text = deferred<string>()
    list.value = [chinese, { ...english, raw: raw(text.promise) }]
    const request = subtitles.seekPreview(10)
    expect(subtitles.previewSeeking.value).toBe(true)
    expect(core.seek).not.toHaveBeenCalled()
    text.reject(new Error('load failed'))
    await request
    expect(subtitles.current.value?.id).toBe('zh')
    expect(subtitles.failedSubtitle.value?.id).toBe('en')
    expect(subtitles.loadError.value).toBeTruthy()
    expect(core.currentTime).toBe(42)
    expect(core.seek).not.toHaveBeenCalled()
    expect(core.play).not.toHaveBeenCalled()
    expect(subtitles.previewSeeking.value).toBe(false)
    list.value = [chinese, english]
    await subtitles.seekPreview(10)
    expect(subtitles.current.value?.id).toBe('en')
    expect(core.currentTime).toBe(10)
    expect(core.play).toHaveBeenCalledOnce()
  })

  it.each(['close', 'preview', 'source', 'core', 'selection', 'dispose'] as const)('时间轴字幕准备期间%s会取消启用与跳转，忽略迟到结果', async (action) => {
    const { subtitles, list, core, ctx, source, scope } = await preview()
    const text = deferred<string>()
    list.value = [chinese, { ...english, raw: raw(text.promise) }]
    const request = subtitles.seekPreview(10)
    if (action === 'close')
      subtitles.closePreview()
    else if (action === 'preview')
      subtitles.openPreview(chinese)
    else if (action === 'source')
      source.value = { name: '其他画质', url: '/other.mp4', type: 'auto', extension: 'mp4', quality: 100 }
    else if (action === 'core')
      ctx.playerCore.value = { ...core }
    else if (action === 'selection')
      await subtitles.change(chinese)
    else
      scope.stop()
    await nextTick()
    text.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello')
    await request
    expect(core.seek).not.toHaveBeenCalled()
    expect(core.play).not.toHaveBeenCalled()
    expect(subtitles.current.value?.id ?? null).toBe(action === 'dispose' ? null : 'zh')
    expect(subtitles.pending.value).toBeNull()
    expect(subtitles.previewSeeking.value).toBe(false)
    expect(subtitles.loadError.value).toBeNull()
  })

  it('取消字幕准备后可立即跳到另一句，旧读取结束不结算新跳转', async () => {
    const { subtitles, list, core } = await preview()
    const text = deferred<string>()
    list.value = [chinese, { ...english, raw: raw(text.promise) }]
    const older = subtitles.seekPreview(10)
    subtitles.closePreview()
    subtitles.openPreview(chinese)
    const seek = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(seek.promise)
    const latest = subtitles.seekPreview(20)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledExactlyOnceWith(20))
    text.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello')
    await older
    expect(subtitles.previewSeeking.value).toBe(true)
    expect(subtitles.current.value?.id).toBe('zh')
    seek.resolve('completed')
    await latest
    expect(subtitles.previewSeeking.value).toBe(false)
  })

  it('点击当前字幕的时间轴也会取消另一份待启用字幕', async () => {
    const { subtitles, list, core } = await preview()
    const text = deferred<string>()
    const pending = { ...english, raw: raw(text.promise) }
    list.value = [chinese, pending]
    const changing = subtitles.change(pending)
    subtitles.openPreview(chinese)
    await subtitles.seekPreview(20)
    text.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello')
    expect(await changing).toBe(false)
    expect(subtitles.current.value?.id).toBe('zh')
    expect(core.seek).toHaveBeenCalledExactlyOnceWith(20)
    expect(subtitles.pending.value).toBeNull()
  })

  it.each([PlayerCoreType.Native, PlayerCoreType.Hls, PlayerCoreType.AvPlayer])('等待字幕跳转期间主动播放，不被暂停恢复覆盖：%s', async (type) => {
    const { subtitles, core } = await preview(true)
    core.type = type
    const pending = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(pending.promise)
    const request = subtitles.seekPreview(10)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledOnce())
    await core.play()
    expect(core.paused).toBe(false)
    pending.resolve('completed')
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

  it('查找结果增量到达不会丢失正在进行的跳转错误', async () => {
    const { subtitles, core, list } = await preview()
    const pending = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(pending.promise)
    const request = subtitles.seekPreview(10)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledOnce())
    list.value = [...list.value, { ...english, id: 'extra' }]
    await nextTick()
    const error = new Error('seek failed')
    pending.reject(error)
    await request
    expect(core.loadError).toBeUndefined()
    expect(subtitles.warning.value).toEqual({ kind: 'seek', message: '无法从这句字幕开始播放', cause: error })
    expect(subtitles.previewId.value).toBe('en')
  })

  it('等待一次跳转结束后再接收后续台词，避免并发跳转被播放器忽略', async () => {
    const { subtitles, core } = await preview()
    const pending = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(pending.promise)
    const first = subtitles.seekPreview(10)
    expect(subtitles.previewSeeking.value).toBe(true)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledOnce())
    await subtitles.seekPreview(20)
    expect(core.seek).toHaveBeenCalledTimes(1)
    pending.resolve('completed')
    await first
    expect(subtitles.previewSeeking.value).toBe(false)
    await subtitles.seekPreview(30)
    expect(core.seek).toHaveBeenCalledTimes(2)
    expect(core.currentTime).toBe(30)
  })

  it('跳转失败留下字幕警告并释放等待状态，可以再次跳转', async () => {
    const { subtitles, core, logger } = await preview()
    const error = new Error('seek failed')
    core.seek.mockRejectedValueOnce(error)
    await subtitles.seekPreview(10)
    expect(core.loadError).toBeUndefined()
    expect(core.play).not.toHaveBeenCalled()
    expect(subtitles.warning.value?.cause).toBe(error)
    expect(logger.error).toHaveBeenCalledWith('字幕时间轴播放失败')
    expect(subtitles.previewSeeking.value).toBe(false)
    await subtitles.seekPreview(20)
    expect(core.currentTime).toBe(20)
    expect(core.play).toHaveBeenCalledOnce()
    expect(subtitles.warning.value).toBeUndefined()
  })

  it.each(['preview', 'source', 'core', 'search', 'selection'] as const)('旧跳转完成后不播放已经变化的会话：%s', async (change) => {
    const { subtitles, core, ctx, source } = await preview(true)
    const pending = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(pending.promise)
    const active = ref(true)
    const request = change === 'search'
      ? subtitles.seekPreview(10, { subtitle: { ...english, id: 'search-stale' }, isCurrent: () => active.value })
      : subtitles.seekPreview(10)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledOnce())
    if (change === 'preview') {
      subtitles.closePreview()
      subtitles.openPreview(english)
    }
    else if (change === 'source') {
      source.value = { name: '其他画质', url: '/other.mp4', type: 'auto', extension: 'mp4', quality: 100 }
    }
    else if (change === 'search') {
      active.value = false
    }
    else if (change === 'selection') {
      await subtitles.change(chinese)
    }
    else {
      ctx.playerCore.value = { ...core, play: vi.fn(async () => {}) }
      await nextTick()
    }
    pending.resolve('completed')
    await request
    expect(core.play).not.toHaveBeenCalled()
    expect(core.pause).not.toHaveBeenCalled()
    expect(core.paused).toBe(true)
  })

  it('换片后旧跳转的失败与结束不能覆盖新预览的等待状态或错误', async () => {
    const { subtitles, core, sources, list, ctx, logger } = await preview(true)
    const oldPending = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(oldPending.promise)
    const oldRequest = subtitles.seekPreview(10)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledOnce())
    sources.value = [{ name: '下一集', url: '/next.mp4', type: 'auto', extension: 'mp4', quality: 100 }]
    list.value = [english]
    const newPending = deferred<SeekResult>()
    const nextCore = {
      ...core,
      paused: true,
      loadError: undefined as unknown,
      seek: vi.fn(() => newPending.promise),
      play: vi.fn(async () => {
        nextCore.paused = false
      }),
      pause: vi.fn(),
    }
    ctx.playerCore.value = nextCore
    await nextTick()
    subtitles.openPreview(english)
    const newRequest = subtitles.seekPreview(20)
    expect(subtitles.previewSeeking.value).toBe(true)
    await vi.waitFor(() => expect(nextCore.seek).toHaveBeenCalledOnce())
    oldPending.reject(new Error('old seek failed'))
    await oldRequest
    expect(subtitles.previewSeeking.value).toBe(true)
    expect(nextCore.loadError).toBeUndefined()
    expect(subtitles.warning.value).toBeUndefined()
    expect(logger.error).not.toHaveBeenCalled()
    expect(core.play).not.toHaveBeenCalled()
    expect(core.pause).not.toHaveBeenCalled()
    expect(nextCore.pause).not.toHaveBeenCalled()
    expect(subtitles.previewId.value).toBe('en')
    newPending.resolve('completed')
    await newRequest
    expect(nextCore.play).toHaveBeenCalledOnce()
    expect(nextCore.paused).toBe(false)
    expect(subtitles.previewSeeking.value).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)('播放器离开后，未结束的跳转不能再播放或显示错误：%s', async (outcome) => {
    const { subtitles, core, scope, logger } = await preview(true)
    const pending = deferred<SeekResult>()
    core.seek.mockReturnValueOnce(pending.promise)
    const request = subtitles.seekPreview(10)
    expect(subtitles.previewSeeking.value).toBe(true)
    await vi.waitFor(() => expect(core.seek).toHaveBeenCalledOnce())
    scope.stop()
    expect(subtitles.previewSeeking.value).toBe(false)
    if (outcome === 'resolve')
      pending.resolve('completed')
    else
      pending.reject(new Error('disposed seek failed'))
    await request
    expect(core.play).not.toHaveBeenCalled()
    expect(core.pause).not.toHaveBeenCalled()
    expect(core.paused).toBe(true)
    expect(core.loadError).toBeUndefined()
    expect(logger.error).not.toHaveBeenCalled()
    expect(subtitles.previewSeeking.value).toBe(false)
  })
})

describe('字幕选择与恢复', () => {
  it('读取完成前保留当前字幕，成功后才保存选择', async () => {
    const { subtitles, list, onSubtitleChange } = await preview()
    const content = deferred<string>()
    const next = { ...english, raw: raw(content.promise) }
    list.value = [chinese, next]
    await nextTick()
    const request = subtitles.change(next)
    expect(subtitles.pending.value?.id).toBe('en')
    expect(subtitles.current.value?.id).toBe('zh')
    expect(onSubtitleChange).not.toHaveBeenCalled()
    content.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello')
    expect(await request).toBe(true)
    expect(subtitles.pending.value).toBeNull()
    expect(subtitles.current.value?.id).toBe('en')
    expect(onSubtitleChange).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['unsupported', 'plain text'],
    ['srt', '没有时间轴的文本'],
    ['vtt', 'WEBVTT'],
    ['ass', '[Script Info]\nScriptType: v4.00+'],
    ['ssa', '[Script Info]\nScriptType: V4.00'],
  ])('拒绝无法显示的 %s 字幕并保留原字幕', async (format, content) => {
    const { subtitles, onSubtitleChange } = await preview()
    const invalid = { ...english, format, raw: raw(content) }
    expect(await subtitles.change(invalid)).toBe(false)
    expect(subtitles.current.value?.id).toBe('zh')
    expect(subtitles.failedSubtitle.value?.id).toBe('en')
    expect(subtitles.loadError.value).toBeTruthy()
    expect(subtitles.pending.value).toBeNull()
    expect(onSubtitleChange).not.toHaveBeenCalled()
  })

  it('接受包含有效台词且字段声明有空格的 ASS 字幕', async () => {
    const { subtitles } = await preview()
    const ass = {
      ...english,
      format: 'ASS',
      raw: raw('[Script Info]\nScriptType: v4.00+\n[Events]\n  Format : Layer, Start, End, Style, Text\n  Dialogue : 0,0:00:01.00,0:00:04.00,Default,你好'),
    }
    expect(await subtitles.change(ass)).toBe(true)
    expect(subtitles.current.value?.format).toBe('ass')
  })

  it.each([ssa, ssa.replace(/^Format: Marked.*\n/m, '')])('启用 SSA 并保留原始格式和预览内容 %#', async (content) => {
    const { subtitles, list } = await preview()
    const track = { ...english, format: ' SSA ', raw: raw(content) }
    list.value = [chinese, track]
    expect(await subtitles.change(track)).toBe(true)
    expect(subtitles.current.value?.format).toBe('ssa')
    expect(await (await subtitles.loadPreview('en', new AbortController().signal)).text()).toBe(content)
  })

  it('请求失败后可以重试原目标，不会保存失败选择', async () => {
    const { subtitles, onSubtitleChange } = await preview()
    const remote = { ...english, raw: undefined, url: 'https://example.com/en.vtt' }
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello'))
    vi.stubGlobal('fetch', fetch)
    expect(await subtitles.change(remote)).toBe(false)
    expect(subtitles.current.value?.id).toBe('zh')
    expect(onSubtitleChange).not.toHaveBeenCalled()
    expect(await subtitles.retryChange()).toBe(true)
    expect(subtitles.current.value?.id).toBe('en')
    expect(subtitles.failedSubtitle.value).toBeNull()
    expect(subtitles.loadError.value).toBeNull()
  })

  it('列表陆续更新时保留手动关闭和正在查看的字幕', async () => {
    const { subtitles, list } = await preview()
    await subtitles.change(null)
    list.value = [...list.value, { ...chinese, id: 'extra', default: false }]
    await nextTick()
    expect(subtitles.current.value).toBeNull()
    expect(subtitles.previewId.value).toBe('en')
  })

  it('列表陆续更新时保留手动选择，历史字幕稍后到达也不覆盖', async () => {
    const { subtitles, list } = setup()
    list.value = [english]
    await nextTick()
    await subtitles.change(english)
    list.value = [chinese, english]
    await nextTick()
    expect(subtitles.current.value?.id).toBe('en')
  })

  it('未手动选择时恢复稍后到达的历史字幕', async () => {
    const { subtitles, list } = setup()
    list.value = [english]
    await nextTick()
    expect(subtitles.current.value).toBeNull()
    list.value = [chinese, english]
    await vi.waitFor(() => expect(subtitles.current.value?.id).toBe('zh'))
  })

  it('清空换片后不能恢复上一部的字幕，旧的加载结果也不能回写', async () => {
    const { subtitles, list } = await preview()
    const content = deferred<string>()
    const request = subtitles.change({ ...english, raw: raw(content.promise) })
    list.value = []
    await nextTick()
    expect(subtitles.current.value).toBeNull()
    expect(subtitles.pending.value).toBeNull()
    list.value = [{ ...chinese, id: 'next-video', default: false }]
    await nextTick()
    await subtitles.toggleEnabled()
    expect(subtitles.current.value?.id).toBe('next-video')
    content.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\n旧字幕')
    expect(await request).toBe(false)
    expect(subtitles.current.value?.id).toBe('next-video')
  })

  it('关闭后旧请求失败不显示错误', async () => {
    const { subtitles } = await preview()
    const content = deferred<string>()
    const request = subtitles.change({ ...english, raw: raw(content.promise) })
    await subtitles.change(null)
    content.reject(new Error('old failure'))
    expect(await request).toBe(false)
    expect(subtitles.current.value).toBeNull()
    expect(subtitles.loadError.value).toBeNull()
  })

  it.each(['成功', '失败'] as const)('从关闭状态再次切换字幕开关会取消待启用字幕，忽略迟到的%s', async (outcome) => {
    const { subtitles, list, onSubtitleChange, logger } = setup()
    const content = deferred<string>()
    list.value = [{ ...english, raw: raw(content.promise) }]

    const enabling = subtitles.toggleEnabled()
    expect(subtitles.current.value).toBeNull()
    expect(subtitles.pending.value?.id).toBe('en')
    const disabling = subtitles.toggleEnabled()
    if (outcome === '成功')
      content.resolve('WEBVTT\n\n00:00:01.000 --> 00:00:10.000\nHello')
    else
      content.reject(new Error('late failure'))
    await Promise.all([enabling, disabling])
    await nextTick()

    expect(subtitles.current.value).toBeNull()
    expect(subtitles.pending.value).toBeNull()
    expect(subtitles.failedSubtitle.value).toBeNull()
    expect(subtitles.loadError.value).toBeNull()
    expect(subtitles.importError.value).toBeNull()
    expect(subtitles.panelOpen.value).toBe(false)
    expect(logger.error).not.toHaveBeenCalled()
    expect(onSubtitleChange).toHaveBeenCalledExactlyOnceWith(null)

    list.value = [english]
    expect(await subtitles.toggleEnabled()).toBe(true)
    expect(subtitles.current.value?.id).toBe('en')
    expect(onSubtitleChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'en' }))
  })

  it('后台渲染失败时恢复上一份字幕，保留警告但不打开侧栏', async () => {
    const { subtitles, core } = await preview()
    await subtitles.change(english)
    subtitles.closePanel()
    const error = new Error('render failure')
    subtitles.reportRenderError('en', error)
    await nextTick()
    expect(subtitles.current.value?.id).toBe('zh')
    expect(subtitles.failedSubtitle.value?.id).toBe('en')
    expect(subtitles.loadError.value).toBeTruthy()
    expect(subtitles.warning.value?.cause).toBe(error)
    expect(subtitles.panelOpen.value).toBe(false)
    expect(core.loadError).toBeUndefined()
    await subtitles.change(null)
    subtitles.reportRenderError('en', new Error('old render failure'))
    expect(subtitles.current.value).toBeNull()
    expect(subtitles.loadError.value).toBeNull()
    expect(subtitles.warning.value).toBeUndefined()
  })

  it('返回列表与关闭预览分别操作，均不改变使用中的字幕', async () => {
    const { subtitles } = await preview()
    subtitles.closePreview()
    expect(subtitles.panelOpen.value).toBe(true)
    subtitles.openPreview(english)
    subtitles.returnToList()
    expect(subtitles.previewId.value).toBeNull()
    expect(subtitles.current.value?.id).toBe('zh')
  })
})

describe('字幕时间', () => {
  it('按字幕恢复和保存偏移，切换后分别保留', async () => {
    const { subtitles, list, onSubtitleChange } = setup()
    list.value = [{ ...chinese, delay: 1.5 }, english]
    await vi.waitFor(() => expect(subtitles.current.value?.id).toBe('zh'))
    expect(subtitles.delay.value).toBe(1.5)
    subtitles.adjustDelay(0.5)
    expect(subtitles.delay.value).toBe(2)
    expect(onSubtitleChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'zh', delay: 2 }))
    await subtitles.change(english)
    expect(subtitles.delay.value).toBe(0)
    subtitles.adjustDelay(-0.5)
    await subtitles.change(chinese)
    expect(subtitles.delay.value).toBe(2)
    expect(subtitles.getDelay('en')).toBe(-0.5)
    subtitles.resetDelay()
    expect(subtitles.delay.value).toBe(0)
    expect(subtitles.getDelay('en')).toBe(-0.5)
  })

  it('偏移限制为半秒步进和正负十秒，忽略无效值和关闭状态', async () => {
    const { subtitles, onSubtitleChange } = await preview()
    subtitles.adjustDelay(100)
    expect(subtitles.delay.value).toBe(10)
    subtitles.adjustDelay(-100)
    expect(subtitles.delay.value).toBe(-10)
    subtitles.adjustDelay(Number.NaN)
    expect(subtitles.delay.value).toBe(-10)
    subtitles.resetDelay()
    subtitles.adjustDelay(0.6)
    expect(subtitles.delay.value).toBe(0.5)
    await subtitles.change(null)
    onSubtitleChange.mockClear()
    subtitles.adjustDelay(0.5)
    subtitles.resetDelay()
    expect(subtitles.delay.value).toBe(0)
    expect(onSubtitleChange).not.toHaveBeenCalled()
  })

  it('时间轴跳转切换字幕并使用各自保存的偏移', async () => {
    const { subtitles, core } = await preview()
    await subtitles.change(english)
    subtitles.adjustDelay(1)
    await subtitles.change(chinese)
    subtitles.adjustDelay(-0.5)
    subtitles.openPreview(english)
    await subtitles.seekPreview(10)
    expect(core.seek).toHaveBeenLastCalledWith(11)
    expect(subtitles.current.value?.id).toBe('en')
    expect(subtitles.delay.value).toBe(1)
    expect(subtitles.getDelay('zh')).toBe(-0.5)
    subtitles.openPreview(chinese)
    await subtitles.seekPreview(0)
    expect(core.seek).toHaveBeenLastCalledWith(0)
  })

  it('换片后清除偏移，非法的历史值不进入当前时间', async () => {
    const { subtitles, list } = await preview()
    subtitles.adjustDelay(2)
    list.value = []
    list.value = [{ ...chinese, delay: Number.NaN }]
    await vi.waitFor(() => expect(subtitles.current.value?.id).toBe('zh'))
    expect(subtitles.delay.value).toBe(0)
    expect(subtitles.getDelay('missing')).toBe(0)
  })
})

const localSrt = '1\n00:00:01,000 --> 00:00:10,000\n本地字幕'
function localSubtitle(id: string, content = localSrt): Subtitle {
  return { id, label: `${id}.srt`, format: 'srt', kind: 'subtitles', srclang: '', source: '本地', raw: new Blob([content]) }
}

describe('手动添加字幕', () => {
  it('在自动查找完成前添加字幕，后续来源结果保留手动条目及选择', async () => {
    const { subtitles, list } = setup()
    expect(await subtitles.addSubtitle(localSubtitle('local'))).toBe(true)
    expect(subtitles.list.value.map(item => item.id)).toEqual(['local'])
    expect(subtitles.current.value?.id).toBe('local')
    list.value = [chinese, english]
    expect(subtitles.list.value.map(item => item.id)).toEqual(expect.arrayContaining(['zh', 'en', 'local']))
    expect(subtitles.current.value?.id).toBe('local')
    subtitles.openPreview(subtitles.current.value!)
    expect(await subtitles.loadPreview('local', new AbortController().signal)).toBeInstanceOf(Blob)
    expect(subtitles.previewId.value).toBe('local')
    await subtitles.change(null)
    await subtitles.toggleEnabled()
    expect(subtitles.current.value?.id).toBe('local')
  })

  it('导入尚未完成时到达的新来源不会取消导入', async () => {
    const { subtitles, list } = setup()
    const content = deferred<ArrayBuffer>()
    const request = subtitles.addSubtitle({ ...localSubtitle('local'), raw: Object.assign(new Blob(), { arrayBuffer: () => content.promise }) })
    list.value = [chinese, english]
    expect(subtitles.importing.value).toBe(true)
    content.resolve(new TextEncoder().encode(localSrt).buffer)
    expect(await request).toBe(true)
    expect(subtitles.current.value?.id).toBe('local')
    expect(subtitles.list.value).toHaveLength(3)
  })

  it('手动字幕渲染失败可回到上一份手动字幕，失败条目可重试添加', async () => {
    const { subtitles } = setup()
    await subtitles.addSubtitle(localSubtitle('first'))
    await subtitles.addSubtitle(localSubtitle('second'))
    subtitles.reportRenderError('second', new Error('render failed'))
    expect(subtitles.current.value?.id).toBe('first')
    expect(subtitles.list.value.map(item => item.id)).toEqual(['first'])
    expect(subtitles.failedSubtitle.value?.id).toBe('second')
    expect(await subtitles.retryChange()).toBe(true)
    expect(subtitles.current.value?.id).toBe('second')
    expect(subtitles.list.value).toHaveLength(2)
  })

  it('添加无效字幕失败不替换当前字幕且不留下无效条目', async () => {
    const { subtitles } = await preview()
    expect(await subtitles.addSubtitle(localSubtitle('invalid', '无时间轴'))).toBe(false)
    expect(subtitles.current.value?.id).toBe('zh')
    expect(subtitles.list.value.some(item => item.id === 'invalid')).toBe(false)
    expect(subtitles.importError.value).toBeTruthy()
    expect(subtitles.importing.value).toBe(false)
  })

  it('同一条目重复添加不会重复出现在列表中', async () => {
    const { subtitles } = await preview()
    await subtitles.addSubtitle(localSubtitle('local'))
    await subtitles.change(chinese)
    await subtitles.addSubtitle(localSubtitle('local'))
    expect(subtitles.list.value.filter(item => item.id === 'local')).toHaveLength(1)
    expect(subtitles.current.value?.id).toBe('local')
  })

  it('重新导入相同 ID 时校验并使用更新后的内容', async () => {
    const { subtitles } = await preview()
    await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '原字幕')))
    expect(await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '更新字幕')))).toBe(true)
    expect(await subtitles.current.value?.raw?.text()).toContain('更新字幕')
    expect(subtitles.list.value.filter(item => item.id === 'cloud-file')).toHaveLength(1)
  })

  it('重新导入同 ID 的损坏内容时保留当前可用版本', async () => {
    const { subtitles } = await preview()
    await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '原字幕')))
    expect(await subtitles.addSubtitle(localSubtitle('cloud-file', '无效内容'))).toBe(false)
    expect(await subtitles.current.value?.raw?.text()).toContain('原字幕')
    expect(await subtitles.list.value.find(item => item.id === 'cloud-file')?.raw?.text()).toContain('原字幕')
    expect(subtitles.importError.value).toBeTruthy()
  })

  it('同 ID 手动字幕的新版本渲染失败时回退原版本，并能重试新版本', async () => {
    const { subtitles } = setup()
    await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '原字幕')))
    await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '更新字幕')))
    subtitles.reportRenderError('cloud-file', new Error('render failed'))
    expect(await subtitles.current.value?.raw?.text()).toContain('原字幕')
    expect(await subtitles.list.value[0]?.raw?.text()).toContain('原字幕')
    expect(await subtitles.failedSubtitle.value?.raw?.text()).toContain('更新字幕')
    expect(await subtitles.retryChange()).toBe(true)
    expect(await subtitles.current.value?.raw?.text()).toContain('更新字幕')
  })

  it('正在使用的来源字幕被同 ID 导入覆盖后，渲染失败仍保留已读取的原内容', async () => {
    const { subtitles, list } = setup()
    const original = { ...localSubtitle('cloud-file'), raw: undefined, url: 'https://example.com/original.srt' }
    list.value = [original]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(localSrt.replace('本地字幕', '原字幕'))))
    await subtitles.change(original)
    await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '更新字幕')))

    subtitles.reportRenderError('cloud-file', new Error('render failed'))

    expect(await subtitles.current.value?.raw?.text()).toContain('原字幕')
    expect(await subtitles.list.value.find(item => item.id === 'cloud-file')?.raw?.text()).toContain('原字幕')
  })

  it.each([
    ['自动', '选择旧版本'],
    ['自动', '重试新版本'],
    ['手动', '选择旧版本'],
    ['手动', '重试新版本'],
  ] as const)('当前使用%s字幕时重新导入同 ID 字幕渲染失败后保留旧版本，并能%s', async (source, action) => {
    const { subtitles, list, onSubtitleChange } = setup()
    const playing = source === '自动' ? english : localSubtitle('playing')
    if (source === '自动')
      list.value = [playing]
    await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '原字幕')))
    if (source === '自动')
      await subtitles.change(playing)
    else
      await subtitles.addSubtitle(playing)
    expect(await subtitles.addSubtitle(localSubtitle('cloud-file', localSrt.replace('本地字幕', '更新字幕')))).toBe(true)
    expect(await subtitles.current.value?.raw?.text()).toContain('更新字幕')

    subtitles.reportRenderError('cloud-file', new Error('render failed'))

    const restored = subtitles.list.value.find(item => item.id === 'cloud-file')
    expect(await restored?.raw?.text()).toContain('原字幕')
    expect(subtitles.list.value.filter(item => item.id === 'cloud-file')).toHaveLength(1)
    expect(subtitles.current.value?.id).toBe(playing.id)
    expect(onSubtitleChange).toHaveBeenLastCalledWith(expect.objectContaining({ id: playing.id }))
    expect(await subtitles.failedSubtitle.value?.raw?.text()).toContain('更新字幕')

    if (action === '选择旧版本') {
      expect(await subtitles.change(restored!)).toBe(true)
      expect(await subtitles.current.value?.raw?.text()).toContain('原字幕')
    }
    else {
      expect(await subtitles.retryChange()).toBe(true)
      expect(await subtitles.current.value?.raw?.text()).toContain('更新字幕')
      expect(await subtitles.list.value.find(item => item.id === 'cloud-file')?.raw?.text()).toContain('更新字幕')
    }
    expect(subtitles.current.value?.id).toBe('cloud-file')
    expect(subtitles.list.value.filter(item => item.id === 'cloud-file')).toHaveLength(1)
  })

  it('导入大写扩展名的 SSA 本地文件', async () => {
    const { subtitles } = setup()
    expect(await subtitles.addLocalFile(new File([ssa], '字幕.SSA'))).toBe(true)
    expect(subtitles.current.value).toMatchObject({ label: '字幕.SSA', source: '本地', format: 'ssa' })
  })

  it('本地文件名称和来源可识别，相同文件重复导入不重复添加', async () => {
    const { subtitles } = await preview()
    const file = new File([localSrt], '影片.zh-CN.SRT', { lastModified: 100 })
    expect(await subtitles.addLocalFile(file)).toBe(true)
    const id = subtitles.current.value!.id
    expect(subtitles.current.value).toMatchObject({ label: file.name, source: '本地', format: 'srt' })
    await subtitles.change(chinese)
    expect(await subtitles.addLocalFile(new File([localSrt], file.name, { lastModified: 200 }))).toBe(true)
    expect(subtitles.current.value?.id).toBe(id)
    expect(subtitles.list.value.filter(item => item.source === '本地')).toHaveLength(1)
  })

  it('文件同名且同大小但内容改变时保留为不同字幕', async () => {
    const { subtitles } = await preview()
    await subtitles.addLocalFile(new File([localSrt], '字幕.srt', { lastModified: 100 }))
    const first = subtitles.current.value!.id
    await subtitles.addLocalFile(new File([localSrt.replace('本地字幕', '另一字幕')], '字幕.srt', { lastModified: 100 }))
    expect(subtitles.current.value?.id).not.toBe(first)
    expect(subtitles.list.value.filter(item => item.source === '本地')).toHaveLength(2)
  })

  it.each([
    ['字幕.txt', 'type'],
    ['字幕.srt', 'size'],
  ] as const)('拒绝不支持或超过五 MiB 的本地文件：%s/%s', async (name, reason) => {
    const { subtitles } = await preview()
    const file = new File([localSrt], name)
    if (reason === 'size')
      Object.defineProperty(file, 'size', { value: 5 * 1024 * 1024 + 1 })
    expect(await subtitles.addLocalFile(file)).toBe(false)
    expect(subtitles.importError.value).toMatch(reason === 'type' ? /SRT.*VTT.*ASS/ : /5 MB/)
    expect(subtitles.current.value?.id).toBe('zh')
    expect(subtitles.list.value).toHaveLength(2)
  })

  it('本地导入按文件编码转换为可显示的中文', async () => {
    const { subtitles } = await preview()
    const bytes = new Uint8Array([...new TextEncoder().encode('1\n00:00:01,000 --> 00:00:04,000\n'), 0xA4, 0xA4, 0xA4, 0xE5])
    const file = new File([bytes], '繁体.srt', { type: 'text/plain; charset=big5' })
    expect(await subtitles.addLocalFile(file)).toBe(true)
    expect(new Uint8Array(await subtitles.current.value!.raw!.arrayBuffer())).toEqual(bytes)
    expect(await decodeSubtitleText(subtitles.current.value!.raw!)).toContain('中文')
  })

  it('导入过程中保留旧字幕，随后选择其他字幕会取消本次导入', async () => {
    const { subtitles } = await preview()
    const content = deferred<ArrayBuffer>()
    const file = Object.assign(new File([], '延迟.srt'), { arrayBuffer: () => content.promise })
    const request = subtitles.addLocalFile(file)
    expect(subtitles.importing.value).toBe(true)
    expect(subtitles.current.value?.id).toBe('zh')
    await subtitles.change(english)
    content.resolve(new TextEncoder().encode(localSrt).buffer)
    expect(await request).toBe(false)
    expect(subtitles.current.value?.id).toBe('en')
    expect(subtitles.list.value).toHaveLength(2)
    expect(subtitles.importError.value).toBeNull()
  })

  it('新的本地导入完成后，旧的读取不能覆盖它', async () => {
    const { subtitles } = await preview()
    const content = deferred<ArrayBuffer>()
    const older = subtitles.addLocalFile(Object.assign(new File([], '旧.srt'), { arrayBuffer: () => content.promise }))
    await subtitles.addLocalFile(new File([localSrt], '新.srt'))
    content.resolve(new TextEncoder().encode(localSrt).buffer)
    expect(await older).toBe(false)
    expect(subtitles.current.value?.label).toBe('新.srt')
    expect(subtitles.list.value.filter(item => item.source === '本地')).toHaveLength(1)
  })

  it.each(['clear', 'dispose'] as const)('字幕会话%s后清理手动字幕并拒绝未完成的导入', async (action) => {
    const { subtitles, list, scope } = await preview()
    await subtitles.addSubtitle(localSubtitle('local'))
    const content = deferred<ArrayBuffer>()
    const pending = subtitles.addLocalFile(Object.assign(new File([], '未完成.srt'), { arrayBuffer: () => content.promise }))
    if (action === 'clear')
      list.value = []
    else
      scope.stop()
    content.resolve(new TextEncoder().encode(localSrt).buffer)
    expect(await pending).toBe(false)
    expect(subtitles.list.value.some(item => item.source === '本地')).toBe(false)
    expect(subtitles.importing.value).toBe(false)
    expect(subtitles.importError.value).toBeNull()
  })
})

it.each([['ass', assTimeline], ['ssa', ssaTimeline]])('从 %s 时间轴启用字幕并按偏移跳转，保留原始内容', async (format, source) => {
  const { subtitles, list, core } = setup()
  const track = { ...english, id: format, format, delay: 1.5, raw: raw(source) }
  list.value = [track]
  subtitles.openPreview(track)
  const blob = await subtitles.loadPreview(format, new AbortController().signal)
  const first = parseSubtitlePreview(await blob.text(), format)[0]!
  await subtitles.seekPreview(first.startSeconds)
  expect(subtitles.current.value?.id).toBe(format)
  expect(core.seek).toHaveBeenCalledExactlyOnceWith(70)
  expect(core.currentTime - subtitles.delay.value).toBe(first.startSeconds)
  expect(await subtitles.current.value?.raw?.text()).toBe(source)
})

it('本地字幕导入与显示共用一次解码，调整延迟不改写先前的字幕对象', async () => {
  const decode = vi.fn(decodeSubtitleText)
  const { subtitles } = setup(decode)
  const text = '1\n00:00:01,000 --> 00:00:10,000\n测试'
  await subtitles.addLocalFile(new File([text], '字幕.srt'))
  const selected = subtitles.current.value!
  const listed = subtitles.list.value[0]
  expect(await subtitles.readText(selected.raw!)).toBe(text)
  expect(decode).toHaveBeenCalledOnce()
  subtitles.adjustDelay(0.5)
  expect(selected.delay).toBe(0)
  expect(listed.delay).toBe(0)
  expect(subtitles.current.value?.delay).toBe(0.5)
})
