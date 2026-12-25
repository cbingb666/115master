// @vitest-environment jsdom

import type { AppModalOpenOptions } from '@/app/modal'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'
import { useFileInfoAction } from '../useFileInfoAction'

const mocks = vi.hoisted(() => ({ open: vi.fn(), getFileInfo: vi.fn(), getFilesVideo: vi.fn(), getFilesImage: vi.fn(), push: vi.fn() }))
vi.mock('@/app/modal', () => ({ useAppModal: () => ({ open: mocks.open }) }))
vi.mock('@/app/router', () => ({ router: { push: mocks.push } }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFileInfo: mocks.getFileInfo }, video: { getFilesVideo: mocks.getFilesVideo }, image: { getFilesImage: mocks.getFilesImage } } }))

const apps: ReturnType<typeof createApp>[] = []
const views: HTMLDivElement[] = []
const images: HTMLImageElement[] = []
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('Image', class {
    constructor() {
      const image = document.createElement('img')
      images.push(image)
      return image
    }
  })
  mocks.open.mockImplementation((options: AppModalOpenOptions) => {
    const host = document.createElement('div')
    const app = createApp({ render: () => typeof options.content === 'function' ? options.content() : options.content })
    app.mount(host)
    apps.push(app)
    views.push(host)
    let settle: () => void = () => {}
    const closed = new Promise<void>((resolve) => {
      settle = resolve
    })
    return { close: vi.fn(() => settle()), closed }
  })
})
afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  views.splice(0)
  images.splice(0)
  vi.unstubAllGlobals()
})

function finishImage(image: HTMLImageElement, width = 4032, height = 3024) {
  Object.defineProperties(image, { naturalWidth: { value: width }, naturalHeight: { value: height } })
  image.dispatchEvent(new Event('load'))
}

it('reads original image dimensions and preserves captured image identity', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1, pick_code: 'server-image', file_size: '1024' } })
  mocks.getFilesImage.mockResolvedValue({ state: true, data: { source_url: 'https://example.com/original.jpg', url: 'https://example.com/preview.jpg' } })
  const { action } = setup()
  const target = { id: '1', n: '照片.JPG', fc: 1 as const, ico: 'JPG', pc: 'captured' }
  action.showInfo(target)
  target.pc = 'other'
  await vi.waitFor(() => expect(images).toHaveLength(1))
  expect(images[0]!.src).toBe('https://example.com/original.jpg')
  expect(views[0]!.textContent).toContain('正在读取图片信息…')
  finishImage(images[0]!)
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('4032 × 3024 px'))
  expect(views[0]!.textContent).toContain('JPEG 图片')
  expect(views[0]!.textContent).toContain('1 KB')
  expect(mocks.getFilesImage).toHaveBeenCalledWith({ pickcode: 'server-image' }, expect.any(AbortSignal))
})

it('ignores preview-only URLs for dimensions and retries only image information', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  mocks.getFilesImage.mockResolvedValueOnce({ state: true, data: { url: 'https://example.com/thumbnail.jpg' } })
    .mockResolvedValueOnce({ state: true, data: { origin_url: 'https://example.com/original.jpg' } })
  const { action } = setup()
  action.showInfo({ id: '1', n: '照片.jpg', fc: 1, pc: 'image' })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('未提供原图地址'))
  expect(images).toHaveLength(0)
  expect(views[0]!.querySelector('img')).toBeNull()
  expect(views[0]!.querySelector('[data-app-file-info-field="分辨率"]')?.textContent).toBe('未知')
  views[0]!.querySelector<HTMLButtonElement>('[aria-label="重试读取图片信息"]')!.click()
  await vi.waitFor(() => expect(images).toHaveLength(1))
  finishImage(images[0]!)
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('4032 × 3024 px'))
  expect(mocks.getFileInfo).toHaveBeenCalledOnce()
  expect(mocks.getFilesImage).toHaveBeenCalledTimes(2)
})

it('falls back to the uncompressed image after a source decode failure', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  mocks.getFilesImage.mockResolvedValue({ state: true, data: { source_url: 'https://example.com/source.heic', origin_url: 'https://example.com/original.jpg' } })
  const { action } = setup()
  action.showInfo({ id: '1', n: '照片.heic', fc: 1, pc: 'image' })
  await vi.waitFor(() => expect(images).toHaveLength(1))
  images[0]!.dispatchEvent(new Event('error'))
  await vi.waitFor(() => expect(images).toHaveLength(2))
  finishImage(images[1]!)
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('4032 × 3024 px'))
  expect(views[0]!.querySelector('img')).toBeNull()
})

