// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { GalleryPicture } from '../../FileItem/gallery'
import type { OriginalImageResult } from '../originalImage'
import type { ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'
import { queryObjects } from 'node:v8'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import * as originalImage from '../originalImage'
import { useFilmGallery } from '../useFilmGallery'
import { useImagePreviewer } from '../useImagePreviewer'

vi.mock('@115master/ui', async importOriginal => ({
  ...await importOriginal<typeof import('@115master/ui')>(),
  useModalAdapter: () => ({ open() {}, settle() {} }),
}))

function makeImage(id: string, name = `${id}.jpg`): Share.Entity.FilesItem {
  return {
    fid: id,
    n: name,
    u: `https://thumb.example/${id}.jpg`,
    pc: id,
    fc: 1,
    m: 0,
    ns: '',
    s: 0,
    t: 0,
    tu: 0,
    play_long: 0,
    current_time: 0,
    sha: '',
    iv: 0,
    ico: 'jpg',
    pid: '0',
    is_top: 0,
    score: 0,
  }
}

function setWidths(el: Element, clientWidth: number, scrollWidth: number) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth })
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scrollWidth })
}

function find<E extends Element = HTMLElement>(selector: string) {
  const node = document.querySelector<E>(selector)
  if (!node)
    throw new Error(`找不到 ${selector}`)
  return node
}

