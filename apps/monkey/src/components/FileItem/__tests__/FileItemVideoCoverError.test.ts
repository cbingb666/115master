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
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    alert: vi.fn(),
    confirm: mocks.confirm,
  }),
}))

vi.mock('@/hooks/useVideoCover', () => ({
  useSmartVideoCover: () => ({
    videoCover: {
      error: mocks.error,
      isLoading: mocks.loading,
      isReady: false,
      state: [],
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

function mountItem() {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp(defineComponent({
    setup: () => () => h(ModalHost, null, {
      default: () => h(DndRoot, null, {
        default: () => h(FileItem, { data }),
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
})

it.each([false, true])('封面未就绪且请求执行状态为 %s 时直接显示骨架', (loading) => {
  mocks.error = undefined
  mocks.loading = loading
  const root = mountItem()
  expect(root.querySelector('[data-video-cover-skeleton]')).not.toBeNull()
})
