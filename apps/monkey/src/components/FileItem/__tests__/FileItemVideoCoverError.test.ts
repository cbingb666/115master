// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { DialogConfirmOptions } from '@115master/ui'
import { DndRoot, ModalHost } from '@115master/ui'
import { getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import RecentVideo from '@/pages/recent/RecentVideo'
import FileItem from '../FileItem'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  error: '未转码，无法获取封面' as Error | string | undefined,
  loading: false,
  retry: vi.fn(),
  covers: [] as Array<{ img: string, width: number, height: number, displayed?: boolean }>,
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    alert: vi.fn(),
    confirm: mocks.confirm,
  }),
}))

vi.mock('@/hooks/useVideoCover', async importOriginal => ({
  ...(await importOriginal<typeof import('@/hooks/useVideoCover')>()),
  useSmartVideoCover: () => ({
    videoCover: {
      error: mocks.error,
      isLoading: mocks.loading,
      isReady: mocks.covers.length > 0,
      state: mocks.covers,
    },
    retry: mocks.retry,
  }),
}))

vi.mock('@/utils/openFilesItem', () => ({
  openFilesItem: vi.fn(),
  resolveFileLink: () => ({ href: '#video' }),
}))

vi.mock('@/utils/actressFaceDB', () => ({
  actressFaceDB: {
    findActress: vi.fn(),
    init: vi.fn(),
  },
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
} as Share.Entity.FilesItem

function mountItem(extraProps: Record<string, unknown> = {}) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(defineComponent({
    setup: () => () => h(ModalHost, null, {
      default: () => h(DndRoot, null, {
        default: () => h(FileItem, { data, ...extraProps }),
      }),
    }),
  }))
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  mocks.error = '未转码，无法获取封面'
  mocks.loading = false
  mocks.covers = []
  mocks.confirm.mockResolvedValue(false)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
  mocks.confirm.mockReset()
  mocks.retry.mockReset()
})