describe('图片预览', () => {
  let scope: ReturnType<typeof effectScope>
  let previewer: ReturnType<typeof useImagePreviewer>
  let resolveLoad: ((value: OriginalImageResult) => void) | undefined

  beforeEach(() => {
    scope = effectScope()
    vi.useFakeTimers()
    vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), { matches: query === '(update: slow)' }))
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    })
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false } },
    })
    Object.defineProperty(Element.prototype, 'animate', {
      configurable: true,
      value: () => ({ finished: Promise.resolve(), finish() {}, cancel() {} }),
    })
    Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: () => Promise.resolve() })
    previewer = scope.run(() => useImagePreviewer({
      createLoader: () => ({
        load: () => new Promise<OriginalImageResult>(resolve => resolveLoad = resolve),
        dispose: vi.fn(),
      }),
    }))!
  })

  afterEach(async () => {
    scope.stop()
    await vi.advanceTimersByTimeAsync(0)
    document.body.replaceChildren()
    resolveLoad = undefined
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    Reflect.deleteProperty(HTMLImageElement.prototype, 'decode')
    Reflect.deleteProperty(Element.prototype, 'animate')
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('混合图集从点击的截帧打开，可用图片预览按钮和键盘翻过第五张', async () => {
    const pictures: GalleryPicture[] = Array.from({ length: 4 }, (_, i) => ({ id: String(i), src: `blob:still-${i}` }))
    pictures.push({ id: 'frame', src: 'blob:frame', seconds: 12 }, { id: 'last', load: async () => 'blob:last' })
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures }), () => '海岸'))!
    gallery.open(4, document.body)
    expect(find('.ui-lightbox-image__content').getAttribute('src')).toBe('blob:frame')
    expect(find('[data-app-image-name]').textContent).toBe('海岸 · 截帧 00:12')
    find('button[aria-label="下一张"]').click()
    await vi.advanceTimersByTimeAsync(0)
    expect(find('.ui-lightbox-image__content').getAttribute('src')).toBe('blob:last')
    expect(find('[data-app-image-position]').textContent).toBe('6/6')
    expect(find<HTMLButtonElement>('[data-app-image-next]').disabled).toBe(true)
    find('.ui-lightbox-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }))
    expect(find('[data-app-image-position]').textContent).toBe('5/6')
    find('button[aria-label="上一张"]').click()
    expect(find('[data-app-image-name]').textContent).toBe('海岸 · 剧照 4')
  })

  it.each([
    { start: 0, away: 'next', back: 'previous' },
    { start: 1, away: 'previous', back: 'next' },
  ])('从第 $start 张往返后按 Escape 返回原缩略图', async ({ start, away, back }) => {
    const pictures = ['a', 'b'].map(id => ({ id, src: `blob:${id}` }))
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures }), () => '海岸'))!
    const trigger = document.body.appendChild(document.createElement('button'))
    gallery.open(start, trigger)
    find<HTMLButtonElement>(`[data-app-image-${away}]`).click()
    const arrow = find<HTMLButtonElement>(`[data-app-image-${back}]`)
    arrow.focus()
    arrow.click()
    expect(arrow.disabled).toBe(true)
    expect(document.activeElement).toBe(find('.app-image-preview'))
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await vi.advanceTimersByTimeAsync(320)
    expect(document.querySelector('.app-image-preview')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('剧照临时读取失败后可在预览器内重试', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('暂不可用')).mockResolvedValue('blob:retry')
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures: [{ id: 'still', load }] }), () => '海岸'))!
    gallery.open(0, document.body)
    await vi.advanceTimersByTimeAsync(0)
    const retry = find('[data-app-image-detail] button')
    expect(retry.textContent).toContain('重试')
    retry.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(find('.ui-lightbox-image__content').getAttribute('src')).toBe('blob:retry')
    expect(document.querySelector('[data-app-image-detail] button')).toBeNull()
  })

  it('前一张剧照失效时按图片身份打开并继续切换', async () => {
    const pictures: GalleryPicture[] = ['a', 'b', 'c'].map(id => ({ id, src: `blob:${id}` }))
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures }), () => '海岸'))!
    const trigger = document.body.appendChild(document.createElement('button'))
    gallery.fail(pictures[0]!)
    gallery.openById('b', trigger)
    expect(find('.ui-lightbox-image__content').getAttribute('src')).toBe('blob:b')
    gallery.fail(pictures[1]!)
    await nextTick()
    expect(find('.ui-lightbox-image__content').getAttribute('src')).toBe('blob:c')
    expect(find('[data-app-image-position]').textContent).toBe('1/1')
    expect(find<HTMLButtonElement>('[data-app-image-next]').hidden).toBe(true)
    expect(find<HTMLButtonElement>('[data-app-image-previous]').hidden).toBe(true)
    gallery.fail(pictures[2]!)
    await nextTick()
    expect(document.querySelector('.app-image-preview')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('本片图集插入新帧时保留当前图，来源撤销时关闭并还焦', async () => {
    const first = { id: 'frame-a', src: 'blob:frame-a', seconds: 20 }
    const second = { id: 'frame-b', src: 'blob:frame-b', seconds: 30 }
    const pictures = shallowRef([first, second])
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures: pictures.value }), () => '海岸'))!
    const trigger = document.body.appendChild(document.createElement('button'))
    gallery.open(0, trigger)
    const image = find('.ui-lightbox-image__content')
    pictures.value = [{ id: 'earlier', src: 'blob:frame-c', seconds: 10 }, first, second]
    await nextTick()
    expect(find('[data-app-image-position]').textContent).toBe('2/3')
    expect(find('.ui-lightbox-image__content')).toBe(image)
    pictures.value = [second]
    await nextTick()
    expect(document.querySelector('.app-image-preview')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('文件行仍在时，撤权关闭的图集和图片请求可回收', async () => {
    class GalleryResource {}
    const source = new AbortController()
    const pictures: GalleryPicture[] = [{
      id: 'still',
      async load(signal) {
        Object.assign(signal, { marker: new GalleryResource() })
        return 'blob:still'
      },
    }]
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures, signal: source.signal }), () => '海岸'))!
    const trigger = document.body.appendChild(document.createElement('button'))
    gallery.open(0, trigger)
    Object.assign(find('.app-image-preview'), { marker: new GalleryResource() })
    await vi.advanceTimersByTimeAsync(0)
    expect(queryObjects(GalleryResource)).toBe(2)

    source.abort()
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.app-image-preview')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    // jsdom 的选择器会缓存最近的查询容器，用另一个预览窗口替换它。
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(trigger.matches(':focus-visible')).toBe(true)
    const item = makeImage('other')
    previewer.open([item], item)
    expect(queryObjects(GalleryResource)).toBe(0)
    expect(gallery.pictures.value).toHaveLength(1)
  })

  it('按需翻到第六张，永久损坏优先递补后一张，中止迟到请求', async () => {
    const load = vi.fn(async () => null)
    const pending = vi.fn((_signal: AbortSignal) => new Promise<Blob>(() => {}))
    const pictures: GalleryPicture[] = Array.from({ length: 5 }, (_, i) => ({ id: String(i), src: `blob:still-${i}` }))
    pictures.push({ id: 'bad', load }, { id: 'last', load: pending })
    const gallery = scope.run(() => useFilmGallery(() => ({ pictures }), () => '海岸'))!
    gallery.open(4, document.body)
    expect(find('[data-app-image-position]').textContent).toBe('5/7')
    expect(load).not.toHaveBeenCalled()
    find('button[aria-label="下一张"]').click()
    await vi.advanceTimersByTimeAsync(0)
    expect(load).toHaveBeenCalledOnce()
    expect(find('[data-app-image-position]').textContent).toBe('6/6')
    expect(pending).toHaveBeenCalledOnce()
    find('button[aria-label="Close"]').click()
    expect(pending.mock.calls[0]?.[0].aborted).toBe(true)
  })

  it('状态刷新不重建同名文件名节点，且仅在文件名被截断时切换展开态', async () => {
    const item = makeImage('img-1', '2026-05-01_IMG_0042_long_filename.HEIC')
    previewer.open([item], item)

    const filename = find('[data-app-image-name]')
    const initialStartEl = find('.app-image-name-start')
    expect(filename.dataset.name).toBe(item.n)
    expect(filename.textContent).toBe(item.n)
    expect(filename.dataset.expanded).toBe('false')

    setWidths(filename, 300, 300)
    setWidths(initialStartEl, 200, 200)
    filename.click()
    expect(filename.dataset.expanded).toBe('false')
    expect(filename.getAttribute('aria-expanded')).toBe('false')

    setWidths(initialStartEl, 120, 260)
    filename.click()
    expect(filename.dataset.expanded).toBe('true')
    expect(filename.getAttribute('aria-expanded')).toBe('true')

    setWidths(initialStartEl, 260, 260)
    filename.click()
    expect(filename.dataset.expanded).toBe('false')
    expect(filename.getAttribute('aria-expanded')).toBe('false')

    await vi.advanceTimersByTimeAsync(160)
    const image = find<HTMLImageElement>('.app-image-preview img')
    resolveLoad?.({ src: image.src, original: true })
    await vi.advanceTimersByTimeAsync(0)

    expect(find('[data-app-image-quality]').getAttribute('aria-label')).toBe('原图')
    expect(filename.firstElementChild).toBe(initialStartEl)
    expect(filename.dataset.name).toBe(item.n)
  })

  describe('交叠下载', () => {
    const first = makeImage('first')
    const second = makeImage('second')
    const detail = () => find('[data-app-image-detail]').textContent
    const click = () => find('button[aria-label="Download"]').click()
    const saved: string[] = []
    const pending: { signal: AbortSignal, finish: () => void, fail: () => void }[] = []

    async function ready() {
      await vi.advanceTimersByTimeAsync(160)
      resolveLoad?.({ original: true, src: 'blob:photo' })
      await vi.advanceTimersByTimeAsync(100)
    }

    beforeEach(async () => {
      pending.length = saved.length = 0
      vi.spyOn(originalImage, 'readOriginalDownload').mockImplementation((_item, _result, signal) => new Promise((resolve, reject) => {
        pending.push({ signal, finish: () => resolve(new Blob()), fail: () => reject(new Error('读取失败')) })
      }))
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        saved.push(this.download)
      })
      vi.stubGlobal('URL', class extends URL {
        static createObjectURL() { return 'blob:download' }
        static revokeObjectURL() {}
      })
      previewer.open([first, second], first)
      await ready()
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('不同文件可同时下载，返回下载中的图片仍显示进度并防止重复请求', async () => {
      click()
      click()
      expect(pending).toHaveLength(1)
      find('[data-app-image-next]').click()
      await ready()
      expect(detail()).toBe('')
      click()
      expect(pending).toHaveLength(2)
      expect(detail()).toBe('正在下载原图')
      find('[data-app-image-previous]').click()
      await ready()
      click()
      expect(pending).toHaveLength(2)
      expect(detail()).toBe('正在下载原图')
      pending[1]!.finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(detail()).toBe('正在下载原图')
      pending[0]!.finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(detail()).toBe('')
      expect(saved).toEqual([second.n, first.n])
    })

    it('失败只在所属图片提示，重试和其他下载随窗口一起取消', async () => {
      click()
      find('[data-app-image-next]').click()
      await ready()
      click()
      pending[0]!.fail()
      await vi.advanceTimersByTimeAsync(0)
      expect(detail()).toBe('正在下载原图')
      find('[data-app-image-previous]').click()
      await ready()
      expect(detail()).toContain('下载失败')
      click()
      expect(pending).toHaveLength(3)
      expect(detail()).toBe('正在下载原图')
      previewer.close()
      for (const request of pending.slice(1)) {
        expect(request.signal.aborted).toBe(true)
        request.finish()
      }
      await vi.advanceTimersByTimeAsync(0)
      expect(saved).toEqual([])
    })
  })

  it('仅有预览时下载按钮不能将预览另存为原图或打开新标签', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    try {
      const item = makeImage('preview')
      previewer.open([item], item)
      await vi.advanceTimersByTimeAsync(160)
      resolveLoad?.({ original: false, src: item.u })
      await vi.advanceTimersByTimeAsync(0)
      find('button[aria-label="Download"]').click()
      await vi.advanceTimersByTimeAsync(0)
      expect(click).not.toHaveBeenCalled()
      expect(find('[data-app-image-detail]').textContent).toContain('下载')
    }
    finally {
      click.mockRestore()
    }
  })

  it('直接使用已经加载的原图节点，翻走后不清空缓存节点', async () => {
    const item = makeImage('photo')
    previewer.open([item, makeImage('other')], item)
    await vi.advanceTimersByTimeAsync(160)
    const image = new Image()
    image.src = 'https://cdn.example/photo.jpg'
    Object.defineProperty(image, 'complete', { value: true })
    resolveLoad?.({ src: image.src, original: true, image })
    await vi.advanceTimersByTimeAsync(100)
    expect(find('.ui-lightbox-image__content')).toBe(image)
    expect(image.alt).toBe(item.n)
    find('[data-app-image-next]').click()
    await vi.advanceTimersByTimeAsync(100)
    expect(image.isConnected).toBe(false)
    expect(image.src).toBe('https://cdn.example/photo.jpg')
  })

  it('原图显示失败时仅通知对应缓存，保留预览图和错误入口', async () => {
    const item = makeImage('failed')
    const onDisplayFailure = vi.fn()
    previewer.open([item], item)
    await vi.advanceTimersByTimeAsync(160)
    const image = find<HTMLImageElement>('.ui-lightbox-image__content')
    const previewSrc = image.src
    Object.defineProperty(HTMLImageElement.prototype, 'decode', {
      configurable: true,
      value: () => Promise.reject(new Error('decode failed')),
    })
    resolveLoad?.({ src: 'blob:failed-original', original: true, onDisplayFailure })
    await vi.advanceTimersByTimeAsync(0)

    expect(onDisplayFailure).toHaveBeenCalledOnce()
    expect(image.src).toBe(previewSrc)
    expect(find('[data-app-image-quality]').hidden).toBe(true)
    expect(find('[data-app-image-warning]').hidden).toBe(false)
  })

  it('前插相邻页后显示上一张，保持图片、文件名和位置同步', async () => {
    const first = makeImage('first')
    const previous = makeImage('previous')
    const current = makeImage('current')
    const controller = new AbortController()
    let hasPrevious = true
    const source: ImagePreviewSource = {
      initial: [current],
      initialPage: 2,
      totalPages: 2,
      get hasPrevious() { return hasPrevious },
      hasNext: false,
      signal: controller.signal,
      load: vi.fn(async () => {
        hasPrevious = false
        return { items: [first, previous], page: 1, hasMore: false }
      }),
      dispose: vi.fn(() => controller.abort()),
    }
    previewer.open([current], current, source)
    expect(find('[data-app-image-position]').textContent).toBe('…/…')

    find('[data-app-image-previous]').click()
    await vi.advanceTimersByTimeAsync(0)

    expect(source.load).toHaveBeenCalledExactlyOnceWith(-1, expect.any(AbortSignal))
    expect(find('[data-app-image-name]').textContent).toBe(previous.n)
    expect(find(`img[alt="${previous.n}"]`).closest('.ui-lightbox__stage')).not.toBeNull()
    expect(find('[data-app-image-position]').textContent).toBe('2/3')

    find('[data-app-image-next]').click()
    expect(find('[data-app-image-name]').textContent).toBe(current.n)
    expect(find('[data-app-image-position]').textContent).toBe('3/3')

    controller.abort()
    expect(previewer.isOpen.value).toBe(false)
    expect(source.dispose).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(0)
    expect(document.querySelector('.app-image-preview')).toBeNull()
  })
})
