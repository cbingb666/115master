// @vitest-environment jsdom
import type { LibraryFilm, LibraryVersion } from '../model'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import FilmCover from '../components/FilmCover'

const { capture, session } = vi.hoisted(() => ({
  capture: vi.fn<(version: LibraryVersion, signal: AbortSignal) => Promise<Blob | undefined>>(),
  session: { value: new AbortController().signal },
}))

vi.mock('../coverFrames', () => ({ captureLibraryCover: capture }))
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

const cleanups = new Set<() => void>()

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
  vi.stubGlobal('IntersectionObserver', CoverObserver)
  vi.stubGlobal('URL', Object.assign(class extends URL {}, {
    createObjectURL: vi.fn(() => 'blob:cover-test'),
    revokeObjectURL: vi.fn(),
  }))
})

afterEach(() => {
  for (const dispose of cleanups)
    dispose()
  vi.unstubAllGlobals()
})

describe('影库封面', () => {
  it('首帧显示设计封面，海报请求成功时淡入且从不取帧', async () => {
    const view = mount(film({ posterUrl: '/mock-poster.jpg' }))
    expect(view.root.textContent).toBe('冬日漫游第 03 集')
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
    expect(view.root.textContent).toBe('冬日漫游第 03 集')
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
    expect(first.root.textContent).toBe('DEMO-123')
    first.img()!.dispatchEvent(new Event('error'))
    await nextTick()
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
    expect(view.root.textContent).toBe('另一部电影')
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
})
