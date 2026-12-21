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
vi.mock('@/utils/cache', () => ({
  DATA_CACHE_NAMESPACES: { subtitle: 'subtitle' },
  SUBTITLE_CACHE_TTL_MS: 7 * 24 * 60 * 60 * 1000,
  dataCache: {
    get: (_ns: string, key: string) => {
      const match = /^subtitlecat:(.+):([^:]+)$/.exec(key)
      return match ? mocks.cache(match[1], match[2]) : mocks.cache(key)
    },
    set: (_ns: string, key: string, value: unknown) => {
      const match = /^subtitlecat:(.+):([^:]+)$/.exec(key)
      return match ? mocks.save(match[1], match[2], value) : mocks.save(key, value)
    },
  },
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

it.each([
  ['山海之间.mkv', '另一部电影.srt', '山海之间 简中.srt'],
  ['Dune.2021.1080p.BluRay.mkv', 'Dune.1984.1080p.BluRay.srt', 'dune 2021.srt'],
  ['Example.Show.S01E02.1080p.mkv', 'Example.Show.S01E03.1080p.srt', 'ＥＸＡＭＰＬＥ show.S01E02'],
  ['Film.Name.CD2.1080p.mkv', 'Film.Name.CD1.1080p.srt', 'film name CD2.srt'],
  ['film-site.com@EXAMPLE-126.mp4', 'film-site.com@EXAMPLE-125.srt', 'example126.srt'],
  ['Talk.To.Me.mkv', 'Talk.srt', 'Talk To Me.srt'],
  ['[example.org]Glass Harbor.mkv', '[example.org]304.srt', 'Glass Harbor.srt'],
  ['Example.Film.BluRay.mkv', 'Example Film WEBRip.srt', 'Example Film BluRay.srt'],
  ['Glass.Harbor.DTS-HD.MA5.1.x265.10Bit.mkv', 'Quiet.Road.DTS-HD.MA5.1.x265.10Bit.srt', 'Glass Harbor 简中.srt'],
  ['Glass.Harbor.2024.DDP5.1.mkv', 'Glass.Harbor.1999.DDP5.1.srt', '中文字幕.srt'],
  ['Glass.Harbor.S02E03.AAC2.0.mkv', 'Glass.Harbor.2x04.AAC2.0.srt', 'Glass Harbor 第2季.srt'],
  ['Glass.Harbor.S02E03.mkv', 'Glass.Harbor.第1季第3集.srt', 'Glass Harbor EP03.srt'],
  ['Glass.Harbor.Season 2.Episode 3.mkv', 'Glass.Harbor.S02E04.srt', 'Subtitles S02E01-05.srt'],
  ['Glass.Harbor.S02E03.mkv', 'Glass.Harbor.S04E03.srt', 'Subtitles S01-03.srt'],
  ['Glass.Harbor.2024.mkv', 'Glass.Harbor.1999.srt', 'Subtitles 1999-2024.srt'],
])('自动列表按视频标题排序：%s', async (video, other, match) => {
  mocks.thunder.mockResolvedValue([
    { ...subtitle('other'), title: other },
    { ...subtitle('match'), title: match },
  ])
  const subtitles = useDataSubtitles()
  const rows = await subtitles.execute(0, 'pickcode', video)
  expect(rows.map(item => item.id)).toEqual(['match', 'other'])
})

it('查询编号中的四位数字不触发年份冲突', async () => {
  mocks.thunder.mockResolvedValue([
    { ...subtitle('unknown'), title: 'Subtitles.srt' },
    { ...subtitle('related'), title: 'Glass Harbor SAMPLE-1919.srt' },
  ])
  const rows = await useDataSubtitles().execute(0, 'pickcode', 'Glass Harbor SAMPLE-1926.mkv', 'SAMPLE-1926')
  expect(rows.map(item => item.id)).toEqual(['related', 'unknown'])
})

it('完整查询词优先，同标题的不同字幕保留来源内顺序', async () => {
  mocks.thunder.mockResolvedValue([
    { ...subtitle('longer-number'), title: 'Example Film AB-1234.srt' },
    { ...subtitle('first'), title: 'AB-123 中文字幕.srt' },
    { ...subtitle('second'), title: 'AB-123 中文字幕.srt' },
  ])
  const subtitles = useDataSubtitles()
  const rows = await subtitles.execute(0, 'pickcode', 'Example Film AB-123.mkv', 'AB-123')
  expect(rows.map(item => item.id)).toEqual(['first', 'second', 'longer-number'])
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

describe('原始字幕下载地址元数据', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('115 自动匹配的内嵌与上传字幕保留升级前的原始 HTTP(S) 地址和查询参数，绝不暴露 blob:', async () => {
    vi.stubGlobal('location', new URL('http://localhost:5261'))
    const builtInOriginal = 'http://cdn.example.com:80/builtin.srt?token=abc&lang=zh'
    const uploadOriginal = 'https://cdn.example.com/upload.ass?sig=xyz%2B1'
    mocks.movies.mockResolvedValue({
      data: {
        list: [
          { sid: 'built-in', title: 'built-in.srt', type: 'srt', url: builtInOriginal },
          { file_id: 'upload', title: 'upload.ass', type: 'ass', url: uploadOriginal },
          { file_id: 'blob-sub', title: 'local.srt', type: 'srt', url: 'blob:http://localhost:5261/local-only' },
        ],
      },
    })
    mocks.get.mockImplementation(async () => {
      const response = new Response('subtitle')
      Object.defineProperty(response, 'url', { value: 'https://redirected.example.com/final.srt' })
      return response
    })
    const subtitles = useDataSubtitles()

    await subtitles.execute(0, 'sample-pickcode')

    expect(mocks.get).toHaveBeenCalledWith('https://cdn.example.com/builtin.srt?token=abc&lang=zh')
    const builtIn = subtitles.state.value.find(item => item.id === 'built-in')
    const upload = subtitles.state.value.find(item => item.id === 'upload')
    const blobSub = subtitles.state.value.find(item => item.id === 'blob-sub')
    expect(builtIn?.url).toBe('https://cdn.example.com/builtin.srt?token=abc&lang=zh')
    expect(builtIn?.downloadUrl).toBe(builtInOriginal)
    expect(upload?.downloadUrl).toBe(uploadOriginal)
    expect(blobSub?.url).toBe('blob:http://localhost:5261/local-only')
    expect(blobSub?.downloadUrl).toBeUndefined()
  })

  it('保留在线搜索和缓存中的下载地址，旧缓存缺少地址时仍可用', async () => {
    const catUrl = 'https://www.subtitlecat.com/subs/fresh-zh.srt?dl=1'
    const thunderUrl = 'https://thunder.example.com/track.srt?auth=99'
    mocks.cat.mockResolvedValueOnce([{ ...subtitle('cat-fresh'), targetLanguage: 'zh-CN', downloadUrl: catUrl }])
    mocks.thunder.mockResolvedValueOnce([
      { ...subtitle('thunder-ok'), downloadUrl: thunderUrl },
      { ...subtitle('thunder-blob'), downloadUrl: 'blob:https://example.com/ignored' },
    ])

    const fresh = await searchOnlineSubtitles('movie', new AbortController().signal)

    expect(fresh.subtitles.find(item => item.id === 'cat-fresh')?.downloadUrl).toBe(catUrl)
    expect(fresh.subtitles.find(item => item.id === 'thunder-ok')?.downloadUrl).toBe(thunderUrl)
    expect(fresh.subtitles.find(item => item.id === 'thunder-blob')?.downloadUrl).toBeUndefined()
    expect(mocks.save).toHaveBeenCalledWith('movie', 'zh-CN', [expect.objectContaining({ id: 'cat-fresh', downloadUrl: catUrl })])

    mocks.cat.mockClear()
    mocks.cache.mockResolvedValueOnce([
      { ...subtitle('cat-cached-new'), targetLanguage: 'zh-CN', downloadUrl: 'https://www.subtitlecat.com/subs/cached.srt?v=2' },
      { ...subtitle('cat-cached-legacy'), targetLanguage: 'zh-CN' },
    ])
    mocks.thunder.mockResolvedValueOnce([])

    const cached = await searchOnlineSubtitles('movie', new AbortController().signal)

    expect(mocks.cat).not.toHaveBeenCalled()
    expect(cached.subtitles.find(item => item.id === 'cat-cached-new')?.downloadUrl).toBe('https://www.subtitlecat.com/subs/cached.srt?v=2')
    const legacy = cached.subtitles.find(item => item.id === 'cat-cached-legacy')
    expect(legacy).toBeDefined()
    expect(legacy?.downloadUrl).toBeUndefined()
  })
})
