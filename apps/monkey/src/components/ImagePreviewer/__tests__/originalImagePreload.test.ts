import type { Share } from '@115master/drive115'
import { expect, it, vi } from 'vitest'
import { createOriginalImagePreloader, originalPreloadCount } from '../originalImagePreload'

const files = Array.from({ length: 12 }, (_, index) => ({ fc: 1, fid: String(index), pc: `image-${index}`, n: `${index}.jpg`, s: 1024, u: `https://example.test/${index}.jpg` }) as Share.Entity.FileItem)
const policy = { browseInterval: 1000 }
const result = { src: 'blob:fixture', original: true }

it('uses 2–6 neighbors according to browsing speed and device constraints', () => {
  expect(originalPreloadCount(policy)).toBe(4)
  expect(originalPreloadCount({ browseInterval: 300 })).toBe(6)
  expect(originalPreloadCount({ browseInterval: 300, saveData: true })).toBe(2)
  expect(originalPreloadCount({ browseInterval: 300, effectiveType: '3g' })).toBe(2)
  expect(originalPreloadCount({ browseInterval: 300, deviceMemory: 4 })).toBe(2)
})

it('waits for the current image to settle, then prefers its forward and reverse neighbors', async () => {
  const prefetch = vi.fn().mockResolvedValue(result)
  const preloader = createOriginalImagePreloader({ prefetch })
  preloader.select(files, 4, 1, policy)
  expect(prefetch).not.toHaveBeenCalled()
  preloader.start()
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(4))
  expect(prefetch.mock.calls.map(([file]) => file.fid)).toEqual(['5', '3', '6', '7'])
  preloader.select(files, 8, -1, policy)
  preloader.start()
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(8))
  expect(prefetch.mock.calls.slice(4).map(([file]) => file.fid)).toEqual(['7', '9', '6', '5'])
  preloader.dispose()
})

it('keeps a request in the overlapping window and downloads only one neighbor at a time', async () => {
  let finish!: () => void
  const prefetch = vi.fn((_item: Share.Entity.FilesItem, signal: AbortSignal) => new Promise<typeof result>((resolve, reject) => {
    finish = () => resolve(result)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const preloader = createOriginalImagePreloader({ prefetch })
  preloader.select(files, 4, 1, policy)
  preloader.start()
  preloader.select(files, 3, 1, policy)
  preloader.start()
  expect(prefetch).toHaveBeenCalledTimes(1)
  expect(prefetch.mock.calls[0]![1].aborted).toBe(false)
  finish()
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2))
  preloader.dispose()
  await Promise.resolve()
  expect(prefetch.mock.calls[1]![1].aborted).toBe(true)
  expect(prefetch).toHaveBeenCalledTimes(2)
})

it('protects the new current image before cancelling its background subscription', async () => {
  let current = ''
  let currentAtAbort = ''
  const prefetch = vi.fn((_item: Share.Entity.FilesItem, signal: AbortSignal) => new Promise<typeof result>((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      currentAtAbort = current
      reject(signal.reason)
    }, { once: true })
  }))
  const preloader = createOriginalImagePreloader({ prefetch, setCurrent: item => current = item.fc === 1 ? item.fid : item.cid })
  preloader.select(files, 4, 1, policy)
  preloader.start()
  preloader.select(files, 5, 1, policy)
  await Promise.resolve()
  expect(currentAtAbort).toBe('5')
  expect(prefetch).toHaveBeenCalledTimes(1)
  preloader.dispose()
})

it('fills an initial boundary window and discovers new neighbors after page append', async () => {
  const prefetch = vi.fn().mockResolvedValue(result)
  const preloader = createOriginalImagePreloader({ prefetch })
  preloader.select(files.slice(0, 2), 0, 1, policy)
  preloader.start()
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(1))
  preloader.refresh(files, 0, 1, policy)
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(4))
  expect(prefetch.mock.calls.map(([file]) => file.fid)).toEqual(['1', '2', '3', '4'])
  preloader.dispose()
})

it('reserves the current image and nearer neighbors before larger distant files', async () => {
  const prefetch = vi.fn().mockResolvedValue(result)
  const preloader = createOriginalImagePreloader({ prefetch })
  preloader.select(files, 4, 1, { ...policy, maxCacheBytes: 3 * 1024 })
  preloader.start()
  await vi.waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2))
  expect(prefetch.mock.calls.map(([file]) => file.fid)).toEqual(['5', '3'])
  preloader.dispose()
})
