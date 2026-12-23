import { Core } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearVideoSourceRequests, originalSourceRequests } from '@/pages/video/data/videoSourceRequests'
import { calculateDriveOshash } from '../oshash'

const boundary = vi.hoisted(() => ({
  info: { scriptHandler: 'Tampermonkey' },
  resolve: vi.fn(),
  resolveWeb: vi.fn(),
  handleError: vi.fn(),
  get: vi.fn(),
  getGM: vi.fn(),
  authorize: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: boundary.resolve, webApiFilesDownload: boundary.resolveWeb } },
  handleDrive115Error: boundary.handleError,
}))
vi.mock('@/pages/video', () => ({ setVideoCookie: boundary.authorize }))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: boundary.getGM } }))
vi.mock('vite-plugin-monkey/dist/client', () => ({ GM_info: boundary.info }))

const chunkSize = 64 * 1024
const size = 5 * 1024 ** 3 + 7
const tailOffset = size - chunkSize
const item = { pickCode: 'sample-video', size }
const downloadUrl = 'https://download.example/video.mp4'
const videoCdnUrl = 'https://video.115cdn.net/example.mp4'
const authCookie = { name: 'video-auth', value: 'synthetic-value', expire: '2000000000' }

function partialResponse(offset: number, value: number) {
  const bytes = new Uint8Array(chunkSize)
  bytes[0] = value
  return new Response(bytes, {
    status: 206,
    headers: { 'Content-Range': `bytes ${offset}-${offset + chunkSize - 1}/${size}` },
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  boundary.info.scriptHandler = 'Tampermonkey'
  vi.stubGlobal('fetch', boundary.get)
  vi.stubGlobal('location', new URL('https://115.com/'))
  boundary.resolve.mockResolvedValue({ file_size: String(size), url: { url: downloadUrl } })
  boundary.get.mockResolvedValueOnce(partialResponse(0, 1)).mockResolvedValueOnce(partialResponse(tailOffset, 2))
})

afterEach(() => {
  clearVideoSourceRequests()
  vi.unstubAllGlobals()
})

it('复用播放页已经获取的原画地址', async () => {
  await originalSourceRequests.get(item.pickCode, 'playback')
  boundary.resolve.mockRejectedValue(new Error('Pro 暂不可用'))

  await expect(calculateDriveOshash(item, new AbortController().signal)).resolves.toBe('000000014000000a')

  expect(boundary.resolve).toHaveBeenCalledOnce()
  expect(boundary.resolveWeb).not.toHaveBeenCalled()
})

it('与播放页共用进行中的原画请求', async () => {
  let resolve!: (value: { url: { url: string } }) => void
  boundary.resolve.mockReturnValueOnce(new Promise(resolveDownload => resolve = resolveDownload))
    .mockRejectedValue(new Error('Pro 暂不可用'))
  const playback = originalSourceRequests.get(item.pickCode, 'playback')
  await Promise.resolve()
  const hash = calculateDriveOshash(item, new AbortController().signal)
  resolve({ url: { url: downloadUrl } })

  await expect(hash).resolves.toBe('000000014000000a')
  await playback
  expect(boundary.resolve).toHaveBeenCalledOnce()
})

it('解析一次下载地址，只请求文件首尾两个有界分片', async () => {
  const signal = new AbortController().signal

  await expect(calculateDriveOshash(item, signal)).resolves.toBe('000000014000000a')

  expect(boundary.resolve).toHaveBeenCalledOnce()
  expect(boundary.get).toHaveBeenCalledTimes(2)
  for (const [index, offset] of [0, tailOffset].entries()) {
    expect(boundary.get).toHaveBeenNthCalledWith(index + 1, downloadUrl, {
      signal,
      headers: { Range: `bytes=${offset}-${offset + chunkSize - 1}` },
      credentials: 'same-origin',
    })
  }
  expect(boundary.authorize).not.toHaveBeenCalled()
  expect(boundary.getGM).not.toHaveBeenCalled()
})

it('先为 HTTPS 视频 CDN 安装下载授权，再携带凭据读取分片', async () => {
  const signal = new AbortController().signal
  boundary.resolve.mockResolvedValue({ url: { url: videoCdnUrl, auth_cookie: authCookie } })

  await expect(calculateDriveOshash(item, signal)).resolves.toBe('000000014000000a')

  expect(boundary.authorize).toHaveBeenCalledExactlyOnceWith({
    name: authCookie.name,
    value: authCookie.value,
    expirationDate: 2000000000,
  }, signal)
  expect(boundary.authorize).toHaveBeenCalledBefore(boundary.get)
  expect(boundary.get).toHaveBeenNthCalledWith(1, videoCdnUrl, expect.objectContaining({
    credentials: 'include',
    headers: { Range: `bytes=0-${chunkSize - 1}` },
  }))
})

it.each([
  [videoCdnUrl, authCookie, 'omit', 'video-auth=synthetic-value'],
  ['https://115cdn.net/example.mp4', undefined, 'include', undefined],
] as const)('脚本猫直接读取 %s 的首尾分片并使用当前播放授权', async (url, authorization, credentials, cookie) => {
  const signal = new AbortController().signal
  boundary.info.scriptHandler = 'ScriptCat'
  boundary.resolve.mockResolvedValue({ url: { url, auth_cookie: authorization } })
  boundary.get.mockReset().mockRejectedValue(new TypeError('Failed to fetch'))
  boundary.getGM.mockImplementation(async (_, options) => {
    if (options.credentials !== credentials || options.cookie !== cookie)
      return new Response(null, { status: 403 })
    return options.headers.Range.startsWith('bytes=0-') ? partialResponse(0, 1) : partialResponse(tailOffset, 2)
  })

  await expect(calculateDriveOshash(item, signal)).resolves.toBe('000000014000000a')

  if (authorization) {
    expect(boundary.authorize).toHaveBeenCalledExactlyOnceWith({
      name: authorization.name,
      value: authorization.value,
      expirationDate: 2000000000,
    }, signal)
    expect(boundary.authorize).toHaveBeenCalledBefore(boundary.getGM)
  }
  else {
    expect(boundary.authorize).not.toHaveBeenCalled()
  }
  expect(boundary.get).not.toHaveBeenCalled()
  expect(boundary.getGM).toHaveBeenCalledTimes(2)
  for (const [index, offset] of [0, tailOffset].entries()) {
    expect(boundary.getGM).toHaveBeenNthCalledWith(index + 1, url, {
      signal,
      headers: { Range: `bytes=${offset}-${offset + chunkSize - 1}` },
      credentials,
      cookie,
      redirect: 'error',
      responseType: 'arraybuffer',
      maxResponseBytes: chunkSize,
    })
  }
})

it('脚本猫的原画授权校验失败时停止读取分片', async () => {
  const error = new Error('原画授权失败')
  boundary.info.scriptHandler = 'ScriptCat'
  boundary.resolve.mockResolvedValue({ url: { url: videoCdnUrl, auth_cookie: authCookie } })
  boundary.authorize.mockRejectedValue(error)

  await expect(calculateDriveOshash(item, new AbortController().signal)).rejects.toBe(error)
  expect(boundary.get).not.toHaveBeenCalled()
  expect(boundary.getGM).not.toHaveBeenCalled()
})

it.each([
  [downloadUrl, 'same-origin'],
  [videoCdnUrl, 'include'],
] as const)('跨域请求 %s 遇到网络错误后用用户脚本读取首尾分片', async (url, credentials) => {
  const signal = new AbortController().signal
  boundary.resolve.mockResolvedValue({ url: { url, auth_cookie: authCookie } })
  boundary.get.mockReset().mockRejectedValue(new TypeError('Failed to fetch'))
  boundary.getGM.mockResolvedValueOnce(partialResponse(0, 1)).mockResolvedValueOnce(partialResponse(tailOffset, 2))

  await expect(calculateDriveOshash(item, signal)).resolves.toBe('000000014000000a')

  expect(boundary.get).toHaveBeenCalledOnce()
  expect(boundary.getGM).toHaveBeenCalledTimes(2)
  for (const [index, offset] of [0, tailOffset].entries()) {
    expect(boundary.getGM).toHaveBeenNthCalledWith(index + 1, url, {
      signal,
      headers: { Range: `bytes=${offset}-${offset + chunkSize - 1}` },
      credentials,
      redirect: 'follow',
      responseType: 'arraybuffer',
      maxResponseBytes: chunkSize,
    })
  }
})

it.each(['https://115.com/example.mp4', videoCdnUrl, 'blob:https://115.com/example-video'])(
  '保持 %s 的原生网络错误',
  async (url) => {
    const error = new TypeError('Failed to fetch')
    boundary.info.scriptHandler = 'ScriptCat'
    vi.stubGlobal('location', new URL(new URL(url).origin))
    boundary.resolve.mockResolvedValue({ url: { url } })
    boundary.get.mockReset().mockRejectedValue(error)

    await expect(calculateDriveOshash(item, new AbortController().signal)).rejects.toBe(error)
    expect(boundary.getGM).not.toHaveBeenCalled()
  },
)

it('原生请求取消时停止读取，即使请求以网络错误结束', async () => {
  const controller = new AbortController()
  const reason = new DOMException('取消读取', 'AbortError')
  boundary.get.mockReset().mockImplementationOnce(async () => {
    controller.abort(reason)
    throw new TypeError('Failed to fetch')
  })

  await expect(calculateDriveOshash(item, controller.signal)).rejects.toBe(reason)
  expect(boundary.getGM).not.toHaveBeenCalled()
})

it('用户脚本请求的 206 响应也必须提供准确的范围', async () => {
  boundary.get.mockReset().mockRejectedValue(new TypeError('Failed to fetch'))
  boundary.getGM.mockResolvedValue(new Response(new Uint8Array(chunkSize), {
    status: 206,
    headers: { 'Content-Length': String(chunkSize) },
  }))

  await expect(calculateDriveOshash(item, new AbortController().signal)).rejects.toThrow('OSHASH 文件分片响应无效（HTTP 206）')
  expect(boundary.getGM).toHaveBeenCalledOnce()
})

it('用户脚本请求失败时报错且隐藏下载地址', async () => {
  boundary.get.mockReset().mockRejectedValue(new TypeError('Failed to fetch'))
  boundary.getGM.mockRejectedValue(Object.assign(new Error(`下载失败 ${downloadUrl}`), { url: downloadUrl }))

  const result = calculateDriveOshash(item, new AbortController().signal)
  await expect(result).rejects.toThrow('OSHASH 文件分片请求失败')
  await expect(result).rejects.not.toHaveProperty('url')
  expect(boundary.getGM).toHaveBeenCalledOnce()
})

it.each([
  'http://video.115cdn.net/example.mp4',
  'https://115cdn.net.example/example.mp4',
])('不给 %s 安装下载授权', async (url) => {
  boundary.info.scriptHandler = 'ScriptCat'
  boundary.resolve.mockResolvedValue({ url: { url, auth_cookie: authCookie } })

  await expect(calculateDriveOshash(item, new AbortController().signal)).resolves.toBe('000000014000000a')

  expect(boundary.authorize).not.toHaveBeenCalled()
  expect(boundary.getGM).not.toHaveBeenCalled()
  expect(boundary.get).toHaveBeenNthCalledWith(1, url, expect.objectContaining({ credentials: 'same-origin' }))
})

it('服务器返回的文件大小不符时停止下载', async () => {
  boundary.resolve.mockResolvedValue({ file_size: size + 1, url: { url: downloadUrl } })

  await expect(calculateDriveOshash(item, new AbortController().signal)).rejects.toBeInstanceOf(RangeError)

  expect(boundary.get).not.toHaveBeenCalled()
})

it.each([
  ['缺少范围', undefined, chunkSize],
  ['范围起点不符', `bytes 1-${chunkSize - 1}/${size}`, chunkSize],
  ['范围终点不符', `bytes 0-${chunkSize}/${size}`, chunkSize],
  ['范围总大小不符', `bytes 0-${chunkSize - 1}/${size + 1}`, chunkSize],
  ['分片长度不符', `bytes 0-${chunkSize - 1}/${size}`, chunkSize - 1],
] as const)('拒绝 %s', async (_, range, byteLength) => {
  const headers = range ? { 'Content-Range': range } : undefined
  boundary.get.mockReset().mockResolvedValue(new Response(new Uint8Array(byteLength), { status: 206, headers }))

  await expect(calculateDriveOshash(item, new AbortController().signal)).rejects.toBeInstanceOf(Error)

  expect(boundary.get).toHaveBeenCalledOnce()
})

it('读取期间取消时停止请求尾部分片', async () => {
  const controller = new AbortController()
  const reason = new DOMException('取消读取', 'AbortError')
  boundary.get.mockReset().mockImplementationOnce(async () => {
    controller.abort(reason)
    return partialResponse(0, 1)
  })

  await expect(calculateDriveOshash(item, controller.signal)).rejects.toBe(reason)

  expect(boundary.get).toHaveBeenCalledOnce()
})

it.each([200, 206])('忽略 Range 或分片超限时取消未读完的流，HTTP %i', async (status) => {
  const cancel = vi.fn()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(chunkSize))
      controller.enqueue(new Uint8Array(1))
    },
    cancel,
  })
  const headers = { 'Content-Range': `bytes 0-${chunkSize - 1}/${size}` }
  boundary.get.mockReset().mockResolvedValue(new Response(stream, { status, headers }))

  await expect(calculateDriveOshash(item, new AbortController().signal)).rejects.toThrow()
  expect(cancel).toHaveBeenCalledOnce()
  expect(boundary.get).toHaveBeenCalledOnce()
  expect(boundary.getGM).not.toHaveBeenCalled()
})

