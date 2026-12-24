import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { clearFolderHierarchy, folderParentsFor } from '@/mediaLibrary/folderHierarchy'
import { useSearchFolderMeta } from '../searchMeta'
import { createSearchRequestGate } from '../searchRequestGate'

const mocks = vi.hoisted(() => ({
  getFileInfo: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFileInfo: mocks.getFileInfo,
    },
  },
}))

const SOURCE_ID = '115:search-meta-test'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('搜索目录元信息队列', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
    mocks.getFileInfo.mockReset()
    clearFolderHierarchy()
  })

  afterEach(() => {
    vi.useRealTimers()
    clearFolderHierarchy()
  })

  it('deduplicates same-folder requests, caches ancestor paths and records folder relations', async () => {
    mocks.getFileInfo.mockResolvedValue({
      state: true,
      data: {
        file_id: '103',
        file_name: '多格式样例',
        paths: [
          { file_id: '0', file_name: '全部文件' },
          { file_id: '100', file_name: '视频与字幕' },
        ],
        count: 5,
        folder_count: 2,
      },
    })
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => SOURCE_ID,
    }))!
    meta.sync(['103', '103', '0', ''])
    meta.sync(['103'])
    await vi.advanceTimersByTimeAsync(0)

    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)
    expect(mocks.getFileInfo.mock.calls[0]![0]).toEqual({ cid: '103' })
    expect(meta.metas.get('103')).toEqual({
      path: '全部文件 / 视频与字幕 / 多格式样例',
      parentPath: '全部文件 / 视频与字幕',
      count: 7,
    })
    expect(meta.metas.get('100')).toEqual({
      path: '全部文件 / 视频与字幕',
      parentPath: '全部文件',
    })
    expect(folderParentsFor(SOURCE_ID)).toEqual({ 100: '0', 103: '100' })
    meta.sync([])
    scope.stop()
    gate.dispose()
  })

  it('cancels stale queued and active requests and ignores late responses', async () => {
    const oldRequest = deferred<unknown>()
    const signals = new Map<string, AbortSignal | undefined>()
    mocks.getFileInfo.mockImplementation(({ cid }: { cid: string }, signal?: AbortSignal) => {
      signals.set(cid, signal)
      if (cid === '103')
        return oldRequest.promise
      return Promise.resolve({
        state: true,
        data: {
          file_id: '107',
          parent_id: '105',
          file_name: '拍摄素材',
          paths: [
            { file_id: '0', file_name: '全部文件' },
            { file_id: '105', file_name: '文档与其他' },
          ],
          count: 1,
          folder_count: 0,
        },
      })
    })
    const gate = createSearchRequestGate({ minIntervalMs: 500 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => SOURCE_ID,
    }))!
    meta.sync(['103', '107'])
    await vi.advanceTimersByTimeAsync(0)
    expect(signals.get('103')?.aborted).toBe(false)

    meta.sync(['107'])
    expect(signals.get('103')?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(499)
    expect(signals.has('107')).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(signals.has('107')).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.get('107')?.path).toBe('全部文件 / 文档与其他 / 拍摄素材')

    oldRequest.resolve({
      state: true,
      data: { file_name: '旧结果', paths: [{ file_id: '0', file_name: '全部文件' }] },
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.get('103')).toBeUndefined()
    meta.sync([])
    scope.stop()
    gate.dispose()
  })

  it('does not permanently cache failures and can request again on the next sync', async () => {
    mocks.getFileInfo
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce({
        state: true,
        data: {
          file_name: '恢复目录',
          paths: [{ file_id: '0', file_name: '全部文件' }],
        },
      })
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => SOURCE_ID,
    }))!
    meta.sync(['200'])
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.get('200')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(200)
    meta.sync(['200'], { retryFailed: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.get('200')?.path).toBe('全部文件 / 恢复目录')
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)
    meta.sync([])
    scope.stop()
    gate.dispose()
  })

  it('fetches own meta and count when an ancestor folder was cached only as a path', async () => {
    mocks.getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => {
      if (cid === '502') {
        return {
          state: true,
          data: {
            file_id: '502',
            parent_id: '501',
            file_name: '子目录',
            paths: [
              { file_id: '0', file_name: '全部文件' },
              { file_id: '501', file_name: '父目录' },
            ],
            count: 5,
            folder_count: 2,
          },
        }
      }
      if (cid === '503') {
        return {
          state: true,
          data: {
            file_id: '503',
            parent_id: '501',
            file_name: '另一个子目录',
            paths: [
              { file_id: '0', file_name: '全部文件' },
              { file_id: '501', file_name: '父目录' },
            ],
            count: 1,
            folder_count: 0,
          },
        }
      }
      return {
        state: true,
        data: {
          file_id: '501',
          parent_id: '0',
          file_name: '父目录',
          paths: [{ file_id: '0', file_name: '全部文件' }],
          count: 7,
          folder_count: 1,
        },
      }
    })
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => SOURCE_ID,
    }))!

    meta.sync(['502'])
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.get('502')?.count).toBe(7)
    expect(meta.metas.get('501')).toEqual({
      path: '全部文件 / 父目录',
      parentPath: '全部文件',
    })
    expect(meta.hasSelfMeta('501')).toBe(false)

    meta.sync(['501'])
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.getFileInfo.mock.calls.map(call => call[0])).toEqual([
      { cid: '502' },
      { cid: '501' },
    ])
    expect(meta.metas.get('501')).toEqual({
      path: '全部文件 / 父目录',
      parentPath: '全部文件',
      count: 8,
    })
    expect(meta.hasSelfMeta('501')).toBe(true)

    meta.sync(['503'])
    await vi.advanceTimersByTimeAsync(200)
    expect(meta.metas.get('501')).toEqual({
      path: '全部文件 / 父目录',
      parentPath: '全部文件',
      count: 8,
    })
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(3)
    meta.sync([])
    scope.stop()
    gate.dispose()
  })

  it('retries a failed folder once for a new demand set or dependency without looping', async () => {
    let available = false
    mocks.getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => {
      if (!available)
        throw new Error('temporary failure')
      return {
        state: true,
        data: {
          file_id: cid,
          file_name: `Folder-${cid}`,
          paths: [{ file_id: '0', file_name: '全部文件' }],
          count: 3,
          folder_count: 1,
        },
      }
    })
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => SOURCE_ID,
    }))!

    meta.sync(['105'], { demandKey: 'rows-1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)

    meta.sync(['105'], { demandKey: 'rows-1' })
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)

    meta.sync(['105'], { demandKey: 'rows-2' })
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)

    meta.sync(['105'], { demandKey: 'rows-2' })
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)

    available = true
    meta.sync(['105', '106'], { demandKey: 'rows-2' })
    await vi.advanceTimersByTimeAsync(400)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(4)
    expect(meta.metas.get('105')?.count).toBe(4)
    expect(meta.metas.get('106')?.count).toBe(4)
    meta.sync([])
    scope.stop()
    gate.dispose()
  })

  it('cancels pending work when the overlay becomes inactive', async () => {
    const active = ref(true)
    const pending = deferred<unknown>()
    const signals: AbortSignal[] = []
    mocks.getFileInfo.mockImplementation((_params: unknown, signal?: AbortSignal) => {
      if (signal)
        signals.push(signal)
      return pending.promise
    })
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => active.value,
      gate,
      sourceId: () => SOURCE_ID,
    }))!
    meta.sync(['300'])
    await vi.advanceTimersByTimeAsync(0)
    expect(signals[0]?.aborted).toBe(false)
    active.value = false
    expect(signals[0]?.aborted).toBe(true)
    meta.sync(['300'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)
    pending.resolve({ state: true, data: { file_name: '忽略', paths: [] } })
    scope.stop()
    gate.dispose()
  })

  it('does not duplicate queued folders across repeated syncs and does not auto-retry failures', async () => {
    const signals: Record<string, AbortSignal | undefined> = {}
    mocks.getFileInfo.mockImplementation(({ cid }: { cid: string }, signal?: AbortSignal) => {
      signals[cid] = signal
      if (cid === '200')
        return Promise.reject(new Error('folder meta failed'))
      return Promise.resolve({
        state: true,
        data: {
          file_id: cid,
          file_name: `Folder ${cid}`,
          paths: [{ file_id: '0', file_name: '全部文件' }],
          count: 1,
        },
      })
    })
    const gate = createSearchRequestGate({ minIntervalMs: 200 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => SOURCE_ID,
    }))!
    meta.sync(['200', '201'])
    meta.sync(['200', '201'])
    meta.sync(['200', '201'])
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)

    meta.sync(['200', '201'])
    meta.sync(['200', '201'])
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(2)
    expect(meta.metas.has('200')).toBe(false)
    expect(meta.metas.has('201')).toBe(true)

    meta.sync(['200'], { retryFailed: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(3)
    meta.sync([])
    scope.stop()
    gate.dispose()
  })

  it('isolates cached folder metadata and in-flight responses by sourceId on account switch', async () => {
    const sourceA = ref('115:account-a')
    const pending = deferred<unknown>()
    let pendingUsed = false
    mocks.getFileInfo.mockImplementation(({ cid }: { cid: string }) => {
      if (!pendingUsed && sourceA.value === '115:account-a' && cid === '300') {
        pendingUsed = true
        return pending.promise
      }
      return Promise.resolve({
        state: true,
        data: {
          file_id: cid,
          file_name: `${sourceA.value}-${cid}`,
          paths: [{ file_id: '0', file_name: '全部文件' }],
          count: 1,
        },
      })
    })
    const gate = createSearchRequestGate({ minIntervalMs: 0 })
    const scope = effectScope()
    const meta = scope.run(() => useSearchFolderMeta({
      active: () => true,
      gate,
      sourceId: () => sourceA.value,
    }))!
    meta.sync(['300'])
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)

    sourceA.value = '115:account-b'
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.has('300')).toBe(false)
    pending.resolve({
      state: true,
      data: { file_id: '300', file_name: '账号A目录', paths: [{ file_id: '0', file_name: '全部文件' }], count: 9 },
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.has('300')).toBe(false)

    meta.sync(['300'])
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.get('300')?.path).toBe('全部文件 / 115:account-b-300')
    expect(meta.metas.get('300')?.count).toBe(1)
    expect(folderParentsFor('115:account-b')).toMatchObject({ 300: '0' })

    sourceA.value = '115:account-a'
    await vi.advanceTimersByTimeAsync(0)
    expect(meta.metas.has('300')).toBe(false)
    meta.sync(['300'])
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(3)
    expect(meta.metas.get('300')?.path).toBe('全部文件 / 115:account-a-300')
    meta.sync([])
    scope.stop()
    gate.dispose()
  })
})
