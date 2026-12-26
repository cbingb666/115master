import type { LibraryVersion } from '../model'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GalleryReadError } from '@/gallery/media/read'

const { loadSource, read, open } = vi.hoisted(() => ({
  loadSource: vi.fn(async (..._args: unknown[]) => []),
  read: vi.fn(),
  open: vi.fn<typeof import('@/gallery/media/frames').openFrames>(),
}))
vi.mock('@/gallery/media/frames', () => ({ openFrames: open }))
vi.mock('@/gallery/media/read', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/gallery/media/read')>()
  return {
    ...actual,
    GalleryPool: class {
      read = read
    },
  }
})
vi.mock('@/pages/video/data/videoSourceRequests', () => ({ hlsSourceRequests: { get: loadSource } }))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getM3u8Url: () => '/mock-master.m3u8' } },
}))

const version = { pickCode: 'cover-pick' } as LibraryVersion & { pickCode: string }
const stream = {
  duration: 9,
  capture: vi.fn(async () => { throw new Error('fixture has no frame') }),
  close: vi.fn(),
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubGlobal('location', new URL('http://127.0.0.1:5277/'))
  vi.stubGlobal('VideoDecoder', class {})
  vi.stubGlobal('OffscreenCanvas', class {})
  vi.stubGlobal('createImageBitmap', vi.fn())
  open.mockImplementation(async (url, load, signal, code, sources) => {
    await sources!(code!, signal, loadSource)
    await load({ url, kind: 'playlist', signal })
    return stream
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('影库截帧读取', () => {
  it('按一秒间隔读取，已取消的分片不会发出', async () => {
    const { captureLibraryCover } = await import('../coverFrames')
    const session = new AbortController()
    const task = new AbortController()
    const result = captureLibraryCover(version, task.signal, session.signal).catch(error => error)
    await vi.advanceTimersByTimeAsync(999)
    expect(loadSource).toHaveBeenCalledTimes(1)
    expect(loadSource.mock.calls[0]?.[1]).toBe('background')
    expect(read).not.toHaveBeenCalled()
    task.abort()
    await vi.advanceTimersByTimeAsync(1)
    expect(read).not.toHaveBeenCalled()
    expect(await result).toEqual(task.signal.reason)
  })

  it('限流后按 Retry-After 暂停，同一批次及冷却期间不读后续片源', async () => {
    const { captureLibraryCover } = await import('../coverFrames')
    const signal = new AbortController().signal
    const limited = new GalleryReadError('http', 429, '3600')
    read.mockRejectedValueOnce(limited)
    const first = captureLibraryCover(version, signal, signal).catch(error => error)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await first).toBe(limited)
    expect(stream.capture).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(3_599_000)
    await expect(captureLibraryCover({ ...version, pickCode: 'other' }, signal, signal)).rejects.toThrow('封面截帧暂停')
    expect(loadSource).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    read.mockRejectedValueOnce(new Error('fixture stops after verifying the recovery delay'))
    const recovered = captureLibraryCover(version, signal, signal).catch(error => error)
    await vi.advanceTimersByTimeAsync(3999)
    expect(read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(read).toHaveBeenCalledTimes(2)
    expect(await recovered).toBeInstanceOf(Error)
  })
})
