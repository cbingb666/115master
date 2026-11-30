import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const api = vi.hoisted(() => ({
  download: vi.fn(),
  hls: vi.fn(),
  cookie: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: api.download, getM3u8: api.hls } },
}))

// 浏览器/油猴跨域 cookie 桥是本测试的外部边界。
vi.mock('../../index', () => ({ setVideoCookie: api.cookie }))

const { loadVideoSources, useDataVideoSources } = await import('../useVideoSource')

const scopes: ReturnType<typeof effectScope>[] = []

function setup() {
  const scope = effectScope()
  scopes.push(scope)
  return { scope, sources: scope.run(useDataVideoSources)! }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

beforeEach(() => vi.resetAllMocks())
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

it('连续切集后只向播放器提供最后一集的原画与转码源', async () => {
  const download = deferred<{ url: { url: string } }>()
  const hls = deferred<{ quality: number, url: string }[]>()
  api.download.mockReturnValueOnce(download.promise)
    .mockResolvedValueOnce({ url: { url: 'https://video.example/B.mp4' } })
  api.hls.mockReturnValueOnce(hls.promise)
    .mockResolvedValueOnce([{ quality: 1080, url: 'https://video.example/B.m3u8' }])
  const { sources } = setup()

  const previous = sources.fetch('A')
  sources.clear()
  await sources.fetch('B')
  download.resolve({ url: { url: 'https://video.example/A.mp4' } })
  hls.resolve([{ quality: 720, url: 'https://video.example/A.m3u8' }])
  await previous

  expect(sources.list.value.map(source => source.url)).toEqual([
    'https://video.example/B.mp4',
    'https://video.example/B.m3u8',
  ])
})

it.each([
  { cleanup: 'clear', settle: 'resolve' },
  { cleanup: 'clear', settle: 'reject' },
  { cleanup: 'dispose', settle: 'resolve' },
  { cleanup: 'dispose', settle: 'reject' },
] as const)('认证等待期间 $cleanup 后，不再发布旧源：$settle', async ({ cleanup, settle }) => {
  const cookie = deferred<void>()
  api.cookie.mockReturnValueOnce(cookie.promise)
  api.download.mockResolvedValueOnce({ url: { url: 'https://video.example/A.mp4', auth_cookie: { name: 'auth', value: 'test', expire: 1 } } })
    .mockResolvedValueOnce({ url: { url: 'https://video.example/B.mp4' } })
  api.hls.mockResolvedValueOnce([{ quality: 720, url: 'https://video.example/A.m3u8' }])
    .mockResolvedValueOnce([{ quality: 1080, url: 'https://video.example/B.m3u8' }])
  const { sources, scope } = setup()
  const previous = sources.fetch('A')
  await vi.waitFor(() => expect(api.cookie).toHaveBeenCalledOnce())

  if (cleanup === 'clear') {
    sources.clear()
    await sources.fetch('B')
  }
  else {
    scope.stop()
  }
  if (settle === 'resolve')
    cookie.resolve()
  else
    cookie.reject(new Error('旧认证失败'))

  await expect(previous).resolves.toBeUndefined()
  expect(sources.list.value.map(source => source.url)).toEqual(cleanup === 'clear'
    ? ['https://video.example/B.mp4', 'https://video.example/B.m3u8']
    : [])
})

it('旧视频的下载和转码请求失败不会污染当前视频的源', async () => {
  const download = deferred<never>()
  const hls = deferred<never>()
  api.download.mockReturnValueOnce(download.promise)
    .mockResolvedValueOnce({ url: { url: 'https://video.example/B.mp4' } })
  api.hls.mockReturnValueOnce(hls.promise).mockResolvedValueOnce([])
  const { sources } = setup()
  const previous = sources.fetch('A')
  sources.clear()
  await sources.fetch('B')
  download.reject(new Error('旧下载失败'))
  hls.reject(new Error('旧转码失败'))
  await previous

  expect(sources.list.value.map(source => source.url)).toEqual(['https://video.example/B.mp4'])
})

it.each(['download', 'hls'] as const)('当前视频的 $0 请求失败时，仍保留另一种可用源', async (failed) => {
  api.download.mockResolvedValue({ url: { url: 'https://video.example/A.mp4' } })
  api.hls.mockResolvedValue([{ quality: 1080, url: 'https://video.example/A.m3u8' }])
  api[failed].mockRejectedValue(new Error('当前源不可用'))
  const { sources } = setup()
  await sources.fetch('A')

  expect(sources.list.value.map(source => source.url)).toEqual([
    failed === 'download' ? 'https://video.example/A.m3u8' : 'https://video.example/A.mp4',
  ])
})

it('播放器发布快览的完整片源，无需重新取原画或转码地址', async () => {
  api.download.mockResolvedValue({ url: { url: 'https://video.example/movie.mp4' } })
  api.hls.mockResolvedValue([
    { name: '1080P', quality: 1080, url: 'https://video.example/hd.m3u8' },
    { name: '360P', quality: 360, url: 'https://video.example/preview.m3u8' },
  ])
  const { sources } = setup()
  const catalog = await loadVideoSources('A', new AbortController().signal)
  sources.useCatalog(catalog.list)

  expect(api.download).toHaveBeenCalledOnce()
  expect(api.hls).toHaveBeenCalledOnce()
  expect(sources.list.value.map(source => source.quality)).toEqual([99999, 1080, 360])
})