it('跨域响应未暴露 Content-Range 时只接受长度匹配的 206 分片', async () => {
  const response = new Response(new Uint8Array(chunkSize), {
    status: 206,
    headers: { 'Content-Length': String(chunkSize) },
  })
  Object.defineProperty(response, 'type', { value: 'cors' })
  boundary.get.mockReset().mockResolvedValueOnce(response).mockResolvedValueOnce(partialResponse(tailOffset, 2))

  await expect(calculateDriveOshash(item, new AbortController().signal)).resolves.toBe('0000000140000009')
})

it('后台 OSHASH 遇 115 限流或人机验证时不写前台 playback 冷却键也不触发弹窗，前台看片不受影响', async () => {
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v) },
    removeItem: (k: string) => { storage.delete(k) },
  })

  boundary.resolve.mockRejectedValueOnce(new Core.Drive115Error(
    '请求过于频繁',
    Core.Drive115ErrorCode.RateLimited,
    { statusCode: 429, retryAfterMs: 30_000, retryable: true },
  ))

  await expect(calculateDriveOshash(item, new AbortController().signal, { mode: 'background' }))
    .rejects
    .toMatchObject({ code: Core.Drive115ErrorCode.RateLimited })

  // 严禁污染前台看片 60s 全局冷却键，也不得触发全局错误弹窗或降级 webApiFilesDownload
  expect(storage.get('115_master_video_source_cooldown_until')).toBeUndefined()
  expect(boundary.handleError).not.toHaveBeenCalled()
  expect(boundary.resolveWeb).not.toHaveBeenCalled()

  // 前台看片 playback 仍能立刻正常获取片源，不受后台 OSHASH 冷却影响
  boundary.resolve.mockResolvedValueOnce({ file_size: String(size), url: { url: downloadUrl } })
  const playbackRes = await originalSourceRequests.get(item.pickCode, 'playback', new AbortController().signal)
  expect(playbackRes.url.url).toBe(downloadUrl)
})
