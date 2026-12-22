// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { DialogConfirmOptions } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { clearFileImagePreviewUrls } from '@/utils/cache/fileImagePreviewUrls'
import FileItemThumbnail from '../FileItemThumbnail'
import '../inAppMediaRuntime'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
}))

vi.mock('@/app/modalContext', () => ({
  useAppModal: () => ({ confirm: mocks.confirm }),
}))

vi.mock('@/utils/utils115', () => ({
  Utils115: {
    getFileIcon: () => 'ion:film',
  },
}))

const apps: ReturnType<typeof createApp>[] = []
const data = {
  fc: 1,
  fid: 'video-a',
  ico: 'mp4',
  iv: 1,
  n: 'video-a.mp4',
  pc: 'pick-a',
  play_long: 120,
  sha: 'sha-a',
  vdi: 0,
} as Share.Entity.FilesItem

function mount(props: Record<string, unknown>) {
  const root = document.createElement('div')
  root.dataset.viewType = 'card'
  document.body.appendChild(root)
  const app = createApp({
    render: () => h(FileItemThumbnail, {
      data,
      isVideo: true,
      hasImagePreview: false,
      ...props,
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  mocks.confirm.mockResolvedValue(false)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  clearFileImagePreviewUrls()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  mocks.confirm.mockReset()
})

describe('fileItemThumbnail', () => {
  it('视频封面生成期间立即显示骨架，图片加载完成后再显示封面', async () => {
    const root = mount({ videoCoverLoading: true })

    expect(root.querySelector('[data-video-cover-skeleton]')).not.toBeNull()
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('[data-video-cover]')?.getAttribute('aria-busy')).toBe('true')

    const cover = {
      img: 'blob:cover-a',
      width: 1280,
      height: 720,
    }
    apps[apps.length - 1]?.unmount()
    apps.pop()
    root.remove()
    const ready = mount({ videoCover: cover })
    const image = ready.querySelector<HTMLImageElement>('img')!

    expect(ready.querySelector('[data-video-cover-skeleton]')).not.toBeNull()
    image.dispatchEvent(new Event('load'))
    await nextTick()

    expect(ready.querySelector('[data-video-cover-skeleton]')).toBeNull()
    expect(image.getAttribute('src')).toBe('blob:cover-a')
    expect(image.getAttribute('alt')).toBe('video-a.mp4 视频封面')
    expect(ready.querySelector('[data-video-cover]')?.hasAttribute('aria-busy')).toBe(false)
  })

  it('滚回已经显示的视频封面时首帧直接可见，加载失败仍显示错误入口', async () => {
    const cover = {
      img: 'blob:seen-cover',
      width: 1280,
      height: 720,
      displayed: false,
      markDisplayed() { this.displayed = true },
    }
    const first = mount({ videoCover: cover })
    first.querySelector('img')!.dispatchEvent(new Event('load'))
    apps.pop()!.unmount()

    const revisit = mount({ videoCover: cover })
    const image = revisit.querySelector('img')!
    expect(revisit.querySelector('[data-video-cover-skeleton]')).toBeNull()
    expect(image.classList.contains('opacity-100')).toBe(true)
    image.dispatchEvent(new Event('error'))
    await nextTick()
    expect(revisit.querySelector('button[data-video-cover-error]')).not.toBeNull()
  })

  it('普通图片仅对成功加载过的同一地址跳过骨架，失效后重新显示骨架', async () => {
    const src = '/photos/preview.jpg?version=1'
    const preview = (u: string) => mount({ data: { ...data, u }, isVideo: false, hasImagePreview: true })
    const first = preview(src)
    expect(first.querySelector('.skeleton')).not.toBeNull()
    first.querySelector('img')!.dispatchEvent(new Event('load'))
    apps.pop()!.unmount()

    const revisit = preview(src)
    expect(revisit.querySelector('.skeleton')).toBeNull()
    expect(revisit.querySelector('img')?.getAttribute('loading')).toBe('lazy')
    expect(preview('/photos/preview.jpg?version=2').querySelector('.skeleton')).not.toBeNull()
    expect(mount({ actressUrl: src }).querySelector('.skeleton')).not.toBeNull()

    revisit.querySelector('img')!.dispatchEvent(new Event('error'))
    await nextTick()
    expect(revisit.querySelector('[data-ui-status-feedback]')).not.toBeNull()
    expect(preview(src).querySelector('.skeleton')).not.toBeNull()
  })

  it('清除图片和封面缓存后，旧节点迟到的加载事件不会恢复记录', () => {
    const props = { data: { ...data, u: '/photos/cleared.jpg' }, isVideo: false, hasImagePreview: true }
    const first = mount(props)
    clearFileImagePreviewUrls()
    first.querySelector('img')!.dispatchEvent(new Event('load'))
    apps.pop()!.unmount()

    expect(mount(props).querySelector('.skeleton')).not.toBeNull()
  })

  it('加载失败时回退文件图标，并通过错误入口请求 Dialog', async () => {
    const error = new Error('decoder unavailable')
    const root = mount({
      videoCoverError: error,
    })
    const trigger = root.querySelector<HTMLButtonElement>('button[data-video-cover-error]')!

    expect(root.querySelector('[data-video-cover]')).toBeNull()
    expect(trigger).not.toBeNull()
    const anchor = root.querySelector<HTMLElement>('[data-video-cover-error-anchor]')!
    expect(anchor.contains(trigger)).toBe(true)

    trigger.click()
    await nextTick()

    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(mocks.confirm.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      title: '视频封面加载失败',
      confirmText: '重试加载',
      cancelText: '关闭',
    }))
  })

  it('封面图片失败后也回退图标，并允许重新生成封面', async () => {
    const retry = vi.fn()
    mocks.confirm.mockImplementation(async (options: DialogConfirmOptions) => {
      await options.onConfirm?.()
      return true
    })
    const root = mount({
      videoCover: {
        img: 'blob:broken-cover',
        width: 1280,
        height: 720,
      },
      onVideoCoverRetry: retry,
    })
    root.querySelector('img')?.dispatchEvent(new Event('error'))
    await nextTick()

    const trigger = root.querySelector<HTMLButtonElement>('button[data-video-cover-error]')!
    expect(root.querySelector('[data-video-cover]')).toBeNull()
    expect(trigger).not.toBeNull()

    trigger.click()
    await nextTick()

    expect(mocks.confirm).toHaveBeenCalledOnce()
    expect(retry).toHaveBeenCalledOnce()
    expect(root.querySelector('[data-video-cover-skeleton]')).not.toBeNull()
  })
})

it.each([
  [0, '', 'folder'],
  [1, 'nfo', 'document'],
  [1, 'ass', 'subtitle'],
  [1, '7Z', 'archive'],
  [1, 'flac', 'audio'],
  [1, 'mp4', 'video'],
  [1, 'jpg', 'image'],
  [1, 'bin', 'unknown'],
] as const)('普通目录使用本地 %s / %s 类型图标', (fc, ico, kind) => {
  const root = mount({ data: { ...data, fc, iv: 0, ico }, isVideo: false, driveIcons: true })
  const icon = root.querySelector<HTMLElement>('[data-file-kind]')
  expect(icon?.dataset.fileKind).toBe(kind)
  expect(icon?.style.backgroundImage).toContain('data:image/svg+xml')
})
