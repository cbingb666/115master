// @vitest-environment jsdom
import type { MediaRecordRow } from '@115master/media-library'
import type { LibraryFilm, LibraryVersion } from '../model'
import type { CoverMeta } from '../personCrop/queue'
import { createMediaKey, MEDIA_LIBRARY_SCHEMA_VERSION } from '@115master/media-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import FilmCover from '../components/FilmCover'
import { resetPersonCrops } from '../personCrop/queue'

const { capture, session, request, cached, lookup, commit, worker } = vi.hoisted(() => ({
  capture: vi.fn<(version: LibraryVersion, signal: AbortSignal) => Promise<Blob | undefined>>(),
  session: { value: new AbortController().signal },
  request: vi.fn(),
  cached: new Map<string, { blob: Blob, meta?: CoverMeta }>(),
  lookup: vi.fn(),
  commit: vi.fn(async () => true),
  worker: {
    postMessage: vi.fn(),
    terminate: vi.fn(),
    onmessage: undefined as undefined | ((event: { data: number }) => Promise<void>),
  },
}))

vi.mock('../coverFrames', () => ({ captureLibraryCover: capture }))
vi.mock('../personCrop/detector.worker?worker&inline', () => ({
  default: class {
    constructor() {
      return worker
    }
  },
}))
vi.mock('@/adapters/movieSource/service', () => ({
  isExternalArtworkUrl: () => true,
  getEffectiveHostMovieConfigSnapshot: () => ({
    javOrigins: { JavDB: 'https://javdb.com', JavBus: 'https://www.javbus.com' },
    stashDB: {},
    thePornDB: {},
  }),
}))
vi.mock('@/utils/cache', () => ({
  IMAGE_CACHE_NAMESPACES: { remote: 'remote' },
  IMAGE_CACHE_TTL_MS: 60_000,
  imageCache: {
    get: (_namespace: string, key: string) => cached.get(key),
    set: (_namespace: string, key: string, blob: Blob, { meta }: { meta?: CoverMeta }) => cached.set(key, { blob, meta }),
    async updateMeta(_namespace: string, key: string, update: (meta?: CoverMeta) => CoverMeta | undefined) {
      const entry = cached.get(key)
      if (!entry)
        return
      const meta = update(entry.meta)
      if (meta)
        cached.set(key, { ...entry, meta })
    },
    onClear: vi.fn(),
  },
}))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: request } }))
vi.mock('@/mediaLibrary', () => ({
  useMediaLibraryStore: () => ({
    snapshot: { policyVersion: 1 },
    javArtworkRepair: () => ({ lookup, commit }),
  }),
}))
vi.mock('@/pages/video/data/historyAccount', async () => {
  const { shallowRef } = await import('vue')
  const historySessionSignal = shallowRef(session.value)
  return { historySessionSignal }
})

const observed = new Map<Element, IntersectionObserverCallback>()
class CoverObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    observed.set(target, this.callback)
  }

  unobserve(target: Element) {
    observed.delete(target)
  }

  disconnect() {}
}

let fixture = 0
function film(overrides: Partial<LibraryFilm> = {}): LibraryFilm {
  const id = String(++fixture)
  const version = {
    fileUid: `drive115:demo::${id}`,
    fid: id,
    sourceId: 'drive115:demo',
    fileName: '冬日漫游.S01E03.mp4',
    extension: 'mp4',
    formatLabel: 'MP4',
    sizeBytes: 100,
    parentNativeId: '10',
    pickCode: `pick-${id}`,
    qualityTags: [],
    presence: 'present',
    episode: 3,
  } satisfies LibraryVersion
  return {
    mediaKey: `cover:${id}`,
    title: '冬日漫游',
    aliases: [],
    mediaType: 'tv',
    categoryLabel: '剧集',
    genres: [],
    recordTags: [],
    directors: [],
    actors: [],
    versions: [version],
    defaultVersion: version,
    labelIds: [],
    addedAtMs: 1,
    ...overrides,
  }
}

