// @vitest-environment jsdom

import { createToastService, ToastHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import FileInfo from '../FileInfo'

const apps: ReturnType<typeof createApp>[] = []
afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.unstubAllGlobals()
})

function mount(props: InstanceType<typeof FileInfo>['$props']) {
  const host = document.createElement('div')
  const toastService = createToastService()
  const app = createApp({ render: () => h(ToastHost, { service: toastService }, () => h(FileInfo, props)) })
  app.mount(host)
  apps.push(app)
  return host
}

const item = { id: '9007199254740993', n: '旅行.txt', fc: 1 as const, ico: 'txt' }

it('shows exact zero bytes, authoritative names and parent paths without inventing dates', async () => {
  const copy = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } })
  const host = mount({ item, state: { loading: false, data: {
    file_name: '最新.txt',
    file_category: 1,
    file_size: '0',
    sha1: 'A'.repeat(40),
    paths: [{ file_id: '0', file_name: '根目录' }, { file_id: '2', file_name: '旅行' }],
  } } })
  expect(host.textContent).toContain('最新.txt')
  expect(host.textContent).toContain('0 KB（0 字节）')
  expect(host.textContent).toContain('/旅行')
  expect(host.textContent).toContain('未知')
  host.querySelector<HTMLButtonElement>('[aria-label="复制完整路径"]')!.click()
  await nextTick()
  expect(copy).toHaveBeenCalledWith('/旅行/最新.txt')
  await vi.waitFor(() => expect(host.querySelector('[data-ui-toast][data-ui-toast-type="success"]')?.textContent).toContain('已复制完整路径'))
})

it('shows server folder counts including zero and formatted sizes', () => {
  const host = mount({ item: { id: '2', n: '旅行', fc: 0 }, state: { loading: false, data: {
    file_name: '旅行',
    file_category: 0,
    size: '43.16GB',
    count: '0',
    folder_count: 5,
    paths: [{ file_id: '0', file_name: '根目录' }],
  } } })
  expect(host.textContent).toContain('43.16GB')
  expect(host.textContent).toMatch(/文件数\s*0/)
  expect(host.textContent).toMatch(/文件夹数\s*5/)
  expect(host.querySelector('[aria-label="复制 SHA1"]')).toBeNull()
})

it('keeps unknown counts distinct from zero and does not treat missing paths as root', () => {
  const host = mount({ item: { id: '2', n: '旅行', fc: 0 }, state: { loading: false, data: { file_category: 0 } } })
  expect(host.textContent).toMatch(/文件数\s*未知/)
  expect(host.querySelector('[aria-label="复制完整路径"]')).toBeNull()
})

function rowValueCell(host: HTMLElement, label: string) {
  const dt = Array.from(host.querySelectorAll('dl dt')).find(node => node.textContent === label)
  return dt?.nextElementSibling as HTMLElement | null
}

it('shows folder loading skeletons immediately and exposes retry after an error', () => {
  const pending = mount({ item: { id: '2', n: '旅行', fc: 0 }, state: { loading: true } })
  expect(pending.querySelector('section')?.getAttribute('aria-busy')).toBe('true')
  const status = pending.querySelector('[role="status"].sr-only')
  expect(status?.textContent).toBe('正在读取文件夹信息与统计…')
  expect(pending.querySelector('[data-app-file-info-field="名称"]')?.textContent).toBe('旅行')
  expect(pending.querySelector('[data-app-file-info-field="类型"]')?.textContent).toBe('文件夹')
  expect(pending.querySelector('[data-app-file-info-field="文件夹 ID"]')?.textContent).toBe('2')
  for (const label of ['大小', '所在位置', '完整路径', '文件数', '文件夹数', '创建时间', '修改时间', '上次打开时间', '提取码']) {
    const skeleton = rowValueCell(pending, label)?.querySelector('[data-ui-skeleton]')
    expect(skeleton?.getAttribute('data-shape')).toBe('line')
    expect(skeleton?.getAttribute('aria-hidden')).toBe('true')
  }
  expect(pending.querySelectorAll('[data-ui-skeleton]')).toHaveLength(9)
  expect(pending.querySelector('[aria-label="复制完整路径"]')).toBeNull()
  expect(pending.querySelector('[aria-label="复制提取码"]')).toBeNull()
  expect(pending.textContent).not.toContain('SHA1')
  const retry = vi.fn()
  const host = mount({ item, state: { loading: false, error: '文件不存在' }, onRetry: retry })
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(host.textContent).toContain('文件不存在')
  host.querySelector<HTMLButtonElement>('[aria-label="重试读取信息"]')!.click()
  expect(retry).toHaveBeenCalledOnce()
})

