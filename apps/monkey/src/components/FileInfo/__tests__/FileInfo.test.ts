// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import FileInfo from '../FileInfo.vue'

const apps: ReturnType<typeof createApp>[] = []
afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  vi.unstubAllGlobals()
})

function mount(props: InstanceType<typeof FileInfo>['$props']) {
  const host = document.createElement('div')
  const app = createApp({ render: () => h(FileInfo, props) })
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
  expect(host.textContent).toContain('0 B')
  expect(host.textContent).toContain('/旅行')
  expect(host.textContent).toContain('未知')
  host.querySelector<HTMLButtonElement>('[aria-label="复制完整路径"]')!.click()
  await nextTick()
  expect(copy).toHaveBeenCalledWith('/旅行/最新.txt')
  await vi.waitFor(() => expect(host.querySelector('[role="status"][aria-label="复制结果"]')?.textContent).toContain('已复制完整路径'))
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

it('shows folder loading immediately and exposes retry after an error', () => {
  const pending = mount({ item: { id: '2', n: '旅行', fc: 0 }, state: { loading: true } })
  expect(pending.textContent).toContain('正在读取文件夹信息与统计…')
  const retry = vi.fn()
  const host = mount({ item, state: { loading: false, error: '文件不存在' }, onRetry: retry })
  expect(host.textContent).toContain('文件不存在')
  host.querySelector<HTMLButtonElement>('[aria-label="重试读取信息"]')!.click()
  expect(retry).toHaveBeenCalledOnce()
})

it('reports clipboard failure without closing the information', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
  const host = mount({ item, state: { loading: false } })
  host.querySelector<HTMLButtonElement>('[aria-label="复制名称"]')!.click()
  await vi.waitFor(() => expect(host.querySelector('[role="status"][aria-label="复制结果"]')?.textContent).toContain('复制失败，请手动选择文本复制'))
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

it('keeps basic attributes visible during video loading and retryable failure', () => {
  const pending = mount({ item, state: { loading: false, data: { file_category: 1 }, video: { loading: true } } })
  expect(pending.textContent).toContain('正在读取视频信息…')
  expect(pending.textContent).toContain('旅行.txt')
  const retry = vi.fn()
  const failed = mount({ item, state: { loading: false, data: { file_category: 1 }, video: { loading: false, error: '视频信息暂时不可用' } }, onRetryVideo: retry })
  expect(failed.textContent).toContain('旅行.txt')
  expect(failed.textContent).toContain('视频信息暂时不可用')
  failed.querySelector<HTMLButtonElement>('[aria-label="重试读取视频信息"]')!.click()
  expect(retry).toHaveBeenCalledOnce()
})

it.each([item, { id: '2', n: '视频文件夹', fc: 0 as const }])('omits video rows for ordinary files and folders', (item) => {
  const host = mount({ item, state: { loading: false, data: { file_category: item.fc } } })
  expect(host.textContent).not.toContain('视频时长')
  expect(host.textContent).not.toContain('分辨率')
})
