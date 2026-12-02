import { beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { invalidateVideoSources, useDataVideoSources } from '../useVideoSource'
import { clearVideoSourceRequests } from '../videoSourceRequests'

const api = vi.hoisted(() => ({ getFileDownloadUrl: vi.fn(), getM3u8: vi.fn(), cookie: vi.fn() }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: api } }))
vi.mock('@/pages/video', () => ({ setVideoCookie: api.cookie }))

beforeEach(() => {
  clearVideoSourceRequests()
  vi.resetAllMocks()
  api.getFileDownloadUrl.mockResolvedValue({ url: {
    url: 'https://example.com/movie.mp4',
    auth_cookie: { name: 'auth', value: 'test', expire: '1234567890' },
  } })
  api.getM3u8.mockResolvedValue([{ quality: 1080, url: 'https://example.com/movie.m3u8' }])
  api.cookie.mockResolvedValue('success')
})

it('原画 Cookie 失败时保留 HLS', async () => {
  api.cookie.mockRejectedValue(new Error('Cookie 设置失败'))
  const sources = useDataVideoSources()
  await sources.fetch('A')
  expect(sources.list.value).toMatchObject([{ type: 'hls', quality: 1080 }])
  expect(sources.error.value).toBeUndefined()
})

it('正常原画与 HLS 都可选，重新加载不重复添加源', async () => {
  const sources = useDataVideoSources()
  await sources.fetch('A')
  await sources.fetch('A')
  expect(sources.list.value.map(source => source.type)).toEqual(['auto', 'hls'])
})

it('两路失败后没有可用源，再次获取成功后提供原画和 HLS', async () => {
  api.cookie.mockRejectedValueOnce(new Error('Cookie 设置失败'))
  api.getM3u8.mockRejectedValueOnce(new Error('HLS 失败'))
  const sources = useDataVideoSources()
  const pending = sources.fetch('A')
  expect(sources.error.value).toBeUndefined()
  await pending
  expect(sources.list.value).toEqual([])
  expect(sources.error.value?.message).toContain('未能获取可用的视频地址')
  invalidateVideoSources('A')
  await sources.fetch('A')
  expect(sources.list.value.map(source => source.type)).toEqual(['auto', 'hls'])
  expect(sources.error.value).toBeUndefined()
})

it('退出时取消仍在等待的 Cookie 桥，迟到结果不再发布', async () => {
  let finish!: () => void
  api.cookie.mockImplementationOnce(() => new Promise<void>(resolve => finish = resolve))
  const scope = effectScope()
  const sources = scope.run(useDataVideoSources)!
  const pending = sources.fetch('A')
  await vi.waitFor(() => expect(finish).toBeDefined())
  const signal = api.cookie.mock.calls[0][1] as AbortSignal
  scope.stop()
  expect(signal.aborted).toBe(true)
  finish()
  await pending
  expect(sources.list.value).toEqual([])
})