it('shows file primary loading skeletons matching ordinary, video, and image rows', () => {
  const ordinary = mount({ item, state: { loading: true } })
  expect(ordinary.querySelector('section')?.getAttribute('aria-busy')).toBe('true')
  expect(ordinary.querySelector('[role="status"].sr-only')?.textContent).toBe('正在读取文件信息…')
  expect(ordinary.querySelector('[data-app-file-info-field="名称"]')?.textContent).toBe('旅行.txt')
  expect(ordinary.querySelector('[data-app-file-info-field="类型"]')?.textContent).toBe('TXT 文件')
  expect(ordinary.querySelector('[data-app-file-info-field="文件 ID"]')?.textContent).toBe('9007199254740993')
  for (const label of ['大小', '所在位置', '完整路径', '创建时间', '修改时间', '上次打开时间', '提取码', 'SHA1']) {
    const skeleton = rowValueCell(ordinary, label)?.querySelector('[data-ui-skeleton]')
    expect(skeleton?.getAttribute('data-shape')).toBe('line')
    expect(skeleton?.getAttribute('aria-hidden')).toBe('true')
  }
  expect(ordinary.querySelectorAll('[data-ui-skeleton]')).toHaveLength(8)
  expect(ordinary.querySelector('[aria-label="复制完整路径"]')).toBeNull()
  expect(ordinary.querySelector('[aria-label="复制提取码"]')).toBeNull()
  expect(ordinary.querySelector('[aria-label="复制 SHA1"]')).toBeNull()
  expect(ordinary.textContent).not.toContain('像素尺寸')
  expect(ordinary.textContent).not.toContain('视频时长')

  const videoPending = mount({ item: { id: '3', n: '旅行.mp4', fc: 1, ico: 'mp4', iv: 1 }, state: { loading: true, video: { loading: false } } })
  expect(rowValueCell(videoPending, '视频时长')?.querySelector('[data-ui-skeleton]')).not.toBeNull()
  expect(rowValueCell(videoPending, '分辨率')?.querySelector('[data-ui-skeleton]')).not.toBeNull()
  expect(videoPending.querySelectorAll('[data-ui-skeleton]')).toHaveLength(10)

  const imagePending = mount({ item: { id: '4', n: '照片.jpg', fc: 1, ico: 'jpg' }, state: { loading: true, image: { loading: false } } })
  expect(rowValueCell(imagePending, '像素尺寸')?.querySelector('[data-ui-skeleton]')).not.toBeNull()
  expect(imagePending.querySelectorAll('[data-ui-skeleton]')).toHaveLength(9)
})

it('reports clipboard failure without closing the information', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
  const host = mount({ item, state: { loading: false } })
  host.querySelector<HTMLButtonElement>('[aria-label="复制名称"]')!.click()
  await vi.waitFor(() => expect(host.querySelector('[data-ui-toast][data-ui-toast-type="error"]')?.textContent).toContain('复制失败，请手动选择文本复制'))
  expect(host.textContent).toContain('旅行.txt')
})

it('shows video duration and resolution without codec or bitrate rows', () => {
  const host = mount({ item, state: { loading: false, data: { file_category: 1 }, video: {
    loading: false,
    data: { play_long: '3670', width: 1280, height: '720' },
  } } })
  expect(host.textContent).toMatch(/视频时长\s*01:01:10/)
  expect(host.textContent).toMatch(/分辨率\s*1280 × 720/)
  expect(host.textContent).not.toMatch(/编码|码率/)
})

it.each([
  { play_long: 0, width: '0', height: 720, duration: '00:00' },
  { play_long: '', width: '', height: 720, duration: '未知' },
  { play_long: -1, width: 'invalid', height: 720, duration: '未知' },
  { play_long: 'Infinity', width: 1280, height: '', duration: '未知' },
  { play_long: undefined, width: undefined, height: undefined, duration: '未知' },
])('keeps invalid or missing video values unknown: %j', (data) => {
  const host = mount({ item, state: { loading: false, data: { file_category: 1 }, video: { loading: false, data } } })
  expect(host.querySelector('[data-app-file-info-field="视频时长"]')?.textContent).toBe(data.duration)
  expect(host.querySelector('[data-app-file-info-field="分辨率"]')?.textContent).toBe('未知')
})