it('recognizes a thumbnail without an extension and uses the captured list pickcode', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  mocks.getFilesImage.mockResolvedValue({ state: true, data: { source_url: 'https://example.com/image' } })
  const { action } = setup()
  action.showItemInfo({ fid: 'image', n: '图片', fc: 1, u: 'https://example.com/thumb', pc: 'captured' } as Parameters<typeof action.showItemInfo>[0])
  await vi.waitFor(() => expect(images).toHaveLength(1))
  finishImage(images[0]!)
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('4032 × 3024 px'))
  expect(mocks.getFilesImage).toHaveBeenCalledWith({ pickcode: 'captured' }, expect.any(AbortSignal))
  expect(views[0]!.querySelector('[data-app-file-info-field="类型"]')?.textContent).toBe('图片')
})

it('does not start decoding when image metadata arrives after closing', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  let finish: (value: unknown) => void = () => {}
  mocks.getFilesImage.mockImplementation(() => new Promise(resolve => finish = resolve))
  const { action } = setup()
  action.showInfo({ id: '1', n: '照片.jpg', fc: 1, pc: 'image' })
  await vi.waitFor(() => expect(mocks.getFilesImage).toHaveBeenCalledOnce())
  action.closeInfo()
  finish({ state: true, data: { source_url: 'https://example.com/original.jpg' } })
  await Promise.resolve()
  expect(images).toHaveLength(0)
})

it('keeps basic image attributes when the pickcode is missing', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1, file_size: '1024' } })
  const { action } = setup()
  action.showInfo({ id: '1', n: '照片.jpg', fc: 1 })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('缺少图片提取码'))
  expect(views[0]!.textContent).toContain('1 KB')
  expect(views[0]!.querySelector('[data-app-file-info-field="分辨率"]')?.textContent).toBe('未知')
  expect(mocks.getFilesImage).not.toHaveBeenCalled()
})

it.each(['close', 'inactive', 'unmount', 'replace'] as const)('cancels image decoding and ignores late dimensions on %s', async (event) => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  mocks.getFilesImage.mockResolvedValue({ state: true, data: { source_url: 'https://example.com/original.jpg', origin_url: 'https://example.com/fallback.jpg' } })
  const context = setup()
  context.action.showInfo({ id: '1', n: '照片.jpg', fc: 1, pc: 'image' })
  await vi.waitFor(() => expect(images).toHaveLength(1))
  const signal = mocks.getFilesImage.mock.calls[0]![1] as AbortSignal
  if (event === 'close')
    context.action.closeInfo()
  if (event === 'inactive')
    context.active.value = false
  if (event === 'unmount')
    context.app.unmount()
  if (event === 'replace')
    context.action.showInfo({ id: '2', n: '其他.txt', fc: 1 })
  expect(signal.aborted).toBe(true)
  expect(images[0]!.getAttribute('src')).toBeNull()
  finishImage(images[0]!)
  await Promise.resolve()
  expect(views[0]!.textContent).not.toContain('4032 × 3024')
  expect(images).toHaveLength(1)
})

it.each([
  { id: '1', n: '目录.jpg', fc: 0 as const, ico: 'jpg', u: 'https://example.com/cover.jpg' },
  { id: '2', n: '视频.mp4', fc: 1 as const, iv: 1, u: 'https://example.com/cover.jpg' },
  { id: '3', n: '文档.txt', fc: 1 as const },
])('does not request image data for folders, videos or ordinary files: $n', async (item) => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: item.fc } })
  const { action } = setup()
  action.showInfo(item)
  await vi.waitFor(() => expect(views[0]!.querySelector('section[aria-label="文件属性"]')?.getAttribute('aria-busy')).not.toBe('true'))
  expect(views[0]!.textContent).toContain(item.fc === 0 ? '文件夹 ID' : '文件 ID')
  expect(mocks.getFilesImage).not.toHaveBeenCalled()
  expect(views[0]!.querySelectorAll('[data-app-file-info-field="分辨率"]')).toHaveLength(item.n === '视频.mp4' ? 1 : 0)
})

function setup() {
  const active = ref(true)
  let action: ReturnType<typeof useFileInfoAction>
  const app = createApp({ setup() {
    action = useFileInfoAction(active)
    return () => h('div')
  } })
  app.mount(document.createElement('div'))
  apps.push(app)
  return { get action() {
    return action!
  }, active, app }
}

