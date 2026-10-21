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
