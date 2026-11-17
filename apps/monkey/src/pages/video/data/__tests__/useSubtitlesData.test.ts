import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subtitleEncodingFixtures } from '@/utils/__tests__/fixtures/subtitles/encoding'

const mocks = vi.hoisted(() => ({
  movies: vi.fn(),
  cat: vi.fn(),
  thunder: vi.fn(),
  get: vi.fn(),
  cache: vi.fn(),
  save: vi.fn(),
  preference: vi.fn(),
}))

vi.mock('@115master/shared', async original => ({
  ...await original<typeof import('@115master/shared')>(),
  FetchRequest: class {
    get = mocks.get
  },
}))

vi.mock('@115master/subtitle-source', () => ({
  subtitleSource: {
    SubtitleCat: class {
      fetchSubtitle = mocks.cat
    },
    Thunder: class {
      fetchSubtitle = mocks.thunder
    },
  },
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { file: { getMoviesSubtitle: mocks.movies } },
}))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: {} }))
vi.mock('@/utils/cache/subtitleCache', () => ({
  subtitleCache: { getCache: mocks.cache, addCache: mocks.save },
}))
vi.mock('@/utils/cache/subtitlePreference', () => ({
  subtitlePreference: { getPreference: mocks.preference },
}))
vi.mock('@/utils/logger', () => ({ appLogger: { warn: vi.fn() } }))

const { useDataSubtitles, searchOnlineSubtitles } = await import('../useSubtitlesData')

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function subtitle(id: string) {
  return { id, title: 'movie', raw: new Blob(['subtitle']), format: 'srt' }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.movies.mockResolvedValue({ data: { list: [] } })
  mocks.cat.mockResolvedValue([])
  mocks.thunder.mockResolvedValue([])
  mocks.get.mockImplementation(async () => new Response('subtitle'))
})

it.each(subtitleEncodingFixtures)('原始字节回归：三个字幕来源保留 $file 字节和字符集', async ({ bytes, contentType }) => {
  const raw = new Blob([bytes], { type: contentType })
  mocks.cat.mockResolvedValue([{ id: 'cat', title: 'sample', raw, format: 'srt' }])
  mocks.thunder.mockResolvedValue([{ id: 'thunder', title: 'sample', raw, format: 'srt' }])
  mocks.movies.mockResolvedValue({
    data: { list: [{ sid: 'built-in', title: 'sample', type: 'srt', url: 'https://example.com/subtitle' }] },
  })
  mocks.get.mockImplementation(async () => new Response(raw))
  const subtitles = useDataSubtitles()

  await subtitles.execute(0, 'sample-pickcode', 'sample', 'sample')

  expect(subtitles.error.value).toBeUndefined()
  expect(subtitles.state.value).toHaveLength(3)
  for (const subtitle of subtitles.state.value) {
    expect(new Uint8Array(await subtitle.raw!.arrayBuffer())).toEqual(bytes)
    expect(subtitle.raw!.type).toBe(contentType)
  }
})

describe('115 字幕资源 URL', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['http://localhost:5261/subtitle.srt', 'http://localhost:5261/subtitle.srt'],
    ['blob:http://localhost:5261/local-subtitle', 'blob:http://localhost:5261/local-subtitle'],
    ['http://example.com/subtitle.srt', 'https://example.com/subtitle.srt'],
    ['https://example.com/subtitle.srt', 'https://example.com/subtitle.srt'],
  ])('通过真实字幕加载保留本地资源并升级远端 HTTP：%s', async (url, expected) => {
    vi.stubGlobal('location', new URL('http://localhost:5261'))
    mocks.movies.mockResolvedValue({
      data: { list: [{ file_id: 'local-subtitle', title: 'sample.srt', type: 'srt', url }] },
    })
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'sample-pickcode')

    expect(mocks.get).toHaveBeenCalledWith(expected)
    expect(subtitles.failedSources.value).toEqual([])
    expect(subtitles.state.value).toHaveLength(1)
    expect(subtitles.state.value[0]).toMatchObject({ id: 'local-subtitle', url: expected, source: 'Upload' })
    expect(await subtitles.state.value[0]!.raw!.text()).toBe('subtitle')
  })

  it.each([
    'blob:https://example.com/foreign-subtitle',
    'blob:null/opaque-subtitle',
    'javascript:alert(1)',
    'data:text/plain,subtitle',
    'invalid subtitle URL',
  ])('拒绝危险资源，同时保留同来源内可用字幕：%s', async (url) => {
    vi.stubGlobal('location', new URL('http://localhost:5261'))
    mocks.movies.mockResolvedValue({
      data: { list: [
        { file_id: 'unsafe', title: 'unsafe.srt', type: 'srt', url },
        { file_id: 'available', title: 'available.srt', type: 'srt', url: 'https://example.com/available.srt' },
      ] },
    })
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'sample-pickcode')

    expect(mocks.get).toHaveBeenCalledExactlyOnceWith('https://example.com/available.srt')
    expect(subtitles.state.value.map(item => item.id)).toEqual(['available'])
    expect(subtitles.failedSources.value).toEqual(['115'])
    expect(subtitles.error.value).toBeUndefined()
  })
})

