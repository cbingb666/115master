import { beforeEach, describe, expect, it, vi } from 'vitest'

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

const { useDataSubtitles } = await import('../useSubtitlesData')

beforeEach(() => {
  vi.resetAllMocks()
  mocks.movies.mockResolvedValue({ data: { list: [] } })
  mocks.cat.mockResolvedValue([])
  mocks.thunder.mockResolvedValue([])
  mocks.get.mockImplementation(async () => new Response('subtitle'))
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

  it('将三个来源的 UTF-16 字幕转换为 UTF-8', async () => {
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
    expect(await Promise.all(subtitles.state.value.map(item => item.raw?.text())))
      .toEqual(['中文', '中文', '中文'])
  })

  it('使用三个来源返回的字符集声明解码短字幕', async () => {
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
    expect(await Promise.all(subtitles.state.value.map(item => item.raw?.text())))
      .toEqual(['中文', '中文', '中文'])
  })
})
