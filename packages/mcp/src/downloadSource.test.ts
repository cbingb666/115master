import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CookieJar } from 'tough-cookie'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createDownloadResource, prepareDownload } from './downloadSource.ts'
import { createTestSession } from './testing/clock.ts'

afterEach(() => vi.unstubAllGlobals())

async function setup() {
  const root = await mkdtemp(join(tmpdir(), '115-download-source-test-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const session = createTestSession(root)
  vi.spyOn(session, 'reload').mockResolvedValue(undefined)
  vi.spyOn(session.drive.video, 'getFileDownloadUrl').mockResolvedValue({ file_id: '123', url: { url: 'https://dl.115cdn.net/file' } })
  vi.spyOn(session.drive.file, 'getFileInfo').mockResolvedValue({ state: true, code: 0, message: '', data: {
    file_name: 'fixture.txt',
    file_category: 1,
    file_size: '4',
    pick_code: 'fake-pickcode',
    sha1: '0'.repeat(40),
  } })
  return session
}

it('prepares verified metadata and transfers with frozen headers, without account cookies', async () => {
  const session = await setup()
  await session.jar.setCookie('UID=fake-account; Domain=115.com; Secure; Path=/', 'https://115.com')
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
    const headers = new Headers(options?.headers)
    expect(headers.get('user-agent')).toBe('node')
    expect(headers.has('cookie')).toBe(false)
    return new Response('file')
  })
  vi.stubGlobal('fetch', fetch)
  const source = await prepareDownload(session, 'fake-pickcode', new AbortController().signal)
  expect(source).toMatchObject({ size: 4, sha1: '0'.repeat(40) })
  const response = await source.open(new AbortController().signal)
  expect(await response.text()).toBe('file')
  await expect(source.validate?.()).resolves.toBeUndefined()
  await session.store.save(new CookieJar())
  await expect(source.validate?.()).rejects.toThrow('账号已变化')
  await expect(source.open(new AbortController().signal)).rejects.toThrow('账号已变化')
  expect(fetch).toHaveBeenCalledOnce()
})

it('requires usable integrity metadata before any file transfer', async () => {
  const session = await setup()
  vi.spyOn(session.drive.file, 'getFileInfo').mockResolvedValue({ state: true, code: 0, message: '', data: { file_name: 'fixture', file_category: 1, file_size: '4' } })
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  await expect(prepareDownload(session, 'fake-pickcode', new AbortController().signal)).rejects.toThrow('SHA-1')
  expect(fetch).not.toHaveBeenCalled()
})

it('uses exact downurl bytes when category/get only returns a display size', async () => {
  const session = await setup()
  vi.mocked(session.drive.video.getFileDownloadUrl).mockResolvedValue({ file_id: '123', file_size: '16777473', sha1: '0'.repeat(40), url: { url: 'https://dl.115cdn.net/file' } })
  vi.mocked(session.drive.file.getFileInfo).mockResolvedValue({ state: true, code: 0, message: '', data: { file_name: 'fixture', file_category: 1, size: '16.00 MB', sha1: '0'.repeat(40) } })
  await expect(prepareDownload(session, 'fake-pickcode', new AbortController().signal)).resolves.toMatchObject({ size: 16777473 })
  vi.mocked(session.drive.video.getFileDownloadUrl).mockResolvedValue({ file_id: '123', file_size: '16777473', sha1: '1'.repeat(40), url: { url: 'https://dl.115cdn.net/file' } })
  await expect(prepareDownload(session, 'fake-pickcode', new AbortController().signal)).rejects.toThrow('SHA-1 不一致')
})

it('refuses a cookie-bound URL when its response did not supply download authorization', async () => {
  const session = await setup()
  await session.jar.setCookie('UID=fake-account; Domain=115.com; Secure; Path=/', 'https://115.com')
  await expect(createDownloadResource(session, { url: { url: 'https://cdnfhnfile.115.com/file?f=3' } })).rejects.toThrow('专用认证')
})

it('does not expose an upstream download error body', async () => {
  const session = await setup()
  const upstreamDetail = 'fake-private-upstream-detail'
  vi.stubGlobal('fetch', vi.fn(async () => new Response(upstreamDetail, { status: 403 })))
  const source = await prepareDownload(session, 'fake-pickcode', new AbortController().signal)
  const error = await source.open(new AbortController().signal).catch((err: unknown) => err)
  if (!(error instanceof Error))
    expect.unreachable('expected source.open to reject with an Error')
  expect(error).toMatchObject({
    code: 'DOWNLOAD_FAILED',
    message: '下载服务拒绝请求',
    statusCode: 403,
    retryable: false,
  })
  expect(error.message).not.toContain(upstreamDetail)
  expect(JSON.stringify(error)).not.toContain(upstreamDetail)
})