describe('合并后保留 main 的字幕行为', () => {
  it('内嵌字幕优先，并使用上传文件 ID 匹配字幕偏好', async () => {
    mocks.movies.mockResolvedValue({
      data: {
        list: [
          { file_id: 'upload-id', title: 'movie.srt', type: 'srt', url: 'http://example.com/upload' },
          { sid: 'built-in-id', title: 'different.srt', type: 'srt', url: 'http://example.com/built-in' },
        ],
      },
    })
    mocks.preference.mockResolvedValue({ id: 'upload-id' })
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie.srt', '')

    expect(subtitles.error.value).toBeUndefined()
    expect(subtitles.state.value.map(item => item.id)).toEqual(['built-in-id', 'upload-id'])
    expect(subtitles.state.value[1]).toMatchObject({ source: 'Upload', default: true })
    expect(mocks.get).toHaveBeenCalledWith('https://example.com/upload')
  })

  it('只为历史选中的字幕恢复保存的时间调整', async () => {
    mocks.thunder.mockResolvedValue([subtitle('saved'), subtitle('other')])
    mocks.preference.mockResolvedValue({ id: 'saved', delay: -1.5 })
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', '')

    expect(subtitles.state.value.find(item => item.id === 'saved')).toMatchObject({ default: true, delay: -1.5 })
    expect(subtitles.state.value.find(item => item.id === 'other')).not.toHaveProperty('delay', -1.5)
  })

  it('三个来源保留 UTF-16 字幕的原始字节', async () => {
    const raw = new Blob([new Uint8Array([0xFF, 0xFE, 0x2D, 0x4E, 0x87, 0x65])])
    mocks.cat.mockResolvedValue([{ id: 'cat', title: 'movie', raw, format: 'srt' }])
    mocks.thunder.mockResolvedValue([{ id: 'thunder', title: 'movie', raw, format: 'srt' }])
    mocks.movies.mockResolvedValue({
      data: { list: [{ sid: 'built-in', title: 'movie', type: 'srt', url: 'https://example.com/subtitle' }] },
    })
    mocks.get.mockImplementation(async () => new Response(raw))
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', 'movie')

    expect(subtitles.error.value).toBeUndefined()
    expect(subtitles.state.value).toHaveLength(3)
    for (const subtitle of subtitles.state.value) {
      expect(new Uint8Array(await subtitle.raw!.arrayBuffer())).toEqual(new Uint8Array(await raw.arrayBuffer()))
      expect(subtitle.raw!.type).toBe(raw.type)
    }
  })

  it('三个来源保留短字幕字节及字符集声明', async () => {
    const raw = new Blob([new Uint8Array([0xA4, 0xA4, 0xA4, 0xE5])], { type: 'text/plain; charset=big5' })
    mocks.cat.mockResolvedValue([{ id: 'cat', title: 'movie', raw, format: 'srt' }])
    mocks.thunder.mockResolvedValue([{ id: 'thunder', title: 'movie', raw, format: 'srt' }])
    mocks.movies.mockResolvedValue({
      data: { list: [{ sid: 'built-in', title: 'movie', type: 'srt', url: 'https://example.com/subtitle' }] },
    })
    mocks.get.mockImplementation(async () => new Response(raw))
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', 'movie')

    expect(subtitles.error.value).toBeUndefined()
    expect(subtitles.state.value).toHaveLength(3)
    for (const subtitle of subtitles.state.value) {
      expect(new Uint8Array(await subtitle.raw!.arrayBuffer())).toEqual(new Uint8Array(await raw.arrayBuffer()))
      expect(subtitle.raw!.type).toBe(raw.type)
    }
  })
})

