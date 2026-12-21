// @vitest-environment jsdom
import type { Ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, shallowRef } from 'vue'
import { createGalleryScheduler } from '@/gallery/media'
import * as frames from '@/gallery/media/frames'
import { clearHistoryAccount } from '@/pages/video/data/historyAccount'
import { clearVideoSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { drive115 } from '@/utils/drive115Instance'
import {
  isVideoCoverNotTranscodedError,
  useSmartVideoCover,
  VIDEO_COVER_NOT_TRANSCODED_MESSAGE,
} from '..'
import { clearRecentVideoCovers } from '../memory'

const environment = vi.hoisted(() => ({
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  visibility: [] as { value: boolean }[],
}))
vi.mock('@vueuse/core', async (importOriginal) => {
  const { shallowRef } = await import('vue')
  return {
    ...await importOriginal<typeof import('@vueuse/core')>(),
    useElementVisibility: () => {
      const visible = shallowRef(false)
      environment.visibility.push(visible)
      return visible
    },
  }
})
vi.mock('@/utils/cache', () => ({
  IMAGE_CACHE_NAMESPACES: { remote: 'remote', videoCover: 'video-cover' },
  VIDEO_COVER_CACHE_TTL_MS: 30 * 24 * 60 * 60 * 1000,
  imageCache: {
    get: async (_ns: string, key: string) => {
      const hit = await environment.cacheGet(key)
      if (!hit)
        return undefined
      if ('blob' in hit && 'meta' in hit)
        return hit
      const value = hit.value
      if (!value)
        return undefined
      const { blob, ...meta } = value
      return { blob, meta }
    },
    set: (_ns: string, key: string, blob: Blob, options: { meta?: Record<string, unknown> }) =>
      environment.cacheSet(key, { blob, ...options.meta }),
    onClear: () => () => {},
  },
}))
vi.mock('@/utils/drive115Instance', async () => {
  const { Crypto115, Drive115 } = await import('@115master/drive115')
  const { FetchRequest } = await import('@115master/shared')
  const request = new FetchRequest()
  return { drive115: new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() }) }
})

const apps: ReturnType<typeof createApp>[] = []
const pending: { url: string, signal: AbortSignal, resolve: (response: Response) => void }[] = []
const html = () => new Response('<html>Unavailable</html>')
const master = () => new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100000,NAME="SD"\nhttps://example.test/media.m3u8\n')
function media(count = 1) {
  const segments = Array.from({ length: count }, (_, index) => `#EXTINF:${120 / count},\n${index}.ts\n`)
  return new Response(`#EXTM3U\n${segments.join('')}#EXT-X-ENDLIST\n`)
}

function mockCoverFrames() {
  const frameClose = vi.fn()
  const bitmapClose = vi.fn()
  const revoke = vi.fn()
  const seek = vi.spyOn(M3U8ClipperNew.prototype, 'seek').mockImplementation(async time => ({
    videoFrame: { displayWidth: 640, displayHeight: 360, close: frameClose } as unknown as VideoFrame,
    frameTime: 0,
    seekTime: time,
    consumedTime: 1,
  }))
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: bitmapClose }))
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage: vi.fn() } }
    async convertToBlob() { return new Blob(['synthetic-cover']) }
  })
  vi.stubGlobal('URL', class extends URL {
    static revokeObjectURL = revoke
    static createObjectURL() { return 'blob:synthetic-cover' }
  })
  return { seek, frameClose, bitmapClose, revoke }
}

