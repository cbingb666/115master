import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
})
afterEach(() => vi.useRealTimers())

it('分页和原图请求串行执行，保持最小间隔并跳过取消的排队请求', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const order: string[] = []
  let finish!: () => void
  const first = schedulePreviewRequest(() => new Promise<void>((resolve) => {
    order.push('page')
    finish = resolve
  }), new AbortController().signal)
  const canceled = new AbortController()
  const skipped = schedulePreviewRequest(async () => {
    order.push('stale')
  }, canceled.signal).catch(() => {})
  const last = schedulePreviewRequest(async () => {
    order.push('original')
  }, new AbortController().signal)
  await vi.advanceTimersByTimeAsync(0)
  expect(order).toEqual(['page'])
  canceled.abort()
  finish()
  await first
  await vi.advanceTimersByTimeAsync(999)
  expect(order).toEqual(['page'])
  await vi.advanceTimersByTimeAsync(1)
  await Promise.all([skipped, last])
  expect(order).toEqual(['page', 'original'])
})

it('失败后全局冷却，新的预览也不能立即继续发请求；冷却结束不自动重试', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const request = vi.fn().mockRejectedValueOnce(new Error('rate limited')).mockResolvedValue('ok')
  const signal = new AbortController().signal
  const first = schedulePreviewRequest(request, signal).catch(() => {})
  await vi.advanceTimersByTimeAsync(0)
  await first
  await expect(schedulePreviewRequest(request, signal)).rejects.toThrow('暂停')
  expect(request).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(request).toHaveBeenCalledTimes(1)
  const retry = schedulePreviewRequest(request, signal)
  await vi.advanceTimersByTimeAsync(0)
  await expect(retry).resolves.toBe('ok')
})

it('请求超时会中止底层请求，等待其清理完成再进入冷却，不遗留并行请求', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const owner = new AbortController()
  let aborted = false
  let settled = false
  let reason: unknown
  const first = schedulePreviewRequest((signal: AbortSignal = owner.signal) => new Promise<void>((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      aborted = true
      setTimeout(() => reject(signal.reason), 50)
    }, { once: true })
  }), owner.signal).catch((error) => {
    settled = true
    reason = error
  })
  const nextTask = vi.fn().mockResolvedValue('next')
  const next = schedulePreviewRequest(nextTask, new AbortController().signal).catch(error => error)
  try {
    await vi.advanceTimersByTimeAsync(9999)
    expect(aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(aborted).toBe(true)
    expect(settled).toBe(false)
    expect(nextTask).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(50)
    await first
    expect(reason).toMatchObject({ name: 'TimeoutError' })
    await expect(next).resolves.toMatchObject({ message: expect.stringContaining('暂停') })
    expect(nextTask).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(nextTask).not.toHaveBeenCalled()
    const retry = schedulePreviewRequest(nextTask, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(0)
    await expect(retry).resolves.toBe('next')
  }
  finally {
    owner.abort()
    await vi.advanceTimersByTimeAsync(50)
    await first
    await vi.advanceTimersByTimeAsync(1)
    await next
  }
})

it('主动取消正在执行的请求会传到底层，但不进入失败冷却；完成后清除超时计时', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const owner = new AbortController()
  let activeSignal: AbortSignal | undefined
  const first = schedulePreviewRequest(signal => new Promise<void>((_resolve, reject) => {
    activeSignal = signal
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }), owner.signal).catch(error => error)
  await vi.advanceTimersByTimeAsync(0)
  owner.abort()
  await expect(first).resolves.toMatchObject({ name: 'AbortError' })
  expect(activeSignal?.aborted).toBe(true)

  let completedSignal: AbortSignal | undefined
  const next = schedulePreviewRequest(async (signal) => {
    completedSignal = signal
    return 'ok'
  }, new AbortController().signal)
  await vi.advanceTimersByTimeAsync(1000)
  await expect(next).resolves.toBe('ok')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(completedSignal?.aborted).toBe(false)
})

it('节流等待期间新来的当前原图优先于尚未执行的后台预取', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const signal = new AbortController().signal
  const order: string[] = []
  const first = schedulePreviewRequest(async () => order.push('first'), signal)
  await vi.advanceTimersByTimeAsync(0)
  await first
  const background = schedulePreviewRequest(async () => order.push('background'), signal, { priority: 'background' })
  await vi.advanceTimersByTimeAsync(600)
  const foreground = schedulePreviewRequest(async () => order.push('foreground'), signal, { priority: 'foreground' })
  await vi.advanceTimersByTimeAsync(399)
  expect(order).toEqual(['first'])
  await vi.advanceTimersByTimeAsync(1)
  await foreground
  expect(order).toEqual(['first', 'foreground'])
  await vi.advanceTimersByTimeAsync(1000)
  await background
  expect(order).toEqual(['first', 'foreground', 'background'])
})