it('navigates to each parent directory from the location path', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1, paths: [
    { file_id: '0', file_name: '根目录' },
    { file_id: '10', file_name: '旅行' },
    { file_id: '20', file_name: '照片' },
  ] } })
  const { action } = setup()
  action.showInfo({ id: '1', n: '照片.jpg', fc: 1 })
  await vi.waitFor(() => expect(views[0]!.querySelector('[data-app-file-info-field="所在位置"]')).not.toBeNull())
  const location = views[0]!.querySelector('[data-app-file-info-field="所在位置"]')!
  const links = location.querySelectorAll<HTMLButtonElement>('button')
  expect(Array.from(links, link => link.textContent?.trim())).toEqual(['/', '旅行', '照片'])
  links.forEach(link => link.click())
  expect(mocks.push.mock.calls.map(call => call[0])).toEqual([
    { name: 'drive', params: { cid: '' } },
    { name: 'drive', params: { cid: '10' } },
    { name: 'drive', params: { cid: '20' } },
  ])
})

it('opens immediately, captures the target and retries business failures', async () => {
  mocks.getFileInfo.mockResolvedValueOnce({ state: false, message: '文件不存在' })
    .mockResolvedValueOnce({ state: true, data: { file_name: '已恢复.txt', file_category: 1, size: '1KB' } })
  const { action } = setup()
  const target = { id: '1', n: '原名.txt', fc: 1 as const }
  action.showInfo(target)
  target.id = '2'
  expect(views[0]!.textContent).toContain('正在读取文件信息…')
  expect(mocks.open.mock.calls[0]![0]).toMatchObject({ title: '文件信息', size: 'lg', history: true, showConfirm: false })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('文件不存在'))
  views[0]!.querySelector<HTMLButtonElement>('[aria-label="重试读取信息"]')!.click()
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('已恢复.txt'))
  expect(mocks.getFileInfo.mock.calls.map(call => call[0])).toEqual([{ cid: '1' }, { cid: '1' }])
})

it.each(['close', 'inactive', 'unmount'] as const)('cancels and ignores late data on %s', async (event) => {
  let finish: (value: unknown) => void = () => {}
  mocks.getFileInfo.mockImplementation(() => new Promise((resolve) => {
    finish = resolve
  }))
  const context = setup()
  context.action.showInfo({ id: '3', n: '旅行', fc: 0 })
  const signal = mocks.getFileInfo.mock.calls[0]![1] as AbortSignal
  if (event === 'close')
    context.action.closeInfo()
  if (event === 'inactive')
    context.active.value = false
  if (event === 'unmount')
    context.app.unmount()
  await vi.waitFor(() => expect(signal.aborted).toBe(true))
  finish({ state: true, data: { file_name: '迟到的响应' } })
  await Promise.resolve()
  expect(views[0]!.textContent).not.toContain('迟到的响应')
})

it('cancels via the dialog close action and rereads when reopened', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 0, file_name: '旅行' } })
  const { action } = setup()
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  const options = mocks.open.mock.calls[0]![0] as AppModalOpenOptions
  if (options.surface !== 'drawer')
    options.onCancel?.()
  expect((mocks.getFileInfo.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)
})

it('does not request root or targets from an inactive visit', () => {
  const { action, active } = setup()
  action.showInfo({ id: '0', n: '根目录', fc: 0 })
  active.value = false
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  expect(mocks.open).not.toHaveBeenCalled()
  expect(mocks.getFileInfo).not.toHaveBeenCalled()
})

it('closes through the header icon without a footer action', () => {
  mocks.getFileInfo.mockImplementation(() => new Promise(() => {}))
  const { action } = setup()
  action.showInfo({ id: '3', n: '旅行', fc: 0 })
  expect(mocks.open.mock.calls[0]![0]).toMatchObject({ showConfirm: false, showCancel: false })
  views[0]!.querySelector<HTMLButtonElement>('[aria-label="关闭"]')!.click()
  expect((mocks.getFileInfo.mock.calls[0]![1] as AbortSignal).aborted).toBe(true)
})