function javFilm(code: string, images: Pick<MediaRecordRow, 'poster' | 'backdrop'> = {}): LibraryFilm {
  const mediaKey = createMediaKey(`jav:${code}`)
  const record: MediaRecordRow = {
    ...images,
    mediaKey,
    mediaType: 'jav',
    title: code,
    aliases: [],
    ids: { javCode: code },
    genres: [],
    tags: [],
    countries: [],
    languages: [],
    ratings: [],
    directors: [],
    actors: [],
    actorNames: [],
    stills: [],
    sources: [],
    schemaVersion: MEDIA_LIBRARY_SCHEMA_VERSION,
    scrapedAtMs: 1,
    updatedAtMs: 1,
  }
  return film({ code, mediaKey, mediaType: 'jav', record, posterUrl: record.poster?.url, backdropUrl: record.backdrop?.url })
}

const cleanups = new Set<() => void>()

async function loadImage(img: HTMLImageElement, width: number, height: number) {
  Object.defineProperties(img, {
    naturalWidth: { value: width },
    naturalHeight: { value: height },
  })
  img.dispatchEvent(new Event('load'))
  await nextTick()
  return img.style.objectPosition
}

function mount(initial: LibraryFilm) {
  const source = shallowRef(initial)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(() => h(FilmCover, { film: source.value }))
  app.mount(root)
  const dispose = () => {
    cleanups.delete(dispose)
    app.unmount()
    root.remove()
  }
  cleanups.add(dispose)
  return {
    root,
    source,
    dispose,
    img: () => root.querySelector('img'),
    visible(isIntersecting = true) {
      const target = root.querySelector('.lib-cover')!
      observed.get(target)!([
        { target, isIntersecting, intersectionRatio: isIntersecting ? 1 : 0 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver)
    },
  }
}

beforeEach(() => {
  capture.mockReset()
  request.mockReset()
  lookup.mockReset()
  commit.mockClear()
  cached.clear()
  vi.stubGlobal('IntersectionObserver', CoverObserver)
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => 'blob:cover-test'),
    revokeObjectURL: vi.fn(),
  }))
})

