// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { Pinia } from 'pinia'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backgroundTasks } from '@/backgroundTasks'
import { useTagStore } from '@/store/tagList'
import { useTagAction } from '../useTagAction'

const mocks = vi.hoisted(() => ({
  alert: vi.fn(),
  open: vi.fn(),
  toastError: vi.fn(),
  setFileLabels: vi.fn(),
  onApplied: vi.fn(),
}))

vi.mock('@/app/modal', () => ({
  useAppModal: () => ({
    alert: mocks.alert,
    open: mocks.open,
  }),
}))

vi.mock('@/app/router', () => ({
  router: { push: vi.fn() },
}))

vi.mock('@115master/ui', async (original) => {
  const actual = await original<typeof import('@115master/ui')>()
  return {
    ...actual,
    useToast: () => ({ error: mocks.toastError }),
  }
})

vi.mock('@/hooks/useTagManagement', () => ({
  useTagManagement: () => ({ open: vi.fn() }),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    tag: {
      setFileLabels: mocks.setFileLabels,
    },
  },
}))

function item(fid: string, name: string): Share.Entity.FilesItem {
  return { fid, cid: '', n: name, fc: 1, pc: fid } as Share.Entity.FilesItem
}

let pinia: Pinia

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  backgroundTasks.clearAll()
  pinia = createPinia()
  setActivePinia(pinia)
  useTagStore().tags = [{ id: 'tag-1', name: '待看', color: '#fff', sort: 0 }]
})

afterEach(() => {
  backgroundTasks.clearAll()
  disposePinia(pinia)
  vi.useRealTimers()
})

describe('useTagAction addTag background progress', () => {
  it('批量打标签立即显现，并逐项推进计数进度直至成功', async () => {
    let finishFirst!: (v: { state: boolean }) => void
    let finishSecond!: (v: { state: boolean }) => void
    mocks.setFileLabels
      .mockReturnValueOnce(new Promise(resolve => finishFirst = resolve))
      .mockReturnValueOnce(new Promise(resolve => finishSecond = resolve))

    const action = useTagAction({ onApplied: mocks.onApplied })
    const pending = action.addTag([item('a', 'a.mp4'), item('b', 'b.mp4')], 'tag-1')

    expect(backgroundTasks.visibleTasks.value).toHaveLength(1)
    expect(backgroundTasks.visibleTasks.value[0]?.title).toBe('添加标签「待看」')
    expect(backgroundTasks.visibleTasks.value[0]?.state).toEqual({
      status: 'running',
      progress: { type: 'count', completed: 0, total: 2 },
      stage: '0 / 2',
    })

    finishFirst({ state: true })
    await Promise.resolve()
    await Promise.resolve()
    expect(backgroundTasks.visibleTasks.value[0]?.state).toEqual({
      status: 'running',
      progress: { type: 'count', completed: 1, total: 2 },
      stage: '1 / 2',
    })

    finishSecond({ state: true })
    await pending

    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'succeeded',
      summary: '已为 2 项添加标签',
    })
    expect(mocks.onApplied).toHaveBeenCalledTimes(1)
  })

  it('部分失败时展示 partial 状态并提供重试失败项按钮', async () => {
    mocks.setFileLabels.mockImplementation(async (id: string) => ({ state: id === 'a' }))

    const action = useTagAction({ onApplied: mocks.onApplied })
    await action.addTag([item('a', 'a.mp4'), item('b', 'b.mp4')], 'tag-1')

    const task = backgroundTasks.visibleTasks.value[0]!
    expect(task.state.status).toBe('partial')
    if (task.state.status !== 'partial')
      throw new Error('expected partial state')
    expect(task.state.summary).toBe('1 项成功，1 项失败')
    expect(task.state.action?.label).toBe('重试失败项')

    mocks.setFileLabels.mockResolvedValueOnce({ state: true })
    await task.state.action!.onClick()

    expect(mocks.setFileLabels).toHaveBeenLastCalledWith('b', ['tag-1'])
    expect(backgroundTasks.visibleTasks.value).toHaveLength(1)
    expect(backgroundTasks.visibleTasks.value[0]?.state).toMatchObject({
      status: 'succeeded',
      summary: '已为 1 项添加标签',
    })
  })

  it('全部失败时标记 failed 并保留重试入口', async () => {
    mocks.setFileLabels.mockResolvedValue({ state: false, message: '标签服务异常' })

    const action = useTagAction({ onApplied: mocks.onApplied })
    await action.addTag([item('a', 'a.mp4')], 'tag-1')

    const task = backgroundTasks.visibleTasks.value[0]!
    expect(task.state.status).toBe('failed')
    if (task.state.status !== 'failed')
      throw new Error('expected failed state')
    expect(task.state.message).toBe('标签服务异常')
    expect(task.state.retry).toBeTypeOf('function')
  })

  it('多个超长文件名失败时压缩 Toast 摘要，仅保留前两项并标明总数', async () => {
    mocks.setFileLabels.mockResolvedValue({ state: false, message: '服务忙' })

    const action = useTagAction({ onApplied: mocks.onApplied })
    const files = Array.from({ length: 5 }, (_, index) =>
      item(`f-${index}`, `Super_Long_Episode_Title_2026_1080p_BluRay_x265_File_${index + 1}_60fps.mp4`))
    await action.addTag(files, 'tag-1')

    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    const message = mocks.toastError.mock.calls[0]![0] as string
    expect(message).toContain('5 个文件打标签失败：')
    expect(message).toContain('等 5 个文件')
    expect(message).toContain('…')
    expect(message).not.toContain('File_3')
    expect(message).not.toContain('File_5')
    expect(message.length).toBeLessThan(120)
  })
})
