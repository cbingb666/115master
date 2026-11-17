// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { AppModalOpenOptions } from '@/app/modal'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, effectScope } from 'vue'
import { useDownloadAction } from '../useDownloadAction'

const mocks = vi.hoisted(() => ({ open: vi.fn(), getUrl: vi.fn(), openInTab: vi.fn() }))
vi.mock('$', () => ({ GM_openInTab: mocks.openInTab }))
vi.mock('@/app/modal', () => ({ useAppModal: () => ({ open: mocks.open }) }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: { getFileDownloadUrl: mocks.getUrl } } }))

const file: Share.Entity.FileItem = {
  fc: 1,
  fid: 'sample-file',
  n: 'sample.txt',
  pc: 'sample-pickcode',
  m: 0,
  ns: '',
  s: 8,
  t: 0,
  tu: 0,
  play_long: 0,
  current_time: 0,
  sha: '',
  iv: 0,
  ico: 'txt',
  pid: '0',
  is_top: 0,
  u: '',
  score: 0,
}
const apps: ReturnType<typeof createApp>[] = []
const scopes: ReturnType<typeof effectScope>[] = []
let view: HTMLDivElement

beforeEach(() => {
  vi.resetAllMocks()
  mocks.open.mockImplementation((options: AppModalOpenOptions) => {
    view = document.createElement('div')
    const app = createApp({ render: () => typeof options.content === 'function' ? options.content() : options.content })
    app.mount(view)
    apps.push(app)
    return { close: vi.fn(), closed: new Promise<void>(() => {}) }
  })
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  scopes.splice(0).forEach(scope => scope.stop())
})

function startDownload(url: string) {
  mocks.getUrl.mockResolvedValue({ url: { url } })
  const scope = effectScope()
  scopes.push(scope)
  scope.run(() => useDownloadAction().downloadBatch([file]))
}

describe('下载资源 URL', () => {
  it.each([
    'http://example.com/sample.txt',
    'https://example.com/sample.txt',
    `blob:${globalThis.location.origin}/local-file`,
  ])('把 HTTP(S) 或严格同源 Blob 交给浏览器：%s', async (url) => {
    startDownload(url)

    await vi.waitFor(() => expect(view.textContent).toContain('已交给浏览器'))

    expect(mocks.openInTab).toHaveBeenCalledExactlyOnceWith(url, { active: false, insert: true })
  })

  it.each([
    'blob:https://example.com/foreign-file',
    'blob:null/opaque-file',
    'javascript:alert(1)',
    'data:text/plain,sample',
    'invalid download URL',
  ])('拒绝无效或非同源 Blob，并保留下载错误界面：%s', async (url) => {
    startDownload(url)

    await vi.waitFor(() => expect(view.textContent).toContain('下载链接无效，请重试'))

    expect(mocks.openInTab).not.toHaveBeenCalled()
    expect(view.querySelector('[aria-label="重试下载 sample.txt"]')).not.toBeNull()
  })
})