afterEach(() => {
  for (const dispose of cleanups)
    dispose()
  resetPersonCrops()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('影库封面', () => {
  it('番号横封面的裁切位置在当前卡片更新，重新挂载时从缓存读取', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('Worker', class {})
    vi.stubGlobal('OffscreenCanvas', class {})
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })))
    const url = 'https://c0.jdbstatic.com/covers/reopen.jpg'
    const film = javFilm('DEMO-518', { poster: { url, source: 'JavDB' } })
    request.mockResolvedValue(new Response('mock-image'))
    const first = mount(film)
    await nextTick()
    first.visible()
    await vi.waitFor(() => expect(first.img()).toBeTruthy())
    expect(await loadImage(first.img()!, 900, 500)).toBe('right center')
    const [key, entry] = [...cached][0]
    expect(entry.meta?.revision).toBeTruthy()
    await vi.advanceTimersByTimeAsync(300)
    expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ blob: entry.blob, aspect: 1.8 })
    await worker.onmessage!({ data: 7 })
    await nextTick()
    expect(first.img()?.style.objectPosition).toBe('7% center')
    expect(cached.get(key)?.meta?.crop).toEqual({ version: 3, position: 7 })
    const reopened = mount(film)
    await nextTick()
    reopened.visible()
    await vi.waitFor(() => expect(reopened.img()).toBeTruthy())
    expect(await loadImage(reopened.img()!, 900, 500)).toBe('7% center')
    await vi.advanceTimersByTimeAsync(300)
    expect(worker.postMessage).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledOnce()
  })

  it('番号海报可见时用保存的 Referer 匿名读取，重复挂载共享请求及解码后缓存', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })))
    const url = 'https://c0.jdbstatic.com/covers/mock.jpg'
    const referer = 'https://javdb.com/v/mock'
    const current = javFilm('DEMO-123', { poster: { url, referer, source: 'JavDB' } })
    request.mockResolvedValue(new Response('mock-image'))
    const a = mount(current)
    const b = mount(current)
    await nextTick()
    expect(request).not.toHaveBeenCalled()
    expect(a.img()).toBeNull()
    a.visible()
    b.visible()
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(a.img()?.src).toBe('blob:cover-test'))
    expect(await loadImage(a.img()!, 800, 600)).toBe('right center')
    expect(b.img()?.src).toBe('blob:cover-test')
    expect(request).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      headers: { Referer: referer },
    }))
    a.visible(false)
    await nextTick()
    expect(a.img()).toBeNull()
    a.dispose()
    b.dispose()
    const remount = mount(current)
    await nextTick()
    remount.visible()
    await vi.waitFor(() => expect(remount.img()?.src).toBe('blob:cover-test'))
    expect(await loadImage(remount.img()!, 800, 600)).toBe('right center')
    expect(request).toHaveBeenCalledOnce()
    expect(capture).not.toHaveBeenCalled()
  })

  it('番号原海报为竖图时保留居中构图，不读取横图或写回', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 1000)
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })))
    const poster = { url: 'https://c0.jdbstatic.com/covers/portrait.jpg', source: 'JavDB' }
    const backdrop = { url: 'https://c0.jdbstatic.com/covers/wide.jpg', source: 'JavDB' }
    request.mockResolvedValue(new Response('portrait'))
    const view = mount(javFilm('DEMO-456', { poster, backdrop }))
    await nextTick()
    view.visible()
    await vi.waitFor(() => expect(view.img()).toBeTruthy())
    expect(await loadImage(view.img()!, 480, 600)).toBe('')
    expect(request.mock.calls.map(([url]) => url)).toEqual([poster.url])
    expect(commit).not.toHaveBeenCalled()
  })

  it('非番号影片即使带编号也不右裁，番号影片的截帧同样保持居中', async () => {
    const view = mount(film({ code: 'DEMO-123', posterUrl: '/wide.jpg' }))
    expect(await loadImage(view.img()!, 800, 600)).toBe('')
    capture.mockResolvedValue(new Blob(['frame']))
    const frame = mount(film({ mediaType: 'jav' }))
    await nextTick()
    frame.visible()
    await vi.waitFor(() => expect(frame.img()).toBeTruthy())
    expect(await loadImage(frame.img()!, 1280, 720)).toBe('')
  })

  it('等待海报时只显示骨架，成功后只显示海报且从不取帧', async () => {
    const view = mount(film({ posterUrl: '/mock-poster.jpg' }))
    expect(view.root.querySelector('[data-ui-skeleton]')).toBeTruthy()
    expect(view.root.querySelector('.lib-cover__design')).toBeNull()
    const img = view.img()!
    expect(img.getAttribute('src')).toBe('/mock-poster.jpg')
    expect(img.classList.contains('is-loaded')).toBe(false)
    await nextTick()
    view.visible()
    await nextTick()
    expect(capture).not.toHaveBeenCalled()
    img.dispatchEvent(new Event('load'))
    await nextTick()
    expect(view.img()).toBe(img)
    expect(img.classList.contains('is-loaded')).toBe(true)
    expect(view.root.querySelector('[data-ui-skeleton], .lib-cover__design')).toBeNull()
    expect(capture).not.toHaveBeenCalled()
  })

  it('切换到使用相同海报网址的影片时，旧图片事件不改变当前封面', async () => {
    const first = film({ posterUrl: '/shared.jpg' })
    const view = mount(first)
    const oldImage = view.img()!
    oldImage.dispatchEvent(new Event('load'))
    await nextTick()
    view.source.value = film({ title: '另一部剧集', posterUrl: '/shared.jpg' })
    await nextTick()
    const currentImage = view.img()!
    expect(currentImage).not.toBe(oldImage)
    oldImage.dispatchEvent(new Event('error'))
    await nextTick()
    expect(view.img()).toBe(currentImage)
    expect(currentImage.classList.contains('is-loaded')).toBe(false)
    currentImage.dispatchEvent(new Event('load'))
    await nextTick()
    expect(currentImage.classList.contains('is-loaded')).toBe(true)
  })

  it('只为可见的缺图封面取帧，失败海报与无海报实例共享结果', async () => {
    capture.mockResolvedValue(new Blob(['frame']))
    const current = film({ code: 'DEMO-123', posterUrl: '/broken.jpg' })
    const first = mount(current)
    const duplicate = mount({ ...current, posterUrl: undefined })
    await nextTick()
    expect(first.root.querySelector('[data-ui-skeleton]')).toBeTruthy()
    first.img()!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(first.root.textContent).toBe('DEMO-123')
    expect(capture).not.toHaveBeenCalled()
    first.visible()
    duplicate.visible()
    await vi.waitFor(() => expect(duplicate.img()?.src).toBe('blob:cover-test'))
    expect(first.img()?.src).toBe('blob:cover-test')
    expect(capture).toHaveBeenCalledTimes(1)
    first.dispose()
    duplicate.dispose()
    const returned = mount(current)
    await nextTick()
    returned.img()!.dispatchEvent(new Event('error'))
    returned.visible()
    await vi.waitFor(() => expect(returned.img()?.src).toBe('blob:cover-test'))
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('条目离屏后释放排队任务，过期结果无法覆盖新影片', async () => {
    let resolveFrame!: (blob: Blob) => void
    const oldResult = new Promise<Blob>((resolve) => {
      resolveFrame = resolve
    })
    capture.mockReturnValueOnce(oldResult)
    const original = film()
    const view = mount(original)
    await nextTick()
    view.visible()
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1))
    view.visible(false)
    view.source.value = film({ title: '另一部电影', mediaType: 'movie', posterUrl: '/next.jpg' })
    await nextTick()
    expect(capture.mock.calls[0]![1].aborted).toBe(true)
    resolveFrame(new Blob(['old']))
    await nextTick()
    expect(view.img()?.getAttribute('src')).toBe('/next.jpg')
    expect(view.root.querySelector('[data-ui-skeleton]')).toBeTruthy()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('失败结果在离屏再进入和卸载后保持设计封面', async () => {
    capture.mockResolvedValue(undefined)
    const current = film()
    const first = mount(current)
    await nextTick()
    first.visible()
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1))
    first.dispose()
    const second = mount(current)
    await nextTick()
    second.visible()
    await nextTick()
    expect(second.img()).toBeNull()
    expect(second.root.textContent).toBe('冬日漫游第 03 集')
    expect(capture).toHaveBeenCalledTimes(1)
  })
  it.each([false, true])('在补查返回后核对影片番号才请求图片和写回（匹配 %s）', async (matching) => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 1000)
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })))
    const code = matching ? 'DEMO-791' : 'DEMO-792'
    const url = `https://c0.jdbstatic.com/covers/${code}.jpg`
    const current = javFilm(code)
    lookup.mockResolvedValue({
      provider: { id: 'JavDB' },
      movie: { uniqueIds: [{ type: 'jav', value: matching ? code : 'DEMO-179' }], art: { poster: { url } } },
    })
    request.mockResolvedValue(new Response('mock-image'))
    const view = mount(current)
    await nextTick()
    await vi.advanceTimersByTimeAsync(0)
    expect(lookup).not.toHaveBeenCalled()
    view.visible()
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledExactlyOnceWith(code, false))
    await vi.advanceTimersByTimeAsync(1000)
    if (matching) {
      expect(request).toHaveBeenCalledOnce()
      expect(commit).toHaveBeenCalledExactlyOnceWith('poster', { url, source: 'JavDB', referer: 'https://javdb.com/' }, { id: 'JavDB' })
      expect(view.img()?.src).toBe('blob:cover-test')
      expect(capture).not.toHaveBeenCalled()
    }
    else {
      expect(request).not.toHaveBeenCalled()
      expect(commit).not.toHaveBeenCalled()
    }
  })

  it('遇到确认失效的海报时按序尝试已有横图，无需补查或截帧', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 10_000)
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close() {} })))
    const code = 'DEMO-793'
    const poster = { url: 'https://c0.jdbstatic.com/covers/stale.jpg', source: 'JavDB' }
    const backdrop = { url: 'https://c0.jdbstatic.com/covers/landscape.jpg', source: 'JavDB' }
    const current = javFilm(code, { poster, backdrop })
    request.mockResolvedValueOnce(new Response(null, { status: 410 })).mockResolvedValueOnce(new Response('mock-image'))
    const view = mount(current)
    await nextTick()
    view.visible()
    await vi.advanceTimersByTimeAsync(0)
    expect(request.mock.calls.map(([url]) => url)).toEqual([poster.url])
    await vi.advanceTimersByTimeAsync(999)
    expect(request).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(view.img()?.src).toBe('blob:cover-test'))
    expect(request.mock.calls.map(([url]) => url)).toEqual([poster.url, backdrop.url])
    expect(await loadImage(view.img()!, 800, 600)).toBe('right center')
    expect(commit).toHaveBeenCalledExactlyOnceWith('poster', { ...backdrop, referer: 'https://javdb.com/' }, undefined)
    expect(lookup).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })
})
