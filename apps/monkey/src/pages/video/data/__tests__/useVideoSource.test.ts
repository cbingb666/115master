import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

const api = vi.hoisted(() => ({
  download: vi.fn(),
  webDownload: vi.fn(),
  hls: vi.fn(),
  cookie: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: api.download, webApiFilesDownload: api.webDownload, getM3u8: api.hls } },
}))

// 浏览器/油猴跨域 cookie 桥是本测试的外部边界。
vi.mock('../../index', () => ({ setVideoCookie: api.cookie }))

const { loadVideoSources, useDataVideoSources } = await import('../useVideoSource')
const { clearVideoSourceRequests, hlsSourceRequests, originalSourceRequests } = await import('../videoSourceRequests')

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

beforeEach(() => {
  clearVideoSourceRequests()
  vi.resetAllMocks()
  api.webDownload.mockRejectedValue(new Error('没有可用的备用地址'))
})
afterEach(() => {
  scopes.splice(0).forEach(scope => scope.stop())
  vi.useRealTimers()
})

it('连续切集后只向播放器提供最后一集的原画与转码源', async () => {
  const download = deferred<{ url: { url: string } }>()
  const hls = deferred<{ quality: number, url: string }[]>()
  api.download.mockReturnValueOnce(download.promise)
    .mockResolvedValueOnce({ url: { url: 'https://video.example/B.mp4' } })
  api.hls.mockReturnValueOnce(hls.promise)
    .mockResolvedValueOnce([{ quality: 1080, url: 'https://video.example/B.m3u8' }])
  const { sources } = setup()

  const previous = sources.fetch('A')
  await Promise.resolve()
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
  await Promise.resolve()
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

it.each(['无地址', '请求失败'])('转码%s而回退原画时，完成准备后再发布片源', async (result) => {
  api.download.mockResolvedValue({ url: { url: 'https://video.example/movie.mp4' } })
  if (result === '无地址')
    api.hls.mockResolvedValue([])
  else
    api.hls.mockRejectedValue(new Error('转码暂不可用'))
  const { sources } = setup()
  const order: string[] = []

  await sources.fetch('A', 1080, () => {
    order.push('发布原画')
  }, async () => {
    await Promise.resolve()
    order.push('准备原画')
  })

  expect(sources.initialList.value[0]?.url).toBe('https://video.example/movie.mp4')
  expect(order).toEqual(['准备原画', '发布原画'])
})

it('播放器发布快览的完整片源，无需重新取原画或转码地址', async () => {
  api.download.mockResolvedValue({ url: { url: 'https://video.example/movie.mp4' } })
  api.hls.mockResolvedValue([
    { name: '1080P', quality: 1080, url: 'https://video.example/hd.m3u8' },
    { name: '360P', quality: 360, url: 'https://video.example/preview.m3u8' },
  ])
  const { sources } = setup()
  const catalog = await loadVideoSources('A', new AbortController().signal, 'preview')
  sources.useCatalog(catalog.list)

  expect(api.download).toHaveBeenCalledOnce()
  expect(api.hls).toHaveBeenCalledOnce()
  expect(sources.list.value.map(source => source.quality)).toEqual([99999, 1080, 360])
})

it('上一张卡片用过预取配额后，当前卡片快览仍获取原画和转码源', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  api.download.mockResolvedValueOnce({ url: { url: 'https://video.example/previous.mp4' } })
    .mockResolvedValueOnce({ url: { url: 'https://video.example/current.mp4' } })
  api.hls.mockResolvedValue([{ quality: 1080, url: 'https://video.example/current.m3u8' }])

  await originalSourceRequests.get('previous-card', 'prefetch')
  await expect(hlsSourceRequests.get('current-card', 'prefetch')).resolves.toBeUndefined()
  const catalog = await loadVideoSources('current-card', new AbortController().signal, 'preview')

  expect(catalog.list.map(source => source.url)).toEqual([
    'https://video.example/current.mp4',
    'https://video.example/current.m3u8',
  ])
})

it('卡片快览在 Pro 原画失败后仍获取转码源', async () => {
  api.download.mockRejectedValue(new Error('Pro 原画暂不可用'))
  api.hls.mockResolvedValue([{ quality: 360, url: 'https://video.example/current.m3u8' }])

  const catalog = await loadVideoSources('current-card', new AbortController().signal, 'preview')

  expect(catalog.list.map(source => source.url)).toEqual(['https://video.example/current.m3u8'])
  expect(api.webDownload).not.toHaveBeenCalled()
})

it.each(['original', 'hls'] as const)('首选 $0 可用时立即发布，后备就绪后保留首选引用', async (preferred) => {
  const download = deferred<{ url: { url: string } }>()
  const hls = deferred<{ quality: number, url: string }[]>()
  const originalItem = { url: { url: 'https://video.example/movie.mp4' } }
  const hlsItems = [{ quality: 1080, url: 'https://video.example/movie.m3u8' }]
  api.download.mockReturnValue(download.promise)
  api.hls.mockReturnValue(hls.promise)
  const { sources } = setup()
  const ready = vi.fn()
  const pending = sources.fetch('A', preferred === 'hls' ? 1080 : 0, ready)

  if (preferred === 'original')
    download.resolve(originalItem)
  else
    hls.resolve(hlsItems)
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce())
  const initial = sources.initialList.value
  const fallback = sources.fallbackSources.value
  expect(initial[0]?.url).toBe(preferred === 'original' ? originalItem.url.url : hlsItems[0]?.url)
  expect(fallback).toBeDefined()

  download.resolve(originalItem)
  hls.resolve(hlsItems)
  await pending
  expect(sources.initialList.value).toBe(initial)
  expect(sources.list.value.map(source => source.quality)).toEqual([99999, 1080])
  await expect(fallback).resolves.toHaveLength(1)
})

