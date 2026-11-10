import { expect, it, vi } from 'vitest'
import { SerialQueue } from './serialQueue.ts'

it('removes cancelled queued work without executing it', async () => {
  const queue = new SerialQueue()
  let finish!: () => void
  const active = queue.run(() => new Promise<void>((resolve) => {
    finish = resolve
  }))
  const controller = new AbortController()
  const action = vi.fn(async () => 'unexpected')
  const queued = queue.run(action, controller.signal)
  controller.abort()
  await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
  finish()
  await active
  expect(action).not.toHaveBeenCalled()
  await expect(queue.run(async () => 'next')).resolves.toBe('next')
})

it('bounds waiting work and expires it without running it later', async () => {
  vi.useFakeTimers()
  try {
    const queue = new SerialQueue()
    let finish!: () => void
    const active = queue.run(() => new Promise<void>((resolve) => {
      finish = resolve
    }))
    const action = vi.fn(async () => undefined)
    const waiting = Array.from({ length: 20 }, () => queue.run(action).catch(error => error))
    await expect(queue.run(action)).rejects.toMatchObject({ code: 'TOOL_QUEUE_FULL', requestSent: false })
    await vi.advanceTimersByTimeAsync(30000)
    expect(await Promise.all(waiting)).toEqual(Array.from({ length: 20 }, () => expect.objectContaining({ code: 'TOOL_QUEUE_TIMEOUT', requestSent: false })))
    finish()
    await active
    expect(action).not.toHaveBeenCalled()
  }
  finally {
    vi.useRealTimers()
  }
})