describe('字幕查找与重试', () => {
  it('先展示已找到的字幕，其他来源继续查找', async () => {
    const cat = deferred<ReturnType<typeof subtitle>[]>()
    mocks.cat.mockReturnValue(cat.promise)
    mocks.thunder.mockResolvedValue([subtitle('thunder')])
    const subtitles = useDataSubtitles()

    const loading = subtitles.execute(0, 'pickcode', 'movie', 'movie')

    await vi.waitFor(() => expect(subtitles.state.value.map(item => item.id)).toEqual(['thunder']))
    expect(subtitles.isLoading.value).toBe(true)
    expect(subtitles.isReady.value).toBe(true)
    cat.resolve([subtitle('cat')])
    await loading
    expect(subtitles.state.value.map(item => item.id)).toEqual(['cat', 'thunder'])
    expect(subtitles.isLoading.value).toBe(false)
  })

  it('查找完成但没有结果时，不显示获取失败', async () => {
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', 'movie')

    expect(subtitles.state.value).toEqual([])
    expect(subtitles.failedSources.value).toEqual([])
    expect(subtitles.error.value).toBeUndefined()
    expect(subtitles.isReady.value).toBe(true)
    expect(subtitles.isLoading.value).toBe(false)
  })

  it('所有来源失败时保留可重试的失败状态', async () => {
    mocks.cat.mockRejectedValue(new Error('cat failed'))
    mocks.thunder.mockRejectedValue(new Error('thunder failed'))
    mocks.movies.mockRejectedValue(new Error('115 failed'))
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', 'movie')

    expect(subtitles.state.value).toEqual([])
    expect(subtitles.failedSources.value).toEqual(['Subtitle Cat', '迅雷', '115'])
    expect(subtitles.error.value).toBeInstanceOf(Error)
    expect(subtitles.isReady.value).toBe(true)
    expect(subtitles.isLoading.value).toBe(false)
  })

  it('部分来源失败时，保留可用字幕并说明失败来源', async () => {
    mocks.cat.mockRejectedValue(new Error('cat failed'))
    mocks.thunder.mockResolvedValue([subtitle('thunder')])
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', 'movie')

    expect(subtitles.state.value.map(item => item.id)).toEqual(['thunder'])
    expect(subtitles.failedSources.value).toEqual(['Subtitle Cat'])
    expect(subtitles.error.value).toBeUndefined()
  })

  it('115 的部分字幕文件下载失败时仍展示其余文件，并允许重试该来源', async () => {
    mocks.movies.mockResolvedValue({
      data: { list: [
        { sid: 'available', title: 'movie.srt', type: 'srt', url: 'https://example.com/available' },
        { sid: 'failed', title: 'movie.srt', type: 'srt', url: 'https://example.com/failed' },
      ] },
    })
    mocks.get.mockImplementation(async (url: string) => {
      if (url.endsWith('/failed'))
        throw new Error('download failed')
      return new Response('subtitle')
    })
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'pickcode', 'movie', '')

    expect(subtitles.state.value.map(item => item.id)).toEqual(['available'])
    expect(subtitles.failedSources.value).toEqual(['115'])
    expect(subtitles.error.value).toBeUndefined()

    const available = subtitles.state.value[0]
    mocks.get.mockImplementation(async () => new Response('subtitle'))
    await subtitles.retry()
    expect(subtitles.state.value.map(item => item.id)).toEqual(['available', 'failed'])
    expect(subtitles.state.value[0]).toBe(available)
    expect(subtitles.failedSources.value).toEqual([])
  })

  it('重试失败来源期间和重试成功后，都保留已找到的字幕', async () => {
    mocks.cat.mockRejectedValueOnce(new Error('cat failed'))
    mocks.thunder.mockResolvedValue([subtitle('thunder')])
    const subtitles = useDataSubtitles()
    await subtitles.execute(0, 'pickcode', 'movie', 'movie')
    const available = subtitles.state.value[0]
    const retry = deferred<ReturnType<typeof subtitle>[]>()
    mocks.cat.mockReturnValueOnce(retry.promise)

    const loading = subtitles.retry()
    expect(subtitles.state.value).toEqual([available])
    expect(subtitles.isReady.value).toBe(true)
    expect(subtitles.isLoading.value).toBe(true)
    retry.resolve([subtitle('cat')])
    await loading

    expect(subtitles.state.value.map(item => item.id)).toEqual(['cat', 'thunder'])
    expect(subtitles.state.value[1]).toBe(available)
    expect(subtitles.failedSources.value).toEqual([])
    expect(mocks.thunder).toHaveBeenCalledTimes(1)
    expect(mocks.movies).toHaveBeenCalledTimes(1)
  })

  it('同一视频再次查找失败时也不移除已经可用的字幕', async () => {
    mocks.thunder.mockResolvedValueOnce([subtitle('thunder')])
    const subtitles = useDataSubtitles()
    await subtitles.execute(0, 'pickcode', 'movie', '')
    const available = subtitles.state.value[0]
    mocks.thunder.mockRejectedValueOnce(new Error('thunder failed'))

    const loading = subtitles.execute(0, 'pickcode', 'movie', '')
    expect(subtitles.state.value[0]).toBe(available)
    await loading

    expect(subtitles.state.value[0]).toBe(available)
    expect(subtitles.failedSources.value).toEqual(['迅雷'])
    expect(subtitles.error.value).toBeUndefined()
  })

  it('换片后旧请求完成不能覆盖新视频的字幕和加载状态', async () => {
    const old = deferred<ReturnType<typeof subtitle>[]>()
    mocks.thunder.mockReturnValueOnce(old.promise)
    const subtitles = useDataSubtitles()
    const previous = subtitles.execute(0, 'previous', 'previous', '')
    await vi.waitFor(() => expect(mocks.thunder).toHaveBeenCalledTimes(1))
    mocks.thunder.mockResolvedValueOnce([subtitle('current')])
    await subtitles.execute(0, 'current', 'current', '')

    old.resolve([subtitle('previous')])
    await previous

    expect(subtitles.state.value.map(item => item.id)).toEqual(['current'])
    expect(subtitles.isReady.value).toBe(true)
    expect(subtitles.isLoading.value).toBe(false)
    expect(subtitles.failedSources.value).toEqual([])
  })

  it('清空后旧请求的成功或失败都不能恢复字幕或错误', async () => {
    const old = deferred<ReturnType<typeof subtitle>[]>()
    const failed = deferred<ReturnType<typeof subtitle>[]>()
    mocks.thunder.mockReturnValue(old.promise)
    mocks.cat.mockReturnValue(failed.promise)
    const subtitles = useDataSubtitles()
    const loading = subtitles.execute(0, 'previous', 'previous', 'previous')
    await vi.waitFor(() => expect(mocks.thunder).toHaveBeenCalledTimes(1))

    subtitles.clear()
    old.resolve([subtitle('previous')])
    failed.reject(new Error('old source failed'))
    await loading

    expect(subtitles.state.value).toEqual([])
    expect(subtitles.isLoading.value).toBe(false)
    expect(subtitles.isReady.value).toBe(false)
    expect(subtitles.failedSources.value).toEqual([])
    expect(subtitles.error.value).toBeUndefined()
    expect(mocks.movies).toHaveBeenCalledTimes(1)
  })
})