it('keeps basic attributes visible with inline skeletons during video loading and retryable failure', () => {
  const pending = mount({ item, state: { loading: false, data: { file_category: 1 }, video: { loading: true } } })
  expect(pending.querySelector('section')?.getAttribute('aria-busy')).toBe('true')
  expect(pending.querySelector('[role="status"].sr-only')?.textContent).toBe('正在读取视频信息…')
  expect(pending.textContent).toContain('旅行.txt')
  expect(pending.textContent).not.toContain('读取中…')
  for (const label of ['视频时长', '分辨率']) {
    const skeleton = rowValueCell(pending, label)?.querySelector('[data-ui-skeleton]')
    expect(skeleton?.getAttribute('data-shape')).toBe('line')
    expect(skeleton?.getAttribute('aria-hidden')).toBe('true')
  }
  expect(pending.querySelectorAll('[data-ui-skeleton]')).toHaveLength(2)

  const resolved = mount({ item, state: { loading: false, data: { file_category: 1 }, video: { loading: false, data: { play_long: 90, width: 1920, height: 1080 } } } })
  expect(resolved.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(resolved.querySelector('[data-app-file-info-field="视频时长"]')?.textContent).toBe('01:30')
  expect(resolved.querySelector('[data-app-file-info-field="分辨率"]')?.textContent).toBe('1920 × 1080')

  const retry = vi.fn()
  const failed = mount({ item, state: { loading: false, data: { file_category: 1 }, video: { loading: false, error: '视频信息暂时不可用' } }, onRetryVideo: retry })
  expect(failed.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(failed.textContent).toContain('旅行.txt')
  expect(failed.textContent).toContain('视频信息暂时不可用')
  failed.querySelector<HTMLButtonElement>('[aria-label="重试读取视频信息"]')!.click()
  expect(retry).toHaveBeenCalledOnce()
})

it('shows inline skeleton during image loading and resolves to dimensions or retryable error', () => {
  const imageItem = { id: '4', n: '照片.jpg', fc: 1 as const, ico: 'jpg' }
  const pending = mount({ item: imageItem, state: { loading: false, data: { file_category: 1, file_size: '2048' }, image: { loading: true } } })
  expect(pending.querySelector('section')?.getAttribute('aria-busy')).toBe('true')
  expect(pending.querySelector('[role="status"].sr-only')?.textContent).toBe('正在读取图片信息…')
  expect(pending.textContent).toContain('照片.jpg')
  expect(pending.textContent).toContain('2 KB')
  expect(pending.textContent).not.toContain('读取中…')
  const skeleton = rowValueCell(pending, '像素尺寸')?.querySelector('[data-ui-skeleton]')
  expect(skeleton?.getAttribute('data-shape')).toBe('line')
  expect(skeleton?.getAttribute('aria-hidden')).toBe('true')
  expect(pending.querySelectorAll('[data-ui-skeleton]')).toHaveLength(1)

  const resolved = mount({ item: imageItem, state: { loading: false, data: { file_category: 1, file_size: '2048' }, image: { loading: false, data: { width: 1920, height: 1080 } } } })
  expect(resolved.querySelector('section')?.getAttribute('aria-busy')).toBe('false')
  expect(resolved.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(resolved.querySelector('[data-app-file-info-field="像素尺寸"]')?.textContent).toBe('1920 × 1080 px')

  const retry = vi.fn()
  const failed = mount({ item: imageItem, state: { loading: false, data: { file_category: 1 }, image: { loading: false, error: '无法读取原图' } }, onRetryImage: retry })
  expect(failed.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(failed.querySelector('[data-app-file-info-field="像素尺寸"]')?.textContent).toBe('未知')
  expect(failed.textContent).toContain('无法读取原图')
  failed.querySelector<HTMLButtonElement>('[aria-label="重试读取图片信息"]')!.click()
  expect(retry).toHaveBeenCalledOnce()
})

it.each([item, { id: '2', n: '视频文件夹', fc: 0 as const }])('omits video rows for ordinary files and folders', (item) => {
  const host = mount({ item, state: { loading: false, data: { file_category: item.fc } } })
  expect(host.textContent).not.toContain('视频时长')
  expect(host.textContent).not.toContain('分辨率')
})