it('保留未知转码画质的原始名称', async () => {
  api.download.mockRejectedValue(new Error('原画暂不可用'))
  api.hls.mockResolvedValue([{ name: 'Demo', quality: 0, url: 'https://video.example/demo.m3u8' }])
  const catalog = await loadVideoSources('demo', new AbortController().signal, 'preview')
  expect(catalog.list).toMatchObject([{ name: 'Demo', displayQuality: 'Demo', quality: 0 }])
})

it('快览也校验原画文件号，不把错误片源带入播放器', async () => {
  api.download.mockResolvedValueOnce({ file_id: '102', url: { url: 'https://video.example/other.mp4', auth_cookie: { expire: '9999999999' } } })
  api.hls.mockResolvedValue([])
  const catalog = await loadVideoSources('A', new AbortController().signal, 'preview', '101')
  expect(catalog.list).toEqual([])
  expect(api.cookie).not.toHaveBeenCalled()
})

it('原画身份与已确认的文件不符时，拒绝旧地址及其认证信息', async () => {
  api.download.mockResolvedValueOnce({ file_id: '102', url: { url: 'https://video.example/other.mp4', auth_cookie: { expire: '9999999999' } } })
    .mockResolvedValueOnce({ file_id: '101', url: { url: 'https://video.example/current.mp4' } })
  api.hls.mockResolvedValue([])
  const { sources } = setup()
  await sources.fetch('A', 0, undefined, undefined, '101')
  expect(sources.initialList.value).toEqual([])
  expect(api.cookie).not.toHaveBeenCalled()
  await sources.fetch('A', 0, undefined, undefined, '101')
  expect(sources.initialList.value).toMatchObject([{ url: 'https://video.example/current.mp4' }])
})

it('首选原画悬挂时启用就绪的转码源，迟到原画不会抢回播放', async () => {
  vi.useFakeTimers()
  const download = deferred<{ url: { url: string } }>()
  api.download.mockReturnValue(download.promise)
  api.hls.mockResolvedValue([{ quality: 720, url: 'https://video.example/A.m3u8' }])
  const sources = useDataVideoSources(() => true)
  const ready = vi.fn()
  const pending = sources.fetch('A', 0, ready)
  await vi.advanceTimersByTimeAsync(14999)
  expect(ready).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(sources.initialList.value).toMatchObject([{ type: 'hls' }])
  download.resolve({ url: { url: 'https://video.example/A.mp4' } })
  await pending
  expect(ready).toHaveBeenCalledOnce()
  expect(sources.initialList.value).toMatchObject([{ type: 'hls' }])
})

it('等待地址时关闭检测不再超时，重新开启后两路悬挂可以重试', async () => {
  vi.useFakeTimers()
  const enabled = ref(true)
  api.download.mockReturnValue(deferred().promise)
  api.hls.mockReturnValue(deferred().promise)
  const sources = useDataVideoSources(() => enabled.value)
  const pending = sources.fetch('A')
  await vi.advanceTimersByTimeAsync(14000)
  enabled.value = false
  await vi.advanceTimersByTimeAsync(30000)
  expect(sources.error.value).toBeUndefined()
  enabled.value = true
  await vi.advanceTimersByTimeAsync(15000)
  expect(sources.error.value?.message).toContain('超时')
  await pending
})