it('loads current video attributes using the server pickcode and preserves the captured target', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_name: '测试.mp4', file_category: 1, pick_code: 'server' } })
  mocks.getFilesVideo.mockResolvedValue({ state: true, play_long: '10', width: '1280', height: '720' })
  const { action } = setup()
  const target = { id: '1', n: '原名.mp4', fc: 1 as const, iv: 1, pc: 'old' }
  action.showInfo(target)
  target.pc = 'other-video'
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('1280 × 720'))
  expect(views[0]!.textContent).toContain('00:10')
  expect(mocks.getFilesVideo).toHaveBeenCalledWith({ pickcode: 'server', share_id: '0', local: '1' }, expect.any(AbortSignal))
})

it('keeps base attributes on video failure and retries only the video request', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_name: '测试.mp4', file_category: 1, pick_code: 'video' } })
  mocks.getFilesVideo.mockResolvedValueOnce({ state: false, message: '视频信息读取失败' })
    .mockResolvedValueOnce({ state: true, play_long: 10, width: 1280, height: 720 })
  const { action } = setup()
  action.showInfo({ id: '1', n: '测试.mp4', fc: 1, iv: 1 })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('视频信息读取失败'))
  expect(views[0]!.textContent).toContain('测试.mp4')
  views[0]!.querySelector<HTMLButtonElement>('[aria-label="重试读取视频信息"]')!.click()
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('1280 × 720'))
  expect(mocks.getFileInfo).toHaveBeenCalledOnce()
  expect(mocks.getFilesVideo).toHaveBeenCalledTimes(2)
})

it.each(['close', 'inactive', 'unmount', 'replace'] as const)('cancels the video request and ignores late data on %s', async (event) => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_name: '测试.mp4', file_category: 1, pick_code: 'video' } })
  let finish: (value: unknown) => void = () => {}
  mocks.getFilesVideo.mockImplementation(() => new Promise((resolve) => {
    finish = resolve
  }))
  const context = setup()
  context.action.showInfo({ id: '1', n: '测试.mp4', fc: 1, iv: 1 })
  await vi.waitFor(() => expect(mocks.getFilesVideo).toHaveBeenCalledOnce())
  const signal = mocks.getFilesVideo.mock.calls[0]![1] as AbortSignal
  if (event === 'close')
    context.action.closeInfo()
  if (event === 'inactive')
    context.active.value = false
  if (event === 'unmount')
    context.app.unmount()
  if (event === 'replace')
    context.action.showInfo({ id: '2', n: '其他.txt', fc: 1 })
  expect(signal.aborted).toBe(true)
  finish({ state: true, play_long: '10', width: '1280', height: '720' })
  await Promise.resolve()
  expect(views[0]!.textContent).not.toContain('1280 × 720')
})

it('does not request video metadata for ordinary files or folders', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1, pick_code: 'file' } })
  const { action } = setup()
  action.showInfo({ id: '1', n: 'file.txt', fc: 1 })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('文件 ID'))
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 0, pick_code: 'folder' } })
  action.showInfo({ id: '2', n: '视频', fc: 0, iv: 1 })
  await vi.waitFor(() => expect(views[1]!.textContent).toContain('文件夹 ID'))
  expect(mocks.getFilesVideo).not.toHaveBeenCalled()
})

it('uses the selected video identity and pickcode when details omit the pickcode', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  mocks.getFilesVideo.mockResolvedValue({ state: true })
  const { action } = setup()
  action.showItemInfo({ fid: 'file', cid: 'parent', n: '测试.mp4', fc: 1, iv: 1, pc: 'captured' } as Parameters<typeof action.showItemInfo>[0])
  await vi.waitFor(() => expect(mocks.getFilesVideo).toHaveBeenCalledWith({ pickcode: 'captured', share_id: '0', local: '1' }, expect.any(AbortSignal)))
  expect(mocks.getFileInfo).toHaveBeenCalledWith({ cid: 'file' }, expect.any(AbortSignal))
  expect(views[0]!.textContent).toMatch(/分辨率\s*未知/)
})

it('shows unknown video metadata with an explanation when no pickcode is available', async () => {
  mocks.getFileInfo.mockResolvedValue({ state: true, data: { file_category: 1 } })
  const { action } = setup()
  action.showInfo({ id: '1', n: '测试.mp4', fc: 1, iv: 1 })
  await vi.waitFor(() => expect(views[0]!.textContent).toContain('缺少视频提取码'))
  expect(views[0]!.textContent).toMatch(/视频时长\s*未知/)
  expect(mocks.getFilesVideo).not.toHaveBeenCalled()
})
