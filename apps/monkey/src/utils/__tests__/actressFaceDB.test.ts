import type { ActressFaceData } from '../cache/actressFaceCache'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ActressFaceDB } from '../actressFaceDB'

const mocks = vi.hoisted(() => ({
  get: vi.fn<() => Promise<ActressFaceData | null>>(),
  save: vi.fn(),
  request: vi.fn(),
  notify: vi.fn(),
}))

vi.mock('$', () => ({ GM_notification: mocks.notify }))
vi.mock('../request/gmRequest', () => ({
  GMRequest: class {
    get = mocks.request
  },
}))
vi.mock('../cache/actressFaceCache', () => ({
  actressFaceCache: {
    getActressData: mocks.get,
    getLastUpdateTime: async () => (await mocks.get())?.timestamp ?? -1,
    saveActressData: mocks.save,
  },
}))

const content = { Content: { Studio: { '演员.jpg': '头像.jpg?t=123' } } }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.get.mockResolvedValue(null)
  mocks.save.mockResolvedValue(undefined)
  vi.stubGlobal('fetch', mocks.request)
})

afterEach(() => vi.unstubAllGlobals())

describe('actressFaceDB', () => {
  it('初始化下载失败会结束，并允许下次初始化重试', async () => {
    const db = new ActressFaceDB()
    mocks.request.mockRejectedValue(new Error('offline'))

    await expect(db.init()).rejects.toThrow('offline')

    mocks.request.mockResolvedValue(Response.json(content))
    await db.init()
    expect(await db.findActress('演员')).toMatchObject({ filename: '头像.jpg?t=123' })
  }, 1000)

  it('更新失败仍可查询过期缓存，重试成功后替换为新头像', async () => {
    const db = new ActressFaceDB()
    mocks.get.mockResolvedValue({
      timestamp: Date.now() - 2 * 24 * 60 * 60 * 1000,
      imageMap: [['演员', [{ folder: 'Studio', filename: '旧头像.jpg?t=1', timestamp: 1 }]]],
    })
    mocks.request.mockRejectedValue(new Error('offline'))

    await db.init()
    expect(await db.findActress('演员')).toMatchObject({ filename: '旧头像.jpg?t=1' })
    expect(await db.checkUpdate()).toBe(true)
    expect(mocks.save).not.toHaveBeenCalled()

    mocks.request.mockResolvedValue(Response.json(content))
    await db.init()
    expect(await db.findActress('演员')).toMatchObject({ filename: '头像.jpg?t=123' })
    expect(await db.checkUpdate()).toBe(false)
    expect(mocks.save).toHaveBeenCalledWith([
      ['演员', [{ folder: 'Studio', filename: '头像.jpg?t=123', timestamp: 123 }]],
    ], expect.any(Number))
  })

  it('页面 fetch 被阻止时仍可通过有超时限制的用户脚本请求更新', async () => {
    const db = new ActressFaceDB()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    mocks.request.mockResolvedValue(Response.json(content))

    await db.init()

    expect(await db.findActress('演员')).toMatchObject({ filename: '头像.jpg?t=123' })
    expect(mocks.request).toHaveBeenCalledWith(
      'https://fastly.jsdelivr.net/gh/gfriends/gfriends@latest/Filetree.json',
      expect.objectContaining({ timeout: 30000, responseType: 'text' }),
    )
  })

  it.each(['网络错误', 'HTTP 错误', '无效 JSON', '空数据'])('主源%s时从备用源更新', async (failure) => {
    const db = new ActressFaceDB()
    mocks.request.mockImplementationOnce(async () => {
      if (failure === '网络错误')
        throw new Error('offline')
      if (failure === 'HTTP 错误')
        return new Response('unavailable', { status: 503 })
      if (failure === '无效 JSON')
        return new Response('<html>error</html>')
      return Response.json({ Content: {} })
    }).mockResolvedValueOnce(Response.json(content))

    await db.init()

    expect(await db.findActress('演员')).toMatchObject({ filename: '头像.jpg?t=123' })
    expect(mocks.request).toHaveBeenNthCalledWith(2, 'https://raw.githubusercontent.com/gfriends/gfriends/master/Filetree.json', expect.objectContaining({ timeout: 30000 }))
    expect(mocks.save).toHaveBeenCalledOnce()
    expect(mocks.notify).not.toHaveBeenCalledWith(expect.stringContaining('更新头像数据库失败'))
  })
})
