import { createTwoLayerCache } from '@115master/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

interface FakeKeyRange {
  kind: 'only' | 'upperBound'
  value: unknown
}

function createMinimalFakeIDB(onPut?: (record: Record<string, unknown>) => Promise<void> | void, onClear?: () => void) {
  const stores = new Map<string, Map<string, Record<string, unknown>>>()

  function makeReq<T>() {
    return {
      result: undefined as T,
      error: null as Error | null,
      onsuccess: null as ((ev: Event) => void) | null,
      onerror: null as ((ev: Event) => void) | null,
      onupgradeneeded: null as ((ev: Event) => void) | null,
    }
  }

  const factory = {
    open() {
      const req = makeReq<IDBDatabase>()
      queueMicrotask(() => {
        const db = {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          onversionchange: null,
          createObjectStore(name: string) {
            stores.set(name, new Map())
            return { createIndex: () => ({}) }
          },
          transaction(storeName: string) {
            const map = stores.get(storeName)!
            let pending = 0
            let scheduled = false
            const tx = {
              error: null,
              oncomplete: null as (() => void) | null,
              onerror: null as (() => void) | null,
              onabort: null as (() => void) | null,
              objectStore() {
                const done = () => {
                  if (pending === 0 && !scheduled) {
                    scheduled = true
                    queueMicrotask(() => tx.oncomplete?.())
                  }
                }
                return {
                  get(key: unknown) {
                    const r = makeReq<unknown>()
                    pending++
                    queueMicrotask(() => {
                      pending--
                      r.result = map.get(JSON.stringify(key))
                      r.onsuccess?.(new Event('success'))
                      done()
                    })
                    return r
                  },
                  put(record: Record<string, unknown>) {
                    const r = makeReq<unknown>()
                    pending++
                    void (async () => {
                      await Promise.resolve()
                      await onPut?.(record)
                      map.set(JSON.stringify([record.namespace, record.key]), record)
                      pending--
                      r.onsuccess?.(new Event('success'))
                      done()
                    })()
                    return r
                  },
                  clear() {
                    const r = makeReq<void>()
                    pending++
                    queueMicrotask(() => {
                      pending--
                      onClear?.()
                      map.clear()
                      r.onsuccess?.(new Event('success'))
                      done()
                    })
                    return r
                  },
                  openCursor() {
                    const r = makeReq<null>()
                    pending++
                    queueMicrotask(() => {
                      pending--
                      r.result = null
                      r.onsuccess?.(new Event('success'))
                      done()
                    })
                    return r
                  },
                }
              },
            }
            return tx
          },
          close() {},
        } as unknown as IDBDatabase
        req.result = db
        if (!stores.size)
          req.onupgradeneeded?.(new Event('upgradeneeded'))
        req.onsuccess?.(new Event('success'))
      })
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory

  return factory
}

function deferred() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.stubGlobal('IDBKeyRange', {
    only: (value: unknown): FakeKeyRange => ({ kind: 'only', value }),
    upperBound: (value: unknown): FakeKeyRange => ({ kind: 'upperBound', value }),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('等待已开始的视频封面写入，清理完成后才接收新封面写入，避免旧帧回写', async () => {
  const started = deferred()
  const release = deferred()
  const operations: string[] = []
  const fakeIdb = createMinimalFakeIDB(
    async (record) => {
      if (record.key === 'existing') {
        started.resolve()
        await release.promise
      }
      operations.push(String(record.key))
    },
    () => {
      operations.push('clear')
    },
  )

  const { image } = createTwoLayerCache({ indexedDB: fakeIdb })
  const hook = vi.fn()
  image.onClear(hook)
  const meta = { width: 640, height: 360, frameTime: 24, seekTime: 24 }

  const existingWrite = image.set('video-cover', 'existing', new Blob(['old']), { ttlMs: 60_000, meta })
  await started.promise
  const clear = image.clear()
  const laterWrite = image.set('video-cover', 'later', new Blob(['new']), { ttlMs: 60_000, meta })
  expect(hook).toHaveBeenCalledOnce()

  release.resolve()
  await Promise.all([existingWrite, clear, laterWrite])

  expect(operations).toEqual(['existing', 'clear', 'later'])
  expect(await image.get('video-cover', 'existing')).toBeUndefined()
  expect((await image.get<typeof meta>('video-cover', 'later'))?.meta).toEqual(meta)
})
