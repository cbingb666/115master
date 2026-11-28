// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import type { DialogConfirmOptions } from '@115master/ui'
import { DndRoot, ModalHost } from '@115master/ui'
import { getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick } from 'vue'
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

  it('卡片视图提供 onAccelerate 时未转码封面显示可点击的加速转码入口且不触发打开文件', () => {
    const onAccelerate = vi.fn()
    const onClick = vi.fn()
    const root = mountItem({ viewType: 'card', onAccelerate, onClick })

    const button = root.querySelector<HTMLButtonElement>('button[data-video-cover-accelerate]')
    expect(button).not.toBeNull()
    expect(button?.getAttribute('aria-label')).toBe('加速转码：video-a.mp4')
    expect(button?.textContent).toContain('未转码')
    expect(button?.textContent).toContain('加速转码')
    button!.click()

    expect(onAccelerate).toHaveBeenCalledExactlyOnceWith(data)
    expect(onClick).not.toHaveBeenCalled()

    const selectingRoot = mountItem({ viewType: 'card', selectMode: true, onAccelerate, onClick })
    expect(selectingRoot.querySelector('button[data-video-cover-accelerate]')).toBeNull()
    expect(queryByRole(selectingRoot, 'img', { name: '未转码，无法获取封面' })).toBeNull()
  })

  it('卡片视图已提交加速转码的视频显示加速中状态标签，且不遮盖已就绪封面', () => {
    const root = mountItem({ viewType: 'card', transcoding: true, onAccelerate: vi.fn() })

    const badge = root.querySelector('[data-video-transcoding]')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toContain('加速中')
    expect(root.querySelector('button[data-video-cover-accelerate]')).toBeNull()

    mocks.error = undefined
    mocks.covers = [{ img: '/cover.webp', width: 320, height: 180, displayed: true }]
    const readyRoot = mountItem({ viewType: 'card', transcoding: true, onAccelerate: vi.fn() })
    expect(readyRoot.querySelector('[data-video-cover] img')).not.toBeNull()
    expect(readyRoot.querySelector('[data-video-transcoding]')).toBeNull()
  })

  it('列表视图在元数据行提供内联加速按钮与加速中状态，不在缩略图角落叠放角标', () => {
    const onAccelerate = vi.fn()
    const onClick = vi.fn()
    const root = mountItem({ viewType: 'list', onAccelerate, onClick })

    const inlineButton = root.querySelector<HTMLButtonElement>('button[data-video-list-accelerate]')
    expect(inlineButton).not.toBeNull()
    expect(inlineButton?.getAttribute('aria-label')).toBe('加速转码：video-a.mp4')
    expect(inlineButton?.textContent).toContain('未转码 · 加速')

    const parentPointerDown = vi.fn()
    root.addEventListener('pointerdown', parentPointerDown)
    inlineButton!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(parentPointerDown).not.toHaveBeenCalled()

    inlineButton!.click()
    expect(onAccelerate).toHaveBeenCalledExactlyOnceWith(data)
    expect(onClick).not.toHaveBeenCalled()

    const cardOnlyButton = root.querySelector('button[data-video-cover-accelerate]')
    expect(cardOnlyButton?.className).toContain('group-data-[view-type=list]:hidden')

    const selectingListRoot = mountItem({ viewType: 'list', selectMode: true, onAccelerate })
    expect(selectingListRoot.querySelector('button[data-video-list-accelerate]')).toBeNull()

    const pushingListRoot = mountItem({ viewType: 'list', transcoding: true, onAccelerate })
    const pushingStatus = pushingListRoot.querySelector('[data-video-list-transcoding]')
    expect(pushingStatus).not.toBeNull()
    expect(pushingStatus?.textContent).toContain('云端加速中')
    expect(pushingListRoot.querySelector('button[data-video-list-accelerate]')).toBeNull()

    mocks.error = undefined
    mocks.covers = [{ img: '/cover.webp', width: 320, height: 180, displayed: true }]
    const readyListRoot = mountItem({ viewType: 'list', transcoding: true, onAccelerate })
    expect(readyListRoot.querySelector('[data-video-list-transcoding]')).toBeNull()
    expect(readyListRoot.querySelector('button[data-video-list-accelerate]')).toBeNull()
  })

  it('未转码加速按钮阻止 pointerdown 冒泡，避免拖拽源吞掉点击', () => {
    const root = mountItem({ viewType: 'card', onAccelerate: vi.fn() })
    const parentPointerDown = vi.fn()
    root.addEventListener('pointerdown', parentPointerDown)

    const button = root.querySelector<HTMLButtonElement>('button[data-video-cover-accelerate]')!
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }))

    expect(parentPointerDown).not.toHaveBeenCalled()
  })
})

it.each([false, true])('封面未就绪且请求执行状态为 %s 时直接显示骨架', (loading) => {
  mocks.error = undefined
  mocks.loading = loading
  const root = mountItem()
  expect(root.querySelector('[data-video-cover-skeleton]')).not.toBeNull()
})
