// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

const showSpy = vi.fn()

vi.mock('@fancyapps/ui/dist/fancybox/', () => ({
  Fancybox: {
    show: (...args: unknown[]) => showSpy(...args),
  },
}))

vi.mock('@115master/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@115master/ui')>()
  return {
    ...actual,
    useModalAdapter: () => ({ open: vi.fn(), settle: vi.fn() }),
    useReducedMotion: () => ref(false),
  }
})

const { useImagePreviewer } = await import('../useImagePreviewer')

function makeImage(id: string, name: string): Share.Entity.FilesItem {
  return {
    fid: id,
    n: name,
    u: `https://thumb.example/${id}.jpg`,
    pc: id,
    fc: 1,
  } as unknown as Share.Entity.FilesItem
}

function setWidths(el: Element, clientWidth: number, scrollWidth: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth })
}

describe('useImagePreviewer filename controls', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    showSpy.mockReset()
  })

  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('状态刷新不重建同名文件名节点，且仅在文件名被截断时切换展开态', async () => {
    let container!: HTMLDivElement
    let closeHandler: (() => void) | undefined

    showSpy.mockImplementation((_slides: unknown, options: {
      Carousel: { Toolbar: { items: { imageStatus: { tpl: string } } } }
      on: { ready: (api: unknown) => void, close: () => void }
    }) => {
      container = document.createElement('div')
      container.innerHTML = options.Carousel.Toolbar.items.imageStatus.tpl
      document.body.append(container)
      closeHandler = options.on.close
      const api = {
        getContainer: () => container,
        getOptions: () => options,
        getCarousel: () => undefined,
        getSlide: () => undefined,
        close: () => closeHandler?.(),
        destroy: vi.fn(),
      }
      options.on.ready(api)
      return api
    })

    let resolveLoad!: (value: { src: string, original: boolean }) => void
    const load = vi.fn(() => new Promise<{ src: string, original: boolean }>((resolve) => {
      resolveLoad = resolve
    }))

    type Loader = ReturnType<NonNullable<NonNullable<Parameters<typeof useImagePreviewer>[0]>['createLoader']>>
    const scope = effectScope()
    const previewer = scope.run(() => useImagePreviewer({
      createLoader: () => ({
        load,
        dispose: vi.fn(),
        has: () => false,
        preload: vi.fn(),
        cancelPreload: vi.fn(),
        prune: vi.fn(),
      }) as unknown as Loader,
    }))!

    const item = makeImage('img-1', '2026-05-01_IMG_0042_long_filename.HEIC')
    previewer.open([item], item)

    const filename = container.querySelector<HTMLElement>('[data-app-image-name]')!
    const initialStartEl = filename.firstElementChild!
    expect(filename.dataset.name).toBe(item.n)
    expect(filename.textContent).toBe(item.n)
    expect(filename.dataset.expanded).toBe('false')

    // 未截断时点击不进入展开态
    setWidths(filename, 300, 300)
    setWidths(initialStartEl, 200, 200)
    filename.click()
    expect(filename.dataset.expanded).toBe('false')
    expect(filename.getAttribute('aria-expanded')).toBe('false')

    // 截断时点击展开，展开后即使不再溢出仍可点击收起
    setWidths(initialStartEl, 120, 260)
    filename.click()
    expect(filename.dataset.expanded).toBe('true')
    expect(filename.getAttribute('aria-expanded')).toBe('true')

    setWidths(initialStartEl, 260, 260)
    filename.click()
    expect(filename.dataset.expanded).toBe('false')
    expect(filename.getAttribute('aria-expanded')).toBe('false')

    // 原图加载完成触发 updateControls() 刷新状态，不应替换已有文件名 DOM 节点
    await vi.advanceTimersByTimeAsync(200)
    resolveLoad({ src: 'https://orig.example/img-1.jpg', original: true })
    await Promise.resolve()
    await Promise.resolve()

    expect(filename.firstElementChild).toBe(initialStartEl)
    expect(filename.dataset.name).toBe(item.n)

    scope.stop()
  })
})
