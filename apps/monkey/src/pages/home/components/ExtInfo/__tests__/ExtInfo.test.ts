// @vitest-environment jsdom

import type { JavInfo } from '@/utils/jav/jav'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { JAV_SOURCE } from '@/utils/jav/jav'

const mocks = vi.hoisted(() => ({
  javDBCache: vi.fn<(avNumber: string) => Promise<JavInfo | undefined>>(),
  javDBInfo: vi.fn<(avNumber: string) => Promise<JavInfo | undefined>>(),
  javBusCache: vi.fn<(avNumber: string) => Promise<JavInfo | undefined>>(),
  javBusInfo: vi.fn<(avNumber: string) => Promise<JavInfo | undefined>>(),
  visible: undefined as unknown as { value: boolean },
}))

vi.mock('@vueuse/core', async (original) => {
  const actual = await original<typeof import('@vueuse/core')>()
  const { ref } = await import('vue')
  return {
    ...actual,
    useElementVisibility: () => {
      const visible = ref(false)
      mocks.visible = visible
      return visible
    },
  }
})

vi.mock('@/utils/jav', async (original) => {
  const actual = await original<typeof import('@/utils/jav')>()
  return {
    Jav: actual.Jav,
    JavDB: class {
      source = JAV_SOURCE.JAVDB
      getInfoByCache = mocks.javDBCache
      getInfo = mocks.javDBInfo
    },
    JavBus: class {
      source = JAV_SOURCE.JAVBUS
      getInfoByCache = mocks.javBusCache
      getInfo = mocks.javBusInfo
    },
  }
})

const { default: ExtInfo } = await import('../index')

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.clearAllMocks()
  mocks.javDBCache.mockResolvedValue(undefined)
  mocks.javBusCache.mockResolvedValue(undefined)
  mocks.javDBInfo.mockResolvedValue(undefined)
  mocks.javBusInfo.mockResolvedValue(undefined)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

describe('official ExtInfo lookup sources', () => {
  it.each(['not found', 'empty result'])('falls back from JavDB to JavBus on %s', async (result) => {
    const { Jav } = await import('@/utils/jav')
    if (result === 'not found')
      mocks.javDBInfo.mockRejectedValueOnce(new Jav.NotFound())
    mocks.javBusInfo.mockResolvedValueOnce({
      provider: {
        name: JAV_SOURCE.JAVBUS,
        baseUrl: 'https://www.javbus.com',
        detailUrl: 'https://www.javbus.com/ABC-123',
        searchUrl: 'https://www.javbus.com/search/ABC-123',
      },
      uniqueIds: [
        { type: 'other', value: 'other-id', default: true },
        { type: 'jav', value: 'ABC-123' },
      ],
      premiered: '2025-03-04',
      runtime: 160,
      directors: [{ name: '示例导演' }],
      genres: [{ name: '示例类型' }],
      title: '示例影片标题',
    })

    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(ExtInfo, { avNumber: 'ABC-123' }),
    })
    app.mount(root)
    apps.push(app)
    mocks.visible.value = true

    await vi.waitFor(() => expect(root.textContent).toContain('JavBus 示例影片标题'))
    expect(root.querySelectorAll('a[href="https://www.javbus.com/ABC-123"]')[1]?.textContent).toBe('ABC-123')
    expect(root.textContent).toContain('2025-03-04')
    expect(root.textContent).toContain('2小时 40分钟')
    expect(root.textContent).toContain('示例导演')
    expect(root.textContent).toContain('示例类型')
    expect(mocks.javDBCache).toHaveBeenCalledExactlyOnceWith('ABC-123')
    expect(mocks.javBusCache).toHaveBeenCalledExactlyOnceWith('ABC-123')
    expect(mocks.javDBInfo).toHaveBeenCalledExactlyOnceWith('ABC-123')
    expect(mocks.javBusInfo).toHaveBeenCalledExactlyOnceWith('ABC-123')
  })

  it('does not try a second source when the preview closes during a lookup', async () => {
    const { Jav } = await import('@/utils/jav')
    let reject!: (error: Error) => void
    const pending = new Promise<JavInfo | undefined>((_, fail) => {
      reject = fail
    })
    mocks.javDBInfo.mockReturnValueOnce(pending)
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(ExtInfo, { avNumber: 'ABC-123' }) })
    app.mount(root)
    mocks.visible.value = true
    await vi.waitFor(() => expect(mocks.javDBInfo).toHaveBeenCalledOnce())

    app.unmount()
    reject(new Jav.NotFound())
    await pending.catch(() => {})
    expect(mocks.javBusInfo).not.toHaveBeenCalled()
  })

  it('shows empty state when neither JavDB nor JavBus finds the code', async () => {
    const { Jav } = await import('@/utils/jav')
    mocks.javDBInfo.mockRejectedValueOnce(new Jav.NotFound())
    mocks.javBusInfo.mockRejectedValueOnce(new Jav.NotFound())

    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(ExtInfo, { avNumber: 'XYZ-999' }),
    })
    app.mount(root)
    apps.push(app)
    mocks.visible.value = true

    await vi.waitFor(() => expect(root.textContent).toContain('未找到番号 [XYZ-999] 信息'))
  })
})
