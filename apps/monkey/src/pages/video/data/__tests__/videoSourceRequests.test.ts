// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({
  getFileDownloadUrl: vi.fn(),
  getM3u8: vi.fn(),
  webApiFilesDownload: vi.fn(),
  onError: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: api }, handleDrive115Error: api.onError }))

const original = { url: { url: 'https://example.test/video.mp4' } }
const hls = [{ name: '1080P', quality: 1080, url: 'https://example.test/video.m3u8' }]

let requests: typeof import('../videoSourceRequests')
let core: typeof import('@115master/drive115').Core

beforeEach(async () => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.useFakeTimers()
  localStorage.clear()
  requests = await import('../videoSourceRequests')
  core = (await import('@115master/drive115')).Core
})

afterEach(() => {
  requests.clearVideoSourceRequests()
  vi.useRealTimers()
})

it('封面、悬停预取和播放页共享一次 HLS 请求，封面退出不会取消播放页', async () => {
  let respond!: (value: typeof hls) => void
  api.getM3u8.mockReturnValue(new Promise(resolve => respond = resolve))
  const cover = new AbortController()
  const fromCover = requests.hlsSourceRequests.get('A', 'preview', cover.signal)
  const fromHover = requests.hlsSourceRequests.get('A', 'prefetch')
  const fromPlayback = requests.hlsSourceRequests.get('A', 'playback')
  const coverCancelled = expect(fromCover).rejects.toHaveProperty('name', 'AbortError')
  cover.abort()
  respond(hls)
  await coverCancelled

  await expect(fromHover).resolves.toEqual(hls)
  await expect(fromPlayback).resolves.toEqual(hls)
  await expect(requests.hlsSourceRequests.get('A', 'playback')).resolves.toEqual(hls)
  expect(api.getM3u8).toHaveBeenCalledOnce()
})

it('两种片源共享后台预算，单次只发送一个请求，点开可继续使用原画结果', async () => {
  api.getFileDownloadUrl.mockResolvedValue(original)
  api.getM3u8.mockResolvedValue(hls)
  const first = requests.originalSourceRequests.get('A', 'prefetch')
  await expect(requests.hlsSourceRequests.get('B', 'prefetch')).resolves.toBeUndefined()
  await first
  requests.originalSourceRequests.prepareOpen('A')
  await expect(requests.originalSourceRequests.takeOpen('A')).resolves.toEqual(original)
  expect(api.getFileDownloadUrl).toHaveBeenCalledExactlyOnceWith('A', expect.any(AbortSignal), {
    allowFallback: false,
    silentGlobalError: true,
  })
  expect(api.getM3u8).not.toHaveBeenCalled()
  expect(api.webApiFilesDownload).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5_000)
  await expect(requests.hlsSourceRequests.get('B', 'prefetch')).resolves.toEqual(hls)
})

it('原画 Pro 预取在途被点开接手，普通失败后仅请求一次备用地址', async () => {
  let fail!: (error: Error) => void
  api.getFileDownloadUrl.mockReturnValue(new Promise((_, reject) => fail = reject))
  api.webApiFilesDownload.mockResolvedValue(original)
  const prefetch = requests.originalSourceRequests.get('A', 'prefetch')
  await Promise.resolve()
  requests.originalSourceRequests.prepareOpen('A')
  fail(new Error('Pro 暂不可用'))

  await expect(prefetch).resolves.toEqual(original)
  await expect(requests.originalSourceRequests.takeOpen('A')).resolves.toEqual(original)
  expect(api.getFileDownloadUrl).toHaveBeenCalledOnce()
  expect(api.webApiFilesDownload).toHaveBeenCalledOnce()
})

it('限流后按 Retry-After 停止新增片源请求，前台不绕过冷却', async () => {
  const rateError = new core.Drive115Error('请求过于频繁', core.Drive115ErrorCode.RateLimited, {
    retryAfterMs: 90_000,
    statusCode: 429,
  })
  api.getM3u8.mockResolvedValue(hls)
  api.getFileDownloadUrl.mockRejectedValueOnce(rateError)
  await expect(requests.hlsSourceRequests.get('cached', 'preview')).resolves.toEqual(hls)
  await expect(requests.originalSourceRequests.get('A', 'playback')).rejects.toBe(rateError)
  expect(api.webApiFilesDownload).not.toHaveBeenCalled()
  await expect(requests.hlsSourceRequests.get('cached', 'playback')).resolves.toEqual(hls)
  await vi.advanceTimersByTimeAsync(89_999)
  await expect(requests.hlsSourceRequests.get('B', 'playback')).rejects.toMatchObject({ retryAfterMs: 1 })
  expect(api.getM3u8).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  await expect(requests.hlsSourceRequests.get('B', 'prefetch')).resolves.toEqual(hls)
  expect(api.getM3u8).toHaveBeenCalledTimes(2)
})

it('后台遇到验证码时保持静默并暂停后续后台取源', async () => {
  const captcha = new core.Drive115Error('需要验证', core.Drive115ErrorCode.CaptchaRequired)
  api.getFileDownloadUrl.mockRejectedValue(captcha)
  await expect(requests.originalSourceRequests.get('A', 'prefetch')).rejects.toBe(captcha)
  await expect(requests.hlsSourceRequests.get('B', 'preview')).rejects.toBe(captcha)
  expect(api.getM3u8).not.toHaveBeenCalled()
  expect(api.onError).not.toHaveBeenCalled()
  await expect(requests.originalSourceRequests.get('A', 'playback')).rejects.toBe(captcha)
  expect(api.onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: 'verify' }))
})