function mount(id = 'synthetic-video', reuseWhileScrolling = false, options: {
  scrollTarget?: HTMLElement
  mode?: Ref<'visible' | 'ahead' | 'cache' | 'off'>
  scrolling?: Ref<boolean>
  visibility?: Ref<boolean>
  coverNum?: number
  duration?: number
  sha1?: string
} = {}) {
  const { coverNum = 1, duration = 120, sha1 = id, ...config } = options
  let result!: ReturnType<typeof useSmartVideoCover>
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({ setup() {
    result = useSmartVideoCover(shallowRef({ sha1, pickCode: id, coverNum, duration }), {
      elementRef: shallowRef(root),
      reuseWhileScrolling,
      ...config,
    })
    return () => h('div')
  } })
  app.mount(root)
  apps.push(app)
  return { ...result, app, visible: config.visibility ?? environment.visibility[environment.visibility.length - 1]! }
}
async function flush() {
  await vi.advanceTimersByTimeAsync(0)
}
beforeEach(() => {
  vi.useFakeTimers()
  environment.cacheGet.mockResolvedValue(null)
  environment.cacheSet.mockResolvedValue(undefined)
  vi.stubGlobal('fetch', vi.fn((url: string, options: RequestInit) => new Promise<Response>((resolve, reject) => {
    const signal = options?.signal as AbortSignal
    pending.push({ url, signal, resolve })
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })))
})
afterEach(async () => {
  apps.splice(0).forEach(app => app.unmount())
  clearRecentVideoCovers()
  clearVideoSourceRequests()
  // Drain old requests too, so failures on the unpatched code do not occupy later tests' slots.
  pending.splice(0).forEach(request => request.resolve(html()))
  await flush()
  environment.visibility.length = 0
  environment.cacheGet.mockReset()
  environment.cacheSet.mockReset()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('封面加载的网络等待与任务生命周期', () => {
  it('space 慢滑可以取流，预取转可见不中断，反向移出立即取消', async () => {
    const mode = shallowRef<'visible' | 'ahead' | 'off'>('ahead')
    mount('space', true, { mode, scrolling: shallowRef(true), visibility: shallowRef(false) })
    await flush()
    expect(pending).toHaveLength(1)
    mode.value = 'visible'
    await flush()
    expect(pending[0].signal.aborted).toBe(false)
    expect(pending).toHaveLength(1)
    mode.value = 'off'
    await flush()
    expect(pending[0].signal.aborted).toBe(true)
  })

  it('space 可见项在预取之前拿到空闲名额，排队期间升为可见也生效', async () => {
    const modes = Array.from({ length: 6 }, (_, i) => shallowRef<'visible' | 'ahead'>(i < 2 ? 'ahead' : 'visible'))
    modes.forEach((mode, i) => mount(`item${i}`, true, { mode }))
    await flush()
    expect(pending.map(request => request.url)).toEqual([2, 3, 4].map(i => expect.stringContaining(`item${i}`)))
    modes[1].value = 'visible'
    pending[0].resolve(html())
    await flush()
    expect(pending[3].url).toContain('item5')
    pending[1].resolve(html())
    await flush()
    expect(pending[4].url).toContain('item1')
  })

  it('滚动中挂载的文件复用列表可见性，停下后只为仍可见的文件请求封面', async () => {
    const scrolling = shallowRef(true)
    const first = mount('passed', true, { visibility: shallowRef(true), scrolling })
    mount('remaining', true, { visibility: shallowRef(true), scrolling })
    await flush()
    expect(environment.visibility).toHaveLength(0)
    expect(environment.cacheGet).toHaveBeenCalledTimes(2)
    expect(pending).toHaveLength(0)

    first.visible.value = false
    scrolling.value = false
    await flush()
    expect(pending.map(request => request.url)).toEqual([expect.stringContaining('remaining')])
  })

  it('查缓存时开始滚动，延后发起新请求', async () => {
    let miss!: () => void
    environment.cacheGet.mockReturnValueOnce(new Promise((resolve) => {
      miss = () => resolve(null)
    }))
    const scrolling = shallowRef(false)
    mount('lookup', true, { visibility: shallowRef(true), scrolling })
    expect(environment.cacheGet).toHaveBeenCalledOnce()
    scrolling.value = true
    miss()
    await flush()
    expect(pending).toHaveLength(0)
    scrolling.value = false
    await flush()
    expect(pending).toHaveLength(1)
  })

  it.each(['scrollend', 'idle'])('滚动期间只查缓存，%s 后才加载可见封面', async (end) => {
    const scrollTarget = document.createElement('div')
    const item = mount('scroll-target', false, { scrollTarget })
    await flush()
    scrollTarget.dispatchEvent(new Event('scroll'))
    await vi.advanceTimersByTimeAsync(5)
    scrollTarget.dispatchEvent(new Event('scroll'))
    await vi.advanceTimersByTimeAsync(17)
    item.visible.value = true
    await flush()
    expect(environment.cacheGet).toHaveBeenCalledOnce()
    expect(pending).toHaveLength(0)

    if (end === 'scrollend')
      scrollTarget.dispatchEvent(new Event('scrollend'))
    else
      await vi.advanceTimersByTimeAsync(117)
    await flush()
    expect(pending).toHaveLength(1)
  })

  it('播放源返回空 HTTP 403 且视频信息确认未转码时显示未转码原因', async () => {
    const item = mount()
    const done = item.retry()
    await flush()
    pending[0]!.resolve(new Response(null, { status: 403 }))
    await flush()
    pending[1]?.resolve(Response.json({ state: true, file_status: 0, video_push_state: false }))
    await done

    expect(item.videoCover.error).toBe('未转码，无法获取封面')
    expect(isVideoCoverNotTranscodedError(item.videoCover.error)).toBe(true)
    expect(isVideoCoverNotTranscodedError(new Error(VIDEO_COVER_NOT_TRANSCODED_MESSAGE))).toBe(true)
    expect(isVideoCoverNotTranscodedError(new Error('其他错误'))).toBe(false)
    expect(pending[1]?.url).toBe('https://webapi.115.com/files/video?pickcode=synthetic-video&share_id=&local=0')
    expect(pending[1]?.signal.aborted).toBe(false)
    expect(item.videoCover.isLoading).toBe(false)
  })

  it('播放源返回空列表且视频信息确认未转码时显示未转码原因', async () => {
    vi.spyOn(drive115.video, 'getM3u8').mockResolvedValueOnce([])
    const item = mount('empty-m3u8')
    const done = item.retry()
    await flush()
    expect(pending[0]?.url).toBe('https://webapi.115.com/files/video?pickcode=empty-m3u8&share_id=&local=0')
    pending[0]?.resolve(Response.json({ state: true, file_status: 0, video_push_state: false }))
    await done

    expect(item.videoCover.error).toBe(VIDEO_COVER_NOT_TRANSCODED_MESSAGE)
    expect(isVideoCoverNotTranscodedError(item.videoCover.error)).toBe(true)
  })

  it.each([
    ['视频已转码', () => Response.json({
      state: true,
      file_status: 1,
      definition_list: { 1: 'SD' },
      video_url: 'https://example.test/video.m3u8',
      video_url_demo: 'https://example.test/demo.m3u8',
    })],
    ['视频信息含有转码清晰度', () => Response.json({ state: true, file_status: 0, definition_list: { 1: 'SD' } })],
    ['视频信息缺少转码状态', () => Response.json({ state: true })],
    ['视频信息查询未成功', () => Response.json({ state: false, file_status: 0 })],
    ['视频信息请求失败', () => new Response(null, { status: 503 })],
  ])('%s时保留播放源 HTTP 403 错误', async (_, videoInfo) => {
    const item = mount()
    const done = item.retry()
    await flush()
    pending[0]!.resolve(new Response(null, { status: 403 }))
    await flush()
    pending[1]!.resolve(videoInfo())
    await done

    expect(item.videoCover.error).toMatchObject({ message: '视频播放源加载失败（HTTP 403）', statusCode: 403 })
    expect(item.videoCover.isLoading).toBe(false)
  })

  it('查询转码状态时沿用播放源请求的 10 秒超时', async () => {
    const item = mount()
    const done = item.retry()
    await vi.advanceTimersByTimeAsync(8000)
    pending[0]!.resolve(new Response(null, { status: 403 }))
    await flush()
    const request = pending[1]!
    await vi.advanceTimersByTimeAsync(1999)
    expect(item.videoCover.isLoading).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await done

    expect(request.signal.aborted).toBe(true)
    expect(item.videoCover.error).toMatchObject({ message: '封面加载超时，请重试' })
    expect(item.videoCover.isLoading).toBe(false)
  })

  it('请求头等待超过 10 秒会中止请求并显示超时', async () => {
    const item = mount()
    const done = item.retry()
    await flush()
    await vi.advanceTimersByTimeAsync(9999)
    expect(item.videoCover.isLoading).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(pending[0]!.signal?.aborted).toBe(true)
    await done
    expect(item.videoCover.isLoading).toBe(false)
    expect(String(item.videoCover.error)).toContain('封面加载超时，请重试')
  })

  it('收到 HTTP 200 后响应体未结束也在 10 秒后中止', async () => {
    const item = mount()
    const done = item.retry()
    await flush()
    const request = pending[0]!
    request.resolve({ ok: true, status: 200, text: () => new Promise((_resolve, reject) => {
      request.signal?.addEventListener('abort', () => reject(request.signal.reason), { once: true })
    }) } as Response)
    await flush()
    await vi.advanceTimersByTimeAsync(10000)
    expect(request.signal?.aborted).toBe(true)
    await done
    expect(String(item.videoCover.error)).toContain('封面加载超时，请重试')
  })

  it('三个分片列表挂起时，其他视频仍可完成源检查；挂起任务超时后销毁', async () => {
    const destroy = vi.spyOn(M3U8ClipperNew.prototype, 'destroy')
    const blockers = [1, 2, 3].map(i => mount(`blocker-${i}`))
    const blockerDone = blockers.map(item => item.retry())
    await flush()
    pending.slice(0, 3).forEach(request => request.resolve(master()))
    await flush()
    expect(pending).toHaveLength(6)
    const target = mount('target')
    const done = target.retry()
    await flush()
    const targetRequest = pending.find(request => request.url.includes('/target.m3u8'))
    expect(targetRequest).toBeDefined()
    targetRequest!.resolve(html())
    await done
    expect(String(target.videoCover.error)).toContain('未获取到可用的视频播放源')
    expect(blockers.every(item => item.videoCover.isLoading)).toBe(true)
    await vi.advanceTimersByTimeAsync(10000)
    await Promise.all(blockerDone)
    expect(destroy).toHaveBeenCalledTimes(3)
    expect(pending.filter(request => request.url.includes('example.test')).every(request => request.signal.aborted)).toBe(true)
  })

  it('五图预览只补缺失的时间点，按原顺序交付且不重写已命中的缓存', async () => {
    const { seek } = mockCoverFrames()
    const times = [24, 38, 52, 67, 81]
    environment.cacheGet.mockImplementation(async (key: string) => {
      const time = Number(key.split('_')[1])
      if (time === 38)
        return null
      return { value: { blob: new Blob(['cached']), width: 320, height: 180, frameTime: time, seekTime: time } }
    })
    const item = mount('partial', false, { coverNum: 5 })
    item.visible.value = true
    await flush()
    pending[0]!.resolve(master())
    await flush()
    pending[1]!.resolve(media(12))
    await flush()
    expect(pending).toHaveLength(2)
    expect(seek.mock.calls.map(([time]) => time)).toEqual([38])
    expect(item.videoCover.state.map(cover => cover.seekTime)).toEqual(times)
    expect(item.videoCover.state.map(cover => cover.width)).toEqual([320, 640, 320, 320, 320])
    expect(environment.cacheSet).toHaveBeenCalledExactlyOnceWith('partial_38', expect.objectContaining({ seekTime: 38 }))
  })

  it('五个取样点共用同一分片时只生成一次封面，保留各自的缓存键', async () => {
    const { seek, frameClose, bitmapClose } = mockCoverFrames()
    const item = mount('short', false, { coverNum: 5 })
    item.visible.value = true
    await flush()
    pending[0]!.resolve(master())
    await flush()
    pending[1]!.resolve(media())
    await flush()
    expect(pending).toHaveLength(2)
    expect(seek).toHaveBeenCalledOnce()
    expect(frameClose).toHaveBeenCalledOnce()
    expect(bitmapClose).toHaveBeenCalledOnce()
    expect(item.videoCover.state.map(cover => cover.seekTime)).toEqual([24, 38, 52, 67, 81])
    expect(environment.cacheSet.mock.calls.map(([key]) => key)).toEqual(['short_24', 'short_38', 'short_52', 'short_67', 'short_81'])
  })

  it('取整后重复的时间点只查一次缓存，全部命中时仍展示五张且不请求片源', async () => {
    const { seek } = mockCoverFrames()
    environment.cacheGet.mockResolvedValue({
      value: { blob: new Blob(['cached']), width: 320, height: 180, frameTime: 0, seekTime: 0 },
    })
    const item = mount('tiny', false, { coverNum: 5, duration: 1 })
    item.visible.value = true
    await flush()
    expect(environment.cacheGet).toHaveBeenCalledExactlyOnceWith('tiny_0')
    expect(item.videoCover.state).toHaveLength(5)
    expect(pending).toHaveLength(0)
    expect(seek).not.toHaveBeenCalled()
  })

  it('三个缓存写入挂起时，已生成封面立即交付并释放截帧名额', async () => {
    const cacheReleases: Array<() => void> = []
    environment.cacheSet.mockImplementation(() => new Promise<void>((resolve) => {
      cacheReleases.push(resolve)
    }))
    mockCoverFrames()

    const items = [1, 2, 3, 4].map(i => mount(`cache-${i}`))
    const done = items.map(item => item.retry())
    try {
      await flush()
      pending.slice(0, 3).forEach(request => request.resolve(master()))
      await vi.waitFor(() => {
        expect(pending.filter(request => request.url === 'https://example.test/media.m3u8')).toHaveLength(3)
        expect(pending.some(request => request.url.includes('/cache-4.m3u8'))).toBe(true)
      })
      pending.find(request => request.url.includes('/cache-4.m3u8'))!.resolve(master())
      pending
        .filter(request => request.url === 'https://example.test/media.m3u8')
        .forEach(request => request.resolve(media()))
      await vi.waitFor(() => expect(cacheReleases).toHaveLength(3))

      expect(items.slice(0, 3).every(item => item.videoCover.isReady)).toBe(true)
      expect(pending.filter(request => request.url === 'https://example.test/media.m3u8')).toHaveLength(4)
    }
    finally {
      cacheReleases.splice(0).forEach(release => release())
      pending.forEach(request => request.resolve(html()))
      await Promise.all(done)
    }
  })

  it('源请求排队期间不显示 loading，开始执行后才显示', async () => {
    const items = [1, 2, 3, 4].map(i => mount(`queue-${i}`))
    const done = items.map(item => item.retry())
    await flush()
    expect(pending).toHaveLength(3)
    expect(items[3]!.videoCover.isLoading).toBe(false)
    pending[0]!.resolve(html())
    await flush()
    expect(pending).toHaveLength(4)
    expect(items[3]!.videoCover.isLoading).toBe(true)
    pending.forEach(request => request.resolve(html()))
    await Promise.all(done)
  })

  it('移出视口取消正在执行的请求，再进入可重新加载', async () => {
    const item = mount()
    item.visible.value = true
    await flush()
    expect(pending).toHaveLength(1)
    item.visible.value = false
    await flush()
    expect(pending[0]!.signal?.aborted).toBe(true)
    expect(item.videoCover.isLoading).toBe(false)
    expect(item.videoCover.error).toBeUndefined()
    item.visible.value = true
    await flush()
    expect(pending).toHaveLength(2)
  })

  it('滚回重建的文件行会接续同一次源请求，长时间离屏才取消', async () => {
    const first = mount('scrolling', true)
    first.visible.value = true
    await flush()
    expect(pending).toHaveLength(1)

    apps.pop()!.unmount()
    await vi.advanceTimersByTimeAsync(100)
    expect(pending[0]!.signal.aborted).toBe(false)

    const returned = mount('scrolling', true)
    returned.visible.value = true
    await flush()
    await vi.advanceTimersByTimeAsync(500)
    expect(pending).toHaveLength(1)
    expect(pending[0]!.signal.aborted).toBe(false)

    apps.pop()!.unmount()
    await vi.advanceTimersByTimeAsync(500)
    expect(pending[0]!.signal.aborted).toBe(true)

    const later = mount('scrolling', true)
    later.visible.value = true
    await flush()
    expect(pending).toHaveLength(2)
  })

  it('离屏期间已取得的播放源会留给滚回的文件行', async () => {
    const first = mount('return-after-source', true)
    first.visible.value = true
    await flush()
    apps.pop()!.unmount()
    pending[0]!.resolve(master())
    await flush()
    expect(pending).toHaveLength(1)

    const returned = mount('return-after-source', true)
    returned.visible.value = true
    await flush()
    expect(pending.map(request => request.url)).toEqual([
      expect.stringContaining('/return-after-source.m3u8'),
      'https://example.test/media.m3u8',
    ])
  })

  it.each(['', 'hash'])('切换列表时接续同一个取帧任务，首次哈希为 "%s"', async (sha1) => {
    mockCoverFrames()
    const first = mount('switch', true, { sha1 })
    first.visible.value = true
    await flush()
    const second = mount('switch', true, { sha1: sha1 ? '' : 'hash' })
    second.visible.value = true
    await flush()
    pending[0]!.resolve(master())
    await flush()
    expect(pending).toHaveLength(2)
    pending[1]!.resolve(media())
    await flush()
    expect(first.videoCover.isReady).toBe(true)
    expect(second.videoCover.state[0]).toBe(first.videoCover.state[0])
    expect(environment.cacheSet).toHaveBeenCalledExactlyOnceWith('hash_24', expect.anything())
  })

  it('两个不同哈希各自取帧，账号切换会取消两条请求', async () => {
    const first = mount('changed', true, { sha1: 'before' })
    first.visible.value = true
    await flush()
    const second = mount('changed', true, { sha1: 'after' })
    second.visible.value = true
    await flush()
    pending[0]!.resolve(master())
    await flush()
    const frames = pending.slice(1)
    expect(frames).toHaveLength(2)
    clearHistoryAccount()
    await flush()
    expect(frames.every(frame => frame.signal.aborted)).toBe(true)
    expect(environment.cacheSet).not.toHaveBeenCalled()
  })

  it.each(['', 'hash'])('同一会话在有无哈希的两种列表间复用封面，首次哈希为 "%s"', async (sha1) => {
    mockCoverFrames()
    const first = mount('video', true, { sha1 })
    const done = first.retry()
    await flush()
    pending[0]!.resolve(master())
    await flush()
    pending[1]!.resolve(media())
    await done
    const cover = first.videoCover.state[0]!
    cover.markDisplayed()
    apps.pop()!.unmount()

    const second = mount('video', true, { sha1: sha1 ? '' : 'hash' })
    expect(second.videoCover.state[0]).toBe(cover)
    expect(mount('video', true, { sha1: 'different' }).videoCover.isReady).toBe(false)
    expect(mount('video', true, { sha1: '', duration: 500 }).videoCover.isReady).toBe(false)
    expect(mount('other', true, { sha1: '' }).videoCover.isReady).toBe(false)
    clearHistoryAccount()
    expect(mount('video', true, { sha1: '' }).videoCover.isReady).toBe(false)
  })

  it('重建文件行同步复用已显示的 URL，清除缓存后等最后一个使用者离开再回收', async () => {
    const revoke = vi.fn()
    const createUrl = vi.fn(() => 'blob:cached-cover')
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createUrl
      static revokeObjectURL = revoke
    })
    environment.cacheGet.mockResolvedValue({
      value: { blob: new Blob(['cached']), width: 640, height: 360, frameTime: 24, seekTime: 24 },
    })
    const original = mount('warm', true)
    original.visible.value = true
    await flush()
    original.videoCover.state[0]!.markDisplayed()
    apps.pop()!.unmount()
    expect(revoke).not.toHaveBeenCalled()

    const restored = mount('warm', true)
    expect(restored.videoCover.isReady).toBe(true)
    expect(restored.videoCover.state[0]).toMatchObject({ img: 'blob:cached-cover', displayed: true })
    expect(createUrl).toHaveBeenCalledOnce()
    expect(environment.cacheGet).toHaveBeenCalledOnce()

    clearRecentVideoCovers()
    expect(revoke).not.toHaveBeenCalled()
    expect(mount('warm', true).videoCover.isReady).toBe(false)
    apps.pop()!.unmount()
    apps.pop()!.unmount()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:cached-cover')
  })

  it('磁盘查询返回未命中时使用同一文件刚就绪的内存封面', async () => {
    let finishRead = () => {}
    environment.cacheGet
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishRead = resolve }))
      .mockResolvedValueOnce({
        value: { blob: new Blob(['cached']), width: 640, height: 360, frameTime: 24, seekTime: 24 },
      })
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL() { return 'blob:recent-cover' }
      static revokeObjectURL() {}
    })
    const first = mount('overlapping-read', true)
    first.visible.value = true
    await flush()
    const second = mount('overlapping-read', true)
    second.visible.value = true
    await flush()
    expect(second.videoCover.isReady).toBe(true)

    finishRead()
    await flush()
    expect(first.videoCover.state[0]?.img).toBe('blob:recent-cover')
    expect(pending).toHaveLength(0)
  })

  it('文件行卸载后，已打开的错误弹窗无法为它发起新请求', async () => {
    const item = mount('removed', true)
    apps.pop()!.unmount()
    const retry = item.retry()
    await flush()
    expect(pending).toHaveLength(0)
    await retry
  })

  it('连续重试取消旧请求，旧结果不能覆盖新请求的 loading 和错误', async () => {
    const item = mount()
    const first = item.retry()
    await flush()
    const second = item.retry()
    await flush()
    expect(pending[0]!.signal?.aborted).toBe(true)
    expect(pending).toHaveLength(2)
    await first
    expect(item.videoCover.isLoading).toBe(true)
    expect(item.videoCover.error).toBeUndefined()
    pending[1]!.resolve(html())
    await second
    expect(String(item.videoCover.error)).toContain('未获取到可用的视频播放源')
    expect(item.videoCover.isLoading).toBe(false)
  })

  it('封面成功后关闭帧、位图和 clipper，卸载时回收图片 URL', async () => {
    const { frameClose, bitmapClose, revoke } = mockCoverFrames()
    const destroy = vi.spyOn(M3U8ClipperNew.prototype, 'destroy')
    const item = mount()
    const done = item.retry()
    await flush()
    pending[0]!.resolve(master())
    await flush()
    pending[1]!.resolve(media())
    await flush()
    expect(pending).toHaveLength(2)
    await done
    expect(item.videoCover.isReady).toBe(true)
    expect(item.videoCover.error).toBeUndefined()
    expect(item.videoCover.state[0]?.img).toBe('blob:synthetic-cover')
    expect(frameClose).toHaveBeenCalledOnce()
    expect(bitmapClose).toHaveBeenCalledOnce()
    expect(destroy).toHaveBeenCalledOnce()
    apps.pop()!.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:synthetic-cover')
  })

  it('卸载排队项目不会再发出请求', async () => {
    const blockers = [1, 2, 3].map(i => mount(`occupant-${i}`))
    const blockerDone = blockers.map(item => item.retry())
    const target = mount('unmounted', true)
    const done = target.retry()
    await flush()
    apps.pop()!.unmount()
    pending.forEach(request => request.resolve(html()))
    await Promise.all([...blockerDone, done])
    expect(pending).toHaveLength(3)
    expect(pending.some(request => request.url.includes('unmounted'))).toBe(false)
  })
})