describe('主动在线搜索', () => {
  it('使用修剪后的关键词搜索在线来源，不改动自动查找结果', async () => {
    const automatic = useDataSubtitles()
    mocks.thunder.mockResolvedValue([subtitle('automatic')])
    await automatic.execute(0, 'video', 'filename')
    mocks.thunder.mockResolvedValue([subtitle('online')])
    const result = await searchOnlineSubtitles('  新片名  ', new AbortController().signal)
    expect(mocks.thunder.mock.lastCall?.[0]).toBe('新片名')
    expect(mocks.cat.mock.lastCall?.[0]).toBe('新片名')
    expect(result.subtitles.map(item => item.id)).toEqual(['online'])
    expect(result.failedSources).toEqual([])
    expect(automatic.state.value.map(item => item.id)).toEqual(['automatic'])
    expect(mocks.movies).toHaveBeenCalledTimes(1)
  })

  it('保留成功来源，并返回失败来源以便重试', async () => {
    mocks.cat.mockRejectedValue(new Error('offline'))
    mocks.thunder.mockResolvedValue([subtitle('available')])
    const result = await searchOnlineSubtitles('movie', new AbortController().signal)
    expect(result.subtitles.map(item => item.id)).toEqual(['available'])
    expect(result.failedSources).toEqual(['Subtitle Cat'])
  })

  it('空关键词与已取消的搜索不发送请求', async () => {
    expect(await searchOnlineSubtitles('   ', new AbortController().signal)).toEqual({ subtitles: [], failedSources: [] })
    const controller = new AbortController()
    controller.abort()
    await expect(searchOnlineSubtitles('movie', controller.signal)).rejects.toThrow()
    expect(mocks.cat).not.toHaveBeenCalled()
    expect(mocks.thunder).not.toHaveBeenCalled()
  })
})
