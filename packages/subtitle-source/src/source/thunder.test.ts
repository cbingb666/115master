import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { Thunder } from './thunder.ts'

function createMockResponse(body: () => unknown): Response {
  return {
    ok: true,
    json: body,
    blob: () => Promise.resolve(new Blob(['subtitle content'])),
    text: () => Promise.resolve(String(body())),
  } as Response
}

function createMockRequest(get: IRequest['get']): IRequest {
  return {
    get,
    post: vi.fn(),
    request: vi.fn(),
  } as unknown as IRequest
}

describe('subtitleSource.Thunder', () => {
  const keyword = 'movie.mp4'

  it('returns empty array for empty keyword', async () => {
    const request = createMockRequest(vi.fn())
    const thunder = new Thunder({ request })

    const result = await thunder.fetchSubtitle('')

    expect(result).toEqual([])
    expect(request.get).not.toHaveBeenCalled()
  })

  it('throws when API returns error code', async () => {
    const request = createMockRequest(vi.fn().mockResolvedValue(createMockResponse(() => ({ code: 1, result: 'error', data: [] }))))
    const thunder = new Thunder({ request })

    await expect(thunder.fetchSubtitle(keyword)).rejects.toThrow('Thunder API error')
  })

  it('returns processed subtitles sorted by score', async () => {
    const subtitleUrl = 'https://subtitle.v.geilijiasu.com/sub1.srt'
    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/oracle/subtitle')) {
        return Promise.resolve(createMockResponse(() => ({
          code: 0,
          result: 'ok',
          data: [
            {
              gcid: 'a',
              cid: '1',
              url: subtitleUrl,
              ext: 'srt',
              name: ' subtitle-a',
              duration: 1000,
              languages: ['zh-CN'],
              source: 1,
              score: 80,
              fingerprintf_score: 70,
              extra_name: 'extra-a',
              mt: 1,
            },
            {
              gcid: 'b',
              cid: '2',
              url: subtitleUrl,
              ext: 'ass',
              name: ' subtitle-b',
              duration: 1000,
              languages: ['zh-CN'],
              source: 1,
              score: 95,
              fingerprintf_score: 90,
              extra_name: 'extra-b',
              mt: 1,
            },
          ],
        })))
      }
      return Promise.resolve(createMockResponse(() => null))
    }))
    const thunder = new Thunder({ request })

    const result = await thunder.fetchSubtitle(keyword)

    expect(result).toHaveLength(2)
    expect(result[0].score).toBe(95)
    expect(result[1].score).toBe(80)
    expect(result[0].format).toBe('ass')
    expect(result[0].title).toBe(' subtitle-b')
  })

  it.each([
    {
      name: 'mixed formats',
      candidates: [
        { ext: 'srt', score: 10 },
        { ext: 'smi', score: 50 },
        { ext: 'smi2', score: 30 },
        { ext: 'custom', score: 30 },
        { ext: 'SMI', score: 60 },
        { ext: 'ass', score: 20 },
      ],
      downloads: ['srt', 'smi2', 'custom', 'ass'],
      results: ['smi2', 'custom', 'ass', 'srt'],
    },
    {
      name: 'only SMI formats',
      candidates: [
        { ext: 'smi', score: 10 },
        { ext: 'SmI', score: 20 },
      ],
      downloads: [],
      results: [],
    },
  ])('skips SMI before downloading subtitles with $name', async ({ candidates, downloads, results }) => {
    const searchUrl = 'https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=movie.mp4'
    const downloadOrigin = 'https://subtitle.v.geilijiasu.com'
    const get = vi.fn<IRequest['get']>(async (url) => {
      if (url === searchUrl) {
        return Response.json({
          code: 0,
          result: 'ok',
          data: candidates.map(({ ext, score }) => ({
            gcid: 'a',
            cid: ext,
            ext,
            score,
            name: 'movie.smi',
            url: `${downloadOrigin}/track?id=${ext}`,
          })),
        })
      }
      return new Response(url.toLowerCase().endsWith('id=smi')
        ? '<SAMI><BODY><SYNC Start=1000><P Class=ENCC>Hello</BODY></SAMI>'
        : 'subtitle content')
    })
    const thunder = new Thunder({ request: createMockRequest(get) })
    const onDownloadError = vi.fn()

    const result = await thunder.fetchSubtitle(keyword, { onDownloadError })

    expect(get.mock.calls.map(([url]) => url)).toEqual([
      searchUrl,
      ...downloads.map(ext => `${downloadOrigin}/track?id=${ext}`),
    ])
    expect(result.map(subtitle => subtitle.format)).toEqual(results)
    expect(onDownloadError).not.toHaveBeenCalled()
  })

  it('filters out items that fail to download', async () => {
    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/oracle/subtitle')) {
        return Promise.resolve(createMockResponse(() => ({
          code: 0,
          result: 'ok',
          data: [
            {
              gcid: 'a',
              cid: '1',
              url: 'https://subtitle.v.geilijiasu.com/ok.srt',
              ext: 'srt',
              name: 'ok',
              duration: 1000,
              languages: ['zh-CN'],
              source: 1,
              score: 80,
              fingerprintf_score: 70,
              extra_name: '',
              mt: 1,
            },
            {
              gcid: 'b',
              cid: '2',
              url: 'https://subtitle.v.geilijiasu.com/fail.srt',
              ext: 'srt',
              name: 'fail',
              duration: 1000,
              languages: ['zh-CN'],
              source: 1,
              score: 90,
              fingerprintf_score: 80,
              extra_name: '',
              mt: 1,
            },
          ],
        })))
      }
      if (url.includes('fail')) {
        return Promise.reject(new Error('download failed'))
      }
      return Promise.resolve(createMockResponse(() => null))
    }))
    const thunder = new Thunder({ request })

    const result = await thunder.fetchSubtitle(keyword)

    expect(result).toHaveLength(1)
    expect(result[0].title).toBe('ok')
  })

  it('preserves GBK subtitle bytes before encoding detection', async () => {
    const subtitleUrl = 'https://subtitle.v.geilijiasu.com/movie.chs.srt'
    const bytes = new Uint8Array([
      ...new TextEncoder().encode('1\r\n00:00:01,000 --> 00:00:03,000\r\n'),
      0xD6,
      0xD0,
      0xCE,
      0xC4, // GBK 编码的「中文」
    ])
    const request = createMockRequest(vi.fn<IRequest['get']>(async (url, options) => {
      if (url.includes('/oracle/subtitle')) {
        return new Response(JSON.stringify({
          code: 0,
          result: 'ok',
          data: [{
            gcid: 'gbk',
            cid: '1',
            url: subtitleUrl,
            ext: 'srt',
            name: 'movie.chs.srt',
            extra_name: '',
            score: 90,
          }],
        }))
      }

      // GM 默认文本响应会先按 UTF-8 解码，二进制响应才保留原始字节。
      return new Response(options?.responseType === 'arraybuffer'
        ? bytes
        : new TextDecoder().decode(bytes))
    }))
    const thunder = new Thunder({ request })

    const result = await thunder.fetchSubtitle(keyword)

    expect(result).toHaveLength(1)
    const downloaded = await result[0].raw.arrayBuffer()
    expect(new Uint8Array(downloaded)).toEqual(bytes)
    expect(new TextDecoder('gbk').decode(downloaded))
      .toBe('1\r\n00:00:01,000 --> 00:00:03,000\r\n中文')
  })

  it('throws when request fails', async () => {
    const request = createMockRequest(vi.fn().mockRejectedValue(new Error('network error')))
    const thunder = new Thunder({ request })

    await expect(thunder.fetchSubtitle(keyword)).rejects.toThrow('network error')
  })
})