describe('fileItem video cover error', () => {
  it('未转码的视频封面显示原因，不提供错误详情入口', () => {
    const root = mountItem()

    expect(queryByRole(root, 'button', { name: /查看视频封面加载错误/ })).toBeNull()
    expect(getByRole(root, 'img', { name: '未转码，无法获取封面' })).not.toBeNull()
  })

  it('最近播放的封面重试不会打开视频，确认时会话已失活则不重试', async () => {
    mocks.error = new Error('decoder unavailable')
    const root = document.createElement('div')
    document.body.appendChild(root)
    const active = ref(true)
    const open = vi.fn()
    const item = { eventId: 'a', name: data.n, pickCode: data.pc, tags: [] }
    const app = createApp(() => h(ModalHost, null, {
      default: () => h(RecentVideo, { item, active: active.value, open, onPick: vi.fn(), onMenu: vi.fn() }),
    }))
    app.mount(root)
    apps.push(app)

    const trigger = getByRole(root, 'button', { name: /查看视频封面加载错误/ })
    trigger.click()
    await mocks.confirm.mock.calls[0][0].onConfirm()
    expect(mocks.retry).toHaveBeenCalledOnce()
    trigger.click()
    active.value = false
    await nextTick()
    await mocks.confirm.mock.calls[1][0].onConfirm()
    expect(mocks.retry).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
  })

  it('真实异常在打开弹窗时显示摘要和堆栈，并可以重试', async () => {
    const error = new Error('decoder unavailable')
    error.stack = 'Error: decoder unavailable\n    at loadVideoCover (cover.ts:10:2)'
    mocks.error = error
    const root = mountItem()

    getByRole(root, 'button', { name: /查看视频封面加载错误/ }).click()
    await nextTick()

    const options = mocks.confirm.mock.calls[0]![0] as DialogConfirmOptions
    expect(options).toMatchObject({ title: '视频封面加载失败', confirmText: '重试加载', cancelText: '关闭', confirmOnEnter: false })
    const content = (options.content as () => ReturnType<typeof h>)()
    const target = document.createElement('div')
    document.body.appendChild(target)
    const app = createApp({ render: () => content })
    app.mount(target)
    apps.push(app)

    expect(target.querySelector('p')?.textContent).toBe(error.message)
    expect(target.textContent).not.toContain('技术详情')
    expect(target.querySelector('pre')?.textContent).toBe(error.stack)
    await options.onConfirm?.()
    expect(mocks.retry).toHaveBeenCalledOnce()
  })

  it.each(['request', 'image'] as const)('卡片的 %s 封面错误在快览区域外提供带文字的重试入口', async (source) => {
    mocks.error = source === 'request' ? new Error('decoder unavailable') : undefined
    if (source === 'image')
      mocks.covers = [{ img: '/cover.webp', width: 320, height: 180 }]

    const onClick = vi.fn()
    const root = mountItem({ viewType: 'card', videoPreview: true, onMore: vi.fn(), onClick })
    if (source === 'image') {
      root.querySelector('img')!.dispatchEvent(new Event('error'))
      await nextTick()
    }

    const trigger = getByRole(root, 'button', { name: /^封面加载失败/ })
    const preview = root.querySelector('[data-video-quick-preview]')
    expect(trigger.textContent).toBe('封面加载失败')
    expect(preview?.contains(trigger)).toBe(false)

    trigger.click()
    expect(onClick).not.toHaveBeenCalled()
    const options: DialogConfirmOptions = mocks.confirm.mock.calls[0]![0]
    expect(options.confirmText).toBe('重试加载')
    await options.onConfirm?.()
    expect(mocks.retry).toHaveBeenCalledOnce()
  })

  it.each(['card', 'list'] as const)('%s 视图提供 onAccelerate 时在元数据区显示加速转码入口、阻止 pointerdown 冒泡且缩略图不叠放角标', (viewType) => {
    const onAccelerate = vi.fn()
    const onClick = vi.fn()
    const root = mountItem({ viewType, onAccelerate, onClick })

    const button = root.querySelector<HTMLButtonElement>('button[data-video-accelerate]')
    const thumbnail = root.querySelector('[data-video-cover-error-anchor]')?.parentElement
    const content = thumbnail?.nextElementSibling
    expect(button).not.toBeNull()
    expect(thumbnail).not.toBeNull()
    expect(content).not.toBeNull()
    expect(button?.getAttribute('aria-label')).toBe('加速转码：video-a.mp4')
    expect(button?.textContent?.trim()).toBe('加速转码')
    expect(content?.textContent).toContain('video-a.mp4')
    expect(content?.contains(button)).toBe(true)
    expect(thumbnail?.contains(button)).toBe(false)
    expect(thumbnail?.querySelectorAll('button')).toHaveLength(0)
    expect(queryByRole(root, 'img', { name: '未转码，无法获取封面' })).toBeNull()

    const parentPointerDown = vi.fn()
    root.addEventListener('pointerdown', parentPointerDown)
    button!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(parentPointerDown).not.toHaveBeenCalled()

    button!.click()
    expect(onAccelerate).toHaveBeenCalledExactlyOnceWith(data)
    expect(onClick).not.toHaveBeenCalled()

    const selectingRoot = mountItem({ viewType, selectMode: true, onAccelerate, onClick })
    expect(selectingRoot.querySelector('button[data-video-accelerate]')).toBeNull()
    expect(queryByRole(selectingRoot, 'img', { name: '未转码，无法获取封面' })).toBeNull()
  })

  it.each(['card', 'list'] as const)('%s 视图已提交加速转码的视频在元数据区显示加速中状态且无状态圆点，封面就绪后自动隐藏', (viewType) => {
    const root = mountItem({ viewType, transcoding: true, onAccelerate: vi.fn() })

    const badge = root.querySelector('[data-video-transcoding]')
    expect(badge).not.toBeNull()
    expect(badge?.textContent?.trim()).toBe('加速中')
    expect(badge?.querySelector('.rounded-full, .animate-pulse')).toBeNull()
    expect(root.querySelector('button[data-video-accelerate]')).toBeNull()

    mocks.error = undefined
    mocks.covers = [{ img: '/cover.webp', width: 320, height: 180, displayed: true }]
    const readyRoot = mountItem({ viewType, transcoding: true, onAccelerate: vi.fn() })
    expect(readyRoot.querySelector('[data-video-cover] img')).not.toBeNull()
    expect(readyRoot.querySelector('[data-video-transcoding]')).toBeNull()
    expect(readyRoot.querySelector('button[data-video-accelerate]')).toBeNull()
  })
})

it.each([false, true])('封面未就绪且请求执行状态为 %s 时直接显示骨架', (loading) => {
  mocks.error = undefined
  mocks.loading = loading
  const root = mountItem()
  expect(root.querySelector('[data-video-cover-skeleton]')).not.toBeNull()
})
