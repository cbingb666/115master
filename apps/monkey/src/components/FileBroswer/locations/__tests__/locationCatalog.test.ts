import { describe, expect, it, vi } from 'vitest'
import { createLocationCatalog } from '../locationCatalog'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('location catalog', () => {
  it('presents registered location sources in stable order', async () => {
    const catalog = createLocationCatalog([
      {
        key: 'shortcuts',
        label: '快捷入口',
        order: 20,
        load: async () => [
          { key: 'shortcut:20', label: '电影', cid: '20' },
          { key: 'shortcut:30', label: '字幕', cid: '30' },
        ],
      },
      {
        key: 'root',
        label: '位置',
        order: 10,
        load: async () => [{ key: 'root:0', label: '根目录', cid: '0' }],
      },
    ])

    await catalog.load()

    expect(catalog.groups.value).toEqual([
      {
        key: 'root',
        label: '位置',
        order: 10,
        state: 'ready',
        items: [{ key: 'root:0', label: '根目录', cid: '0' }],
      },
      {
        key: 'shortcuts',
        label: '快捷入口',
        order: 20,
        state: 'ready',
        items: [
          { key: 'shortcut:20', label: '电影', cid: '20' },
          { key: 'shortcut:30', label: '字幕', cid: '30' },
        ],
      },
    ])
  })

  it('keeps successful locations available when one source fails', async () => {
    const catalog = createLocationCatalog([
      {
        key: 'root',
        label: '位置',
        order: 10,
        load: async () => [{ key: 'root:0', label: '根目录', cid: '0' }],
      },
      {
        key: 'shortcuts',
        label: '快捷入口',
        order: 20,
        load: async () => {
          throw new Error('快捷入口加载失败')
        },
      },
    ])

    await catalog.load()

    expect(catalog.groups.value).toEqual([
      {
        key: 'root',
        label: '位置',
        order: 10,
        state: 'ready',
        items: [{ key: 'root:0', label: '根目录', cid: '0' }],
      },
      {
        key: 'shortcuts',
        label: '快捷入口',
        order: 20,
        state: 'error',
        items: [],
        error: {
          message: '快捷入口加载失败',
          retryable: false,
        },
      },
    ])
  })

  it('publishes a ready source without waiting for slower sources', async () => {
    const shortcuts = deferred<readonly { key: string, label: string, cid: string }[]>()
    const catalog = createLocationCatalog([
      {
        key: 'root',
        label: '位置',
        order: 10,
        load: async () => [{ key: 'root:0', label: '根目录', cid: '0' }],
      },
      {
        key: 'shortcuts',
        label: '快捷入口',
        order: 20,
        load: () => shortcuts.promise,
      },
    ])

    const loading = catalog.load()

    await vi.waitFor(() => expect(catalog.groups.value[0]?.state).toBe('ready'))
    expect(catalog.groups.value[1]?.state).toBe('loading')
    shortcuts.resolve([])
    await loading
  })

  it('retries only the failed location source', async () => {
    let attempts = 0
    let rootLoads = 0
    const catalog = createLocationCatalog([
      {
        key: 'root',
        label: '位置',
        order: 10,
        load: async () => {
          rootLoads++
          return [{ key: 'root:0', label: '根目录', cid: '0' }]
        },
      },
      {
        key: 'shortcuts',
        label: '快捷入口',
        order: 20,
        load: async () => {
          attempts++
          if (attempts === 1)
            throw new Error('暂时不可用')
          return [{ key: 'shortcut:20', label: '电影', cid: '20' }]
        },
      },
    ])

    await catalog.load()
    await catalog.retry('shortcuts')

    expect(rootLoads).toBe(1)
    expect(catalog.groups.value[1]).toEqual({
      key: 'shortcuts',
      label: '快捷入口',
      order: 20,
      state: 'ready',
      items: [{ key: 'shortcut:20', label: '电影', cid: '20' }],
    })
  })

  it('keeps the newest location load when an older request finishes late', async () => {
    const first = deferred<readonly { key: string, label: string, cid: string }[]>()
    const second = deferred<readonly { key: string, label: string, cid: string }[]>()
    let loads = 0
    const catalog = createLocationCatalog([{
      key: 'shortcuts',
      label: '快捷入口',
      order: 20,
      load: () => loads++ === 0 ? first.promise : second.promise,
    }])

    const older = catalog.load()
    const newer = catalog.load()
    second.resolve([{ key: 'shortcut:30', label: '新目录', cid: '30' }])
    await newer
    first.resolve([{ key: 'shortcut:20', label: '旧目录', cid: '20' }])
    await older

    expect(catalog.groups.value[0]?.items).toEqual([
      { key: 'shortcut:30', label: '新目录', cid: '30' },
    ])
  })

  it('keeps previously loaded locations visible when refresh fails', async () => {
    let loads = 0
    const catalog = createLocationCatalog([{
      key: 'shortcuts',
      label: '快捷入口',
      order: 20,
      load: async () => {
        if (loads++ > 0)
          throw new Error('刷新失败')
        return [{ key: 'shortcut:20', label: '电影', cid: '20' }]
      },
    }])

    await catalog.load()
    await catalog.load()

    expect(catalog.groups.value[0]).toEqual({
      key: 'shortcuts',
      label: '快捷入口',
      order: 20,
      state: 'stale',
      items: [{ key: 'shortcut:20', label: '电影', cid: '20' }],
      error: { message: '刷新失败', retryable: false },
    })
  })
})
