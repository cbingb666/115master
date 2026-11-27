// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h } from 'vue'
import { routerKey } from 'vue-router'
import { backgroundTasks } from '@/backgroundTasks'
import { useDeleteAction } from '../useDeleteAction'

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  confirm: vi.fn(),
  deleteFiles: vi.fn(),
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    alert: mocks.alert,
    confirm: mocks.confirm,
  }),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      deleteFiles: mocks.deleteFiles,
    },
  },
}))

function item(fid: string, name: string) {
  return { fid, n: name } as Share.Entity.FilesItem
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  backgroundTasks.clearAll()
  mocks.confirm.mockResolvedValue(true)
  mocks.deleteFiles.mockResolvedValue({ state: true })
})

afterEach(() => {
  backgroundTasks.clearAll()
  vi.useRealTimers()
})

describe('useDeleteAction', () => {
  it('取消确认时不发起删除也不创建后台任务', async () => {
    mocks.confirm.mockResolvedValueOnce(false)

    await expect(useDeleteAction().deleteBatch('0', [item('1', 'a.mp4')])).resolves.toBe(false)
    expect(mocks.deleteFiles).not.toHaveBeenCalled()
    expect(backgroundTasks.tasks.value).toHaveLength(0)
  })

  it('快删除（300ms 内完成）不闪烁托盘且返回 true', async () => {
    await expect(useDeleteAction().deleteBatch('0', [item('1', 'a.mp4')])).resolves.toBe(true)

    expect(mocks.deleteFiles).toHaveBeenCalledWith({ 'pid': '0', 'fid[0]': '1' })
    expect(backgroundTasks.visibleTasks.value).toHaveLength(0)
    expect(backgroundTasks.tasks.value).toHaveLength(0)
  })

  it('慢删除超过 300ms 后浮现进度卡片，完成后更新为已移入回收站', async () => {
    let finish!: (value: { state: boolean }) => void
    mocks.deleteFiles.mockReturnValueOnce(new Promise(resolve => finish = resolve))

    const pending = useDeleteAction().deleteBatch('0', [item('1', 'a.mp4'), item('2', 'b.mp4')])
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.deleteFiles).toHaveBeenCalledTimes(1)
    expect(backgroundTasks.visibleTasks.value).toHaveLength(0)

    vi.advanceTimersByTime(300)
    expect(backgroundTasks.visibleTasks.value).toHaveLength(1)
    expect(backgroundTasks.visibleTasks.value[0]?.title).toBe('删除 2 项')
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'running',
      progress: { type: 'indeterminate' },
    })

    finish({ state: true })
    await expect(pending).resolves.toBe(true)
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'succeeded',
      summary: '已移入回收站',
    })
  })

  it('接口返回 state=false 时标记任务失败、不重复弹窗且支持一键重试', async () => {
    mocks.deleteFiles.mockResolvedValueOnce({ state: false, message: '目录被锁定' })

    await expect(useDeleteAction().deleteBatch('0', [item('1', 'a.mp4')])).resolves.toBe(false)

    expect(mocks.alert).not.toHaveBeenCalled()
    expect(backgroundTasks.visibleTasks.value).toHaveLength(1)
    const state = backgroundTasks.visibleTasks.value[0]?.state
    expect(state).toMatchObject({
      status: 'failed',
      message: '目录被锁定',
    })
    if (state?.status === 'failed') {
      expect(state.retry).toBeTypeOf('function')
      mocks.deleteFiles.mockResolvedValueOnce({ state: true })
      await state.retry?.()
    }
    expect(mocks.deleteFiles).toHaveBeenCalledTimes(2)
  })

  it('捕获网络异常与登录态失效异常，标记清晰错误且不重复弹阻塞窗', async () => {
    mocks.deleteFiles.mockRejectedValueOnce(new Error('请求超时'))
    await expect(useDeleteAction().deleteBatch('0', [item('1', 'a.mp4')])).resolves.toBe(false)
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'failed',
      message: '请求超时',
    })
    expect(mocks.alert).not.toHaveBeenCalled()

    backgroundTasks.clearAll()
    mocks.deleteFiles.mockRejectedValueOnce(new Core.Drive115Error('expired', Core.Drive115ErrorCode.SessionExpired))
    await expect(useDeleteAction().deleteBatch('0', [item('1', 'a.mp4')])).resolves.toBe(false)
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'failed',
      message: '登录状态已失效，请重新登录后重试',
    })
    expect(mocks.alert).not.toHaveBeenCalled()
  })

  it('慢删除完成后的「查看回收站」按钮通过命名路由跳转回收站', async () => {
    const push = vi.fn()
    let finish!: (value: { state: boolean }) => void
    mocks.deleteFiles.mockReturnValueOnce(new Promise(resolve => finish = resolve))
    let action!: ReturnType<typeof useDeleteAction>
    const root = document.createElement('div')
    const app = createApp(defineComponent({
      setup() {
        action = useDeleteAction()
        return () => h('div')
      },
    }))
    app.provide(routerKey, { push } as never)
    app.mount(root)
    try {
      const pending = action.deleteBatch('0', [item('1', 'a.mp4')])
      await vi.advanceTimersByTimeAsync(0)
      vi.advanceTimersByTime(300)
      finish({ state: true })
      await expect(pending).resolves.toBe(true)
      const state = backgroundTasks.visibleTasks.value[0]?.state
      expect(state?.status).toBe('succeeded')
      if (state?.status === 'succeeded')
        await state.action?.onClick()
      expect(push).toHaveBeenCalledWith({ name: 'trash' })
    }
    finally {
      app.unmount()
    }
  })
})