it('排队预取可在不替换 Promise 或增加请求的情况下提升为当前原图', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const signal = new AbortController().signal
  const order: string[] = []
  const first = schedulePreviewRequest(async () => {}, signal)
  await vi.advanceTimersByTimeAsync(0)
  await first
  const older = schedulePreviewRequest(async () => order.push('older'), signal, { priority: 'background' })
  let promoted = false
  const selected = schedulePreviewRequest(async () => order.push('selected'), signal, { priority: () => promoted ? 'foreground' : 'background' })
  const normal = schedulePreviewRequest(async () => order.push('normal'), signal)
  await vi.advanceTimersByTimeAsync(500)
  promoted = true
  await vi.advanceTimersByTimeAsync(500)
  await selected
  expect(order).toEqual(['selected'])
  await vi.advanceTimersByTimeAsync(1000)
  await normal
  expect(order).toEqual(['selected', 'normal'])
  await vi.advanceTimersByTimeAsync(1000)
  await older
  expect(order).toEqual(['selected', 'normal', 'older'])
})

it('同级请求保持入队顺序，取消排队任务不额外消耗请求间隔', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const signal = new AbortController().signal
  const order: string[] = []
  const first = schedulePreviewRequest(async () => order.push('first'), signal)
  await vi.advanceTimersByTimeAsync(0)
  await first
  const controller = new AbortController()
  const skipped = schedulePreviewRequest(async () => order.push('skipped'), controller.signal, { priority: 'foreground' }).catch(error => error)
  const next = schedulePreviewRequest(async () => order.push('next'), signal, { priority: 'foreground' })
  const last = schedulePreviewRequest(async () => order.push('last'), signal, { priority: 'foreground' })
  await vi.advanceTimersByTimeAsync(999)
  controller.abort()
  await expect(skipped).resolves.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(1)
  await next
  expect(order).toEqual(['first', 'next'])
  await vi.advanceTimersByTimeAsync(1000)
  await last
  expect(order).toEqual(['first', 'next', 'last'])
})

it('不抢断已执行的后台请求，主动取消也等待底层清理后再执行当前图', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const controller = new AbortController()
  const order: string[] = []
  const background = schedulePreviewRequest(signal => new Promise<void>((_resolve, reject) => {
    order.push('background')
    signal.addEventListener('abort', () => {
      setTimeout(() => {
        order.push('cleaned')
        reject(signal.reason)
      }, 50)
    }, { once: true })
  }), controller.signal, { priority: 'background' }).catch(error => error)
  await vi.advanceTimersByTimeAsync(0)
  const foreground = schedulePreviewRequest(async () => order.push('foreground'), new AbortController().signal, { priority: 'foreground' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(order).toEqual(['background'])
  controller.abort()
  await vi.advanceTimersByTimeAsync(49)
  expect(order).toEqual(['background'])
  await vi.advanceTimersByTimeAsync(1)
  await expect(background).resolves.toMatchObject({ name: 'AbortError' })
  await foreground
  expect(order).toEqual(['background', 'cleaned', 'foreground'])
})

it('失败后立即拒绝所有已排队优先级，不挂起六十秒也不自动重试', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  let fail!: (reason: Error) => void
  const first = schedulePreviewRequest(() => new Promise<void>((_resolve, reject) => fail = reject), new AbortController().signal).catch(error => error)
  await vi.advanceTimersByTimeAsync(0)
  const queuedTask = vi.fn().mockResolvedValue('unexpected')
  const foreground = schedulePreviewRequest(queuedTask, new AbortController().signal, { priority: 'foreground' }).catch(error => error)
  const background = schedulePreviewRequest(queuedTask, new AbortController().signal, { priority: 'background' }).catch(error => error)
  fail(new Error('限流'))
  await first
  await expect(foreground).resolves.toMatchObject({ message: expect.stringContaining('暂停') })
  await expect(background).resolves.toMatchObject({ message: expect.stringContaining('暂停') })
  expect(queuedTask).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(queuedTask).not.toHaveBeenCalled()
})

it('优先级回调异常只拒绝对应任务，不消耗请求间隔或触发 API 冷却', async () => {
  const { schedulePreviewRequest } = await import('../previewRequests')
  const task = vi.fn().mockResolvedValue('ok')
  const invalid = schedulePreviewRequest(task, new AbortController().signal, {
    priority: () => {
      throw new Error('优先级不可用')
    },
  }).catch(error => error)
  const valid = schedulePreviewRequest(task, new AbortController().signal)
  await vi.advanceTimersByTimeAsync(0)
  await expect(invalid).resolves.toMatchObject({ message: '优先级不可用' })
  await expect(valid).resolves.toBe('ok')
  expect(task).toHaveBeenCalledTimes(1)
})