it('reports download failures while keeping available subtitles and forwards cancellation', async () => {
  const signal = new AbortController().signal
  const onDownloadError = vi.fn()
  const get = vi.fn<IRequest['get']>(async (url) => {
    if (url.includes('/oracle/subtitle')) {
      return new Response(JSON.stringify({ code: 0, result: 'ok', data: [
        { gcid: 'a', cid: '1', url: 'https://subtitle.v.geilijiasu.com/available', name: 'movie', ext: 'srt', score: 10 },
        { gcid: 'b', cid: '2', url: 'https://subtitle.v.geilijiasu.com/failed', name: 'movie', ext: 'srt', score: 5 },
      ] }))
    }
    return url.endsWith('available') ? new Response('subtitle') : new Response('unavailable', { status: 503 })
  })
  const thunder = new Thunder({ request: createMockRequest(get) })
  const result = await thunder.fetchSubtitle('movie', { signal, onDownloadError })
  expect(result).toHaveLength(1)
  expect(onDownloadError).toHaveBeenCalledOnce()
  expect(get.mock.calls.every(([, options]) => options?.signal === signal)).toBe(true)
})

it('retains original item.url as downloadUrl including query string and ignores redirect response URL', async () => {
  const originalUrl = 'https://subtitle.v.geilijiasu.com/tracks/demo.srt?auth=xyz&t=123'
  const get = vi.fn<IRequest['get']>(async (url) => {
    if (url.includes('/oracle/subtitle')) {
      return new Response(JSON.stringify({
        code: 0,
        result: 'ok',
        data: [{ gcid: 'a', cid: '1', url: originalUrl, name: 'movie.srt', ext: 'srt', extra_name: '', score: 10 }],
      }))
    }
    const response = new Response('subtitle')
    Object.defineProperty(response, 'url', { value: 'https://cdn.redirected.example/other.srt' })
    return response
  })
  const thunder = new Thunder({ request: createMockRequest(get) })

  const result = await thunder.fetchSubtitle('movie')

  expect(result).toHaveLength(1)
  expect(result[0].downloadUrl).toBe(originalUrl)
})

it('requests only allowlisted URLs without credentials, also on redirects', async () => {
  const get = vi.fn<IRequest['get']>().mockResolvedValueOnce(Response.json({
    code: 0,
    result: 'ok',
    data: [
      { url: 'https://example.org/file' },
      { url: 'http://subtitle.v.geilijiasu.com/file' },
      { url: 'https://subtitle.v.geilijiasu.com/file' },
    ],
  })).mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://example.org/file' } }))
  const thunder = new Thunder({ request: createMockRequest(get) })
  const onDownloadError = vi.fn()
  expect(await thunder.fetchSubtitle('movie', { onDownloadError })).toEqual([])
  expect(onDownloadError).toHaveBeenCalledTimes(3)
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    'https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=movie',
    'https://subtitle.v.geilijiasu.com/file',
  ])
  for (const [, options] of get.mock.calls)
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'manual' })
})