it('缓存读失败或数据损坏时回退取流', async () => {
  environment.cacheGet.mockRejectedValueOnce(new Error('read')).mockResolvedValueOnce({ value: { blob: 'bad' } })
  mount('read-error').visible.value = true
  mount('corrupt').visible.value = true
  await flush()
  expect(pending).toHaveLength(2)
})

it('卡片与长廊双向复用同一文件的首帧，按请求秒数查找并交付实际秒数', async () => {
  mockCoverFrames()
  const disk = new Map()
  environment.cacheGet.mockImplementation(async key => disk.get(key))
  environment.cacheSet.mockImplementation(async (key, value) => disk.set(key, { value }))
  mount('card').visible.value = true
  await flush()
  pending[0].resolve(master())
  await flush()
  pending[1].resolve(media())
  await flush()

  const capture = vi.fn(async (time: number) => ({
    frameTime: time,
    seekTime: time,
    width: 320,
    height: 180,
    blob: new Blob([new Uint8Array(time)]),
  }))
  vi.spyOn(frames, 'fingerprint').mockImplementation(async blob => String(blob.size))
  vi.spyOn(frames, 'openFrames').mockResolvedValue({ duration: 100, capture, close() {} })
  const scheduler = createGalleryScheduler({ sourceUrl: id => id, update() {} })
  try {
    for (const sha1 of ['card', 'gallery']) {
      scheduler.viewport({
        scope: sha1,
        rows: [{ id: sha1, version: '1', hasCover: false, sha1, pickCode: 'video', duration: 120 }],
        height: 400,
        paused: false,
        scrolling: false,
      })
      await vi.advanceTimersByTimeAsync(150)
    }
    expect(capture.mock.calls.map(([time]) => time)).toEqual([35, 50, 65, 80, 20, 35, 50, 65, 80])
  }
  finally {
    scheduler.dispose()
  }

  const card = mount('gallery')
  card.visible.value = true
  await flush()
  expect(card.videoCover.state[0]).toMatchObject({ frameTime: 20, seekTime: 24 })
  expect(pending).toHaveLength(2)
})
