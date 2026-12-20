import { expect, it, vi } from 'vitest'
import { promiseDelay, promiseWithTimeout } from './index.ts'

it('promiseDelay', async () => {
  vi.useFakeTimers()
  try {
    let resolved = false
    const delay = promiseDelay(50).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(49)
    expect(resolved).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await delay
    expect(resolved).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  }
  finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})

it('promiseWithTimeout resolves when fn is fast', async () => {
  vi.useFakeTimers()
  try {
    let resolved: string | undefined
    const task = promiseWithTimeout(
      () => promiseDelay(30).then(() => 'ok'),
      100,
    ).then((value) => {
      resolved = value
      return value
    })

    await vi.advanceTimersByTimeAsync(29)
    expect(resolved).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1)
    await expect(task).resolves.toBe('ok')
    expect(vi.getTimerCount()).toBe(0)
  }
  finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})

it('promiseWithTimeout rejects when fn is slow', async () => {
  vi.useFakeTimers()
  try {
    let outcome: { status: 'resolved', value: unknown } | { status: 'rejected', error: unknown } | undefined
    const settled = promiseWithTimeout(() => promiseDelay(200), 50).then(
      (value) => {
        outcome = { status: 'resolved', value }
      },
      (error: unknown) => {
        outcome = { status: 'rejected', error }
      },
    )

    await vi.advanceTimersByTimeAsync(49)
    expect(outcome).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1)
    await settled
    expect(outcome?.status).toBe('rejected')
    if (outcome?.status === 'rejected') {
      expect(outcome.error).toBeInstanceOf(Error)
      expect((outcome.error as Error).message).toBe('Timeout')
    }
  }
  finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})
