import { Core } from '@115master/drive115'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackgroundTaskStore } from '../store'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('createBackgroundTaskStore', () => {
  it('默认立即显现，并在成功后按默认时长自动消失', () => {
    let now = 1000
    const store = createBackgroundTaskStore({ now: () => now })
    const task = store.create({
      kind: 'move',
      title: '移动「电影.mp4」',
      initialProgress: { type: 'percent', percent: 0 },
    })

    expect(store.visibleTasks.value).toHaveLength(1)
    expect(store.hasRunning.value).toBe(true)

    now = 2500
    task.setProgress({ type: 'percent', percent: 120 })
    expect(store.visibleTasks.value[0]?.state).toEqual({
      status: 'running',
      progress: { type: 'percent', percent: 100 },
    })

    now = 3000
    task.succeed('移动完成')
    expect(store.hasRunning.value).toBe(false)
    expect(store.visibleTasks.value[0]?.finishedAt).toBe(3000)
    expect(store.visibleTasks.value[0]?.state).toMatchObject({
      status: 'succeeded',
      summary: '移动完成',
      autoDismissMs: 4000,
    })

    vi.advanceTimersByTime(3999)
    expect(store.visibleTasks.value).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(store.visibleTasks.value).toHaveLength(0)
  })

  it('autoDismissMs 设为 0 时成功态不会自动消失', () => {
    const store = createBackgroundTaskStore()
    const task = store.create({ kind: 'custom', title: '导出任务' })
    task.succeed('导出完成', { autoDismissMs: 0 })

    vi.advanceTimersByTime(60_000)
    expect(store.visibleTasks.value).toHaveLength(1)
  })

  it('delayShowMs 内快速成功时直接静默移除不闪烁，慢请求超时后自动显现', () => {
    const store = createBackgroundTaskStore()
    const fast = store.create({
      kind: 'delete',
      title: '删除 2 项',
      delayShowMs: 300,
    })

    expect(store.tasks.value).toHaveLength(1)
    expect(store.visibleTasks.value).toHaveLength(0)

    vi.advanceTimersByTime(150)
    fast.succeed('已移入回收站')
    expect(store.tasks.value).toHaveLength(0)
    expect(store.visibleTasks.value).toHaveLength(0)

    vi.advanceTimersByTime(500)
    expect(store.visibleTasks.value).toHaveLength(0)

    const slow = store.create({
      kind: 'delete',
      title: '删除 100 项',
      delayShowMs: 300,
    })
    expect(store.visibleTasks.value).toHaveLength(0)
    vi.advanceTimersByTime(300)
    expect(store.visibleTasks.value).toHaveLength(1)
    expect(store.visibleTasks.value[0]?.id).toBe(slow.id)
  })

  it('在 delayShowMs 阈值前失败或部分失败时立刻显现且不自动消失', () => {
    const store = createBackgroundTaskStore()
    const failed = store.create({ kind: 'delete', title: '删除失败任务', delayShowMs: 500 })
    const partial = store.create({ kind: 'tag', title: '打标签任务', delayShowMs: 500 })

    expect(store.visibleTasks.value).toHaveLength(0)

    failed.fail(new Error('网络断开'))
    partial.partial('1 项成功，1 项失败', { detail: 'b.mp4 失败' })

    expect(store.visibleTasks.value).toHaveLength(2)
    expect(store.visibleTasks.value.find(item => item.id === failed.id)?.state).toMatchObject({
      status: 'failed',
      message: '网络断开',
    })
    expect(store.visibleTasks.value.find(item => item.id === partial.id)?.state).toMatchObject({
      status: 'partial',
      summary: '1 项成功，1 项失败',
      detail: 'b.mp4 失败',
    })

    vi.advanceTimersByTime(60_000)
    expect(store.visibleTasks.value).toHaveLength(2)
  })

  it('通过 Core.toDrive115Error 收敛登录态与安全验证错误文案', () => {
    const store = createBackgroundTaskStore()
    const relogin = store.create({ kind: 'move', title: '任务 A' })
    const verify = store.create({ kind: 'move', title: '任务 B' })

    relogin.fail(new Core.Drive115Error('session expired', Core.Drive115ErrorCode.SessionExpired))
    verify.fail(new Core.Drive115Error('captcha needed', Core.Drive115ErrorCode.CaptchaRequired))

    expect(store.visibleTasks.value.find(item => item.id === relogin.id)?.state).toMatchObject({
      status: 'failed',
      message: '登录状态已失效，请重新登录后重试',
    })
    expect(store.visibleTasks.value.find(item => item.id === verify.id)?.state).toMatchObject({
      status: 'failed',
      message: '需要完成安全验证后重试',
    })
  })

  it('规范化各类进度边界并在终态后忽略后续写入', () => {
    const store = createBackgroundTaskStore()
    const task = store.create({
      kind: 'improve',
      title: '提到上级',
      initialProgress: { type: 'percent', percent: Number.NaN },
    })

    expect(store.visibleTasks.value[0]?.state).toEqual({
      status: 'running',
      progress: { type: 'percent', percent: 0 },
    })

    task.setProgress({ type: 'count', completed: 9, total: 3 })
    expect(store.visibleTasks.value[0]?.state).toEqual({
      status: 'running',
      progress: { type: 'count', completed: 3, total: 3 },
    })

    task.setProgress({ type: 'steps', current: 5, steps: ['步骤一', '步骤二'], stepPercent: -20 })
    expect(store.visibleTasks.value[0]?.state).toEqual({
      status: 'running',
      progress: { type: 'steps', current: 1, steps: ['步骤一', '步骤二'], stepPercent: 0 },
    })

    task.fail('失败')
    task.setProgress({ type: 'percent', percent: 80 })
    task.succeed('不应覆盖')
    expect(store.visibleTasks.value[0]?.state).toMatchObject({
      status: 'failed',
      message: '失败',
    })
  })

  it('cancelled 态默认 2500ms 自动移除，且 clearFinished/dismiss 重置展开态', () => {
    const store = createBackgroundTaskStore()
    expect(store.expanded.value).toBe(false)
    store.expanded.value = true

    const running = store.create({ kind: 'move', title: '运行中' })
    const cancelled = store.create({ kind: 'move', title: '已取消任务' })
    cancelled.cancel('用户已取消')

    expect(store.visibleTasks.value.find(t => t.id === cancelled.id)?.state).toEqual({
      status: 'cancelled',
      summary: '用户已取消',
    })

    vi.advanceTimersByTime(2500)
    expect(store.visibleTasks.value.map(t => t.id)).toEqual([running.id])

    running.fail('失败')
    store.clearFinished()
    expect(store.visibleTasks.value).toHaveLength(0)
    expect(store.expanded.value).toBe(false)
  })

  it('run 捕获未处理异常并按需挂载重试回调或继续抛出', async () => {
    const store = createBackgroundTaskStore()
    const onRetry = vi.fn()

    const result = await store.run(
      { kind: 'custom', title: '包装任务', onRetry },
      async () => {
        throw new Error('接口异常')
      },
    )
    expect(result).toBeUndefined()
    expect(store.visibleTasks.value[0]?.state).toMatchObject({
      status: 'failed',
      message: '接口异常',
      retry: onRetry,
    })

    await expect(store.run(
      { kind: 'custom', title: '重抛任务' },
      async () => {
        throw new Error('致命错误')
      },
      { rethrow: true },
    )).rejects.toThrow('致命错误')
    expect(store.visibleTasks.value[0]?.state).toMatchObject({
      status: 'failed',
      message: '致命错误',
    })
  })

  it('暂停自动消失期间保留已完成任务，恢复后按剩余时间收起', () => {
    let now = 1000
    const store = createBackgroundTaskStore({ now: () => now })
    const task = store.create({ kind: 'move', title: '移动文件' })
    task.succeed('移动完成', { autoDismissMs: 4000 })

    now = 3000
    vi.advanceTimersByTime(2000)
    store.setAutoDismissPaused(true)

    now = 30_000
    vi.advanceTimersByTime(27_000)
    expect(store.visibleTasks.value).toHaveLength(1)

    store.setAutoDismissPaused(false)
    vi.advanceTimersByTime(1999)
    expect(store.visibleTasks.value).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(store.visibleTasks.value).toHaveLength(0)
  })
})
