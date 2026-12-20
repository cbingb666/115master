import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { SubtitleCat } from './subtitlecat.ts'

function createMockResponse(body: () => string | Blob): Response {
  return {
    ok: true,
    json: () => Promise.resolve(body()),
    blob: () => Promise.resolve(body() as Blob),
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

function createSearchHtml(items: Array<{
  title: string
  href: string
  downloads: number
  comment: 'up' | 'down' | 'none'
  originLanguage: string
}>): string {
  const rows = items.map(item => `
    <tr>
      <td>
        <a href="${item.href}">${item.title}</a>
        translated from ${item.originLanguage}
      </td>
      <td>
        ${item.comment === 'up' ? '<i class="fa-thumbs-up"></i>' : ''}
        ${item.comment === 'down' ? '<i class="fa-thumbs-down"></i>' : ''}
      </td>
      <td>${item.downloads} downloads</td>
    </tr>
  `).join('')

  return `
    <html>
      <body>
        <table class="sub-table">
          <tbody>${rows}</tbody>
        </table>
      </body>
    </html>
  `
}

function createDownloadHtml(language: string, href: string): string {
  return `
    <html>
      <body>
        <a id="download_${language}" href="${href}">Download</a>
      </body>
    </html>
  `
}

describe('subtitleSource.SubtitleCat', () => {
  const keyword = 'movie.mp4'
  const language = 'zh-CN'

  it('limits detail requests to the first five rows and ranks votes before downloads', async () => {
    const rows = (['none', 'up', 'down', 'up', 'none', 'up'] as const).map((comment, index) => ({
      title: `${keyword} ${index}`,
      href: `/subs/${index}.html`,
      downloads: index + 1,
      comment,
      originLanguage: 'en',
    }))
    const get = vi.fn<IRequest['get']>(async (url) => {
      if (url.includes('/index.php?search='))
        return new Response(createSearchHtml(rows))
      if (url.endsWith('.html'))
        return new Response(createDownloadHtml(language, 'movie.srt'))
      return new Response('subtitle')
    })
    const cat = new SubtitleCat({ request: createMockRequest(get) })

    const results = await cat.fetchSubtitle(keyword, language)

    expect(get.mock.calls.filter(([url]) => url.endsWith('.html'))).toHaveLength(5)
    expect(results.map(item => item.downloads)).toEqual([4, 2, 5, 1, 3])
  })

  it('returns empty array for empty keyword', async () => {
    const request = createMockRequest(vi.fn())
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle('', language)

    expect(result).toEqual([])
    expect(request.get).not.toHaveBeenCalled()
  })

  it('preserves subtitle bytes and the declared charset', async () => {
    const bytes = new Uint8Array([0xA4, 0xA4, 0xA4, 0xE5])
    const request = createMockRequest(vi.fn<IRequest['get']>(async (_url, options) => new Response(
      options?.responseType === 'arraybuffer' ? bytes : new TextDecoder().decode(bytes),
      { headers: { 'content-type': 'text/plain; charset=big5' } },
    )))
    const cat = new SubtitleCat({ request })

    const raw = await cat.getSubtitleBlob('https://www.subtitlecat.com/subtitle.srt')

    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(bytes)
    expect(raw.type).toBe('text/plain; charset=big5')
  })

  it('fetches, parses and downloads subtitles', async () => {
    const searchHtml = createSearchHtml([
      { title: keyword, href: '/sub/1', downloads: 100, comment: 'up', originLanguage: 'en' },
    ])
    const downloadHtml = createDownloadHtml(language, '/download/1.zip')

    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/index.php?search=')) {
        return Promise.resolve(createMockResponse(() => searchHtml))
      }
      if (url.includes('/sub/1')) {
        return Promise.resolve(createMockResponse(() => downloadHtml))
      }
      if (url.includes('/download/1.zip')) {
        return Promise.resolve(createMockResponse(() => new Blob(['subtitle content'])))
      }
      return Promise.reject(new Error(`unexpected url: ${url}`))
    }))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toHaveLength(1)
    expect(result[0].title).toBe(keyword)
    expect(result[0].format).toBe('srt')
  })

  it('filters rows that do not match keyword', async () => {
    const searchHtml = createSearchHtml([
      { title: keyword, href: '/sub/1', downloads: 100, comment: 'up', originLanguage: 'en' },
      { title: 'other-movie', href: '/sub/2', downloads: 50, comment: 'none', originLanguage: 'en' },
    ])
    const downloadHtml = createDownloadHtml(language, '/download/1.zip')

    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/index.php?search=')) {
        return Promise.resolve(createMockResponse(() => searchHtml))
      }
      if (url.includes('/sub/1')) {
        return Promise.resolve(createMockResponse(() => downloadHtml))
      }
      if (url.includes('/download/1.zip')) {
        return Promise.resolve(createMockResponse(() => new Blob(['subtitle content'])))
      }
      return Promise.reject(new Error(`unexpected url: ${url}`))
    }))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toHaveLength(1)
    expect(result[0].title).toBe(keyword)
  })

  it('handles rows with missing fields', async () => {
    const searchHtml = `
      <html>
        <body>
          <table class="sub-table">
            <tbody>
              <tr>
                <td>just text</td>
                <td></td>
                <td>no number</td>
              </tr>
            </tbody>
          </table>
        </body>
      </html>
    `

    const request = createMockRequest(vi.fn().mockResolvedValue(createMockResponse(() => searchHtml)))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toEqual([])
  })

  it('handles rows without downloads cell', async () => {
    const searchHtml = `
      <html>
        <body>
          <table class="sub-table">
            <tbody>
              <tr>
                <td><a href="/sub/1">movie.mp4</a> translated from en</td>
                <td></td>
              </tr>
            </tbody>
          </table>
        </body>
      </html>
    `

    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/index.php?search=')) {
        return Promise.resolve(createMockResponse(() => searchHtml))
      }
      if (url.includes('/sub/1')) {
        return Promise.resolve(createMockResponse(() => createDownloadHtml(language, '/download/1.zip')))
      }
      if (url.includes('/download/1.zip')) {
        return Promise.resolve(createMockResponse(() => new Blob(['subtitle content'])))
      }
      return Promise.reject(new Error(`unexpected url: ${url}`))
    }))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toHaveLength(1)
    expect(result[0].downloads).toBe(0)
  })

  it('sorts results by comment then downloads', async () => {
    const searchHtml = createSearchHtml([
      { title: keyword, href: '/sub/1', downloads: 10, comment: 'up', originLanguage: 'en' },
      { title: keyword, href: '/sub/2', downloads: 100, comment: 'none', originLanguage: 'en' },
      { title: keyword, href: '/sub/3', downloads: 5, comment: 'down', originLanguage: 'en' },
    ])

    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/index.php?search=')) {
        return Promise.resolve(createMockResponse(() => searchHtml))
      }
      const match = url.match(/\/sub\/(\d)/)
      if (match) {
        return Promise.resolve(createMockResponse(() => createDownloadHtml(language, `/download/${match[1]}.zip`)))
      }
      const downloadMatch = url.match(/\/download\/(\d)\.zip/)
      if (downloadMatch) {
        return Promise.resolve(createMockResponse(() => new Blob([`subtitle ${downloadMatch[1]}`])))
      }
      return Promise.reject(new Error(`unexpected url: ${url}`))
    }))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toHaveLength(3)
    expect(result[0].comment).toBe(1)
    expect(result[1].comment).toBe(0)
    expect(result[2].comment).toBe(-1)
    expect(result[1].downloads).toBeGreaterThan(result[2].downloads)
  })

  it('sorts results with same comment by downloads', async () => {
    const searchHtml = createSearchHtml([
      { title: keyword, href: '/sub/1', downloads: 10, comment: 'up', originLanguage: 'en' },
      { title: keyword, href: '/sub/2', downloads: 100, comment: 'up', originLanguage: 'en' },
    ])

    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/index.php?search=')) {
        return Promise.resolve(createMockResponse(() => searchHtml))
      }
      const match = url.match(/\/sub\/(\d)/)
      if (match) {
        return Promise.resolve(createMockResponse(() => createDownloadHtml(language, `/download/${match[1]}.zip`)))
      }
      const downloadMatch = url.match(/\/download\/(\d)\.zip/)
      if (downloadMatch) {
        return Promise.resolve(createMockResponse(() => new Blob([`subtitle ${downloadMatch[1]}`])))
      }
      return Promise.reject(new Error(`unexpected url: ${url}`))
    }))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toHaveLength(2)
    expect(result[0].comment).toBe(1)
    expect(result[0].downloads).toBe(100)
    expect(result[1].downloads).toBe(10)
  })

  it('filters out items that fail to process', async () => {
    const searchHtml = createSearchHtml([
      { title: keyword, href: '/sub/1', downloads: 100, comment: 'up', originLanguage: 'en' },
    ])

    const request = createMockRequest(vi.fn().mockImplementation((url: string) => {
      if (url.includes('/index.php?search=')) {
        return Promise.resolve(createMockResponse(() => searchHtml))
      }
      if (url.includes('/sub/1')) {
        return Promise.resolve(createMockResponse(() => '<html><body></body></html>'))
      }
      return Promise.reject(new Error(`unexpected url: ${url}`))
    }))
    const cat = new SubtitleCat({ request })

    const result = await cat.fetchSubtitle(keyword, language)

    expect(result).toEqual([])
  })
})

it.each(['search', 'detail', 'download'])('follows redirects when fetching the %s', async (redirectedStage) => {
  const onDownloadError = vi.fn()
  const content = '1\n00:00:01,000 --> 00:00:02,000\nExample subtitle\n'
  const get = vi.fn<IRequest['get']>(async (url, options) => {
    const stage = url.includes('/index.php?search=') ? 'search' : new URL(url).pathname.endsWith('.html') ? 'detail' : 'download'
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'manual' })
    const current = new URL(url)
    if (stage === redirectedStage && !current.searchParams.has('redirected')) {
      current.hostname = 'subtitlecat.com'
      current.searchParams.set('redirected', '1')
      return new Response(null, { status: 301, headers: { location: current.href } })
    }
    if (stage === 'search') {
      return new Response(createSearchHtml([
        { title: 'Example movie', href: '/subs/example.html', downloads: 1, comment: 'none', originLanguage: 'en' },
      ]))
    }
    if (stage === 'detail')
      return new Response(createDownloadHtml('zh-CN', 'example.srt'))
    return new Response(content)
  })
  const cat = new SubtitleCat({ request: createMockRequest(get) })

  const result = await cat.fetchSubtitle('Example movie', 'zh-CN', { onDownloadError })

  expect(result).toHaveLength(1)
  expect(await result[0].raw.text()).toBe(content)
  expect(get).toHaveBeenCalledTimes(4)
  expect(onDownloadError).not.toHaveBeenCalled()
})

it('encodes search text and resolves relative links while preserving successful downloads', async () => {
  const keyword = 'A & B #1'
  const signal = new AbortController().signal
  const onDownloadError = vi.fn()
  const get = vi.fn<IRequest['get']>(async (url) => {
    if (url.includes('index.php')) {
      return new Response(createSearchHtml([
        { title: keyword, href: '/subs/one.html', downloads: 1, comment: 'none', originLanguage: 'en' },
        { title: keyword, href: '/subs/two.html', downloads: 1, comment: 'none', originLanguage: 'en' },
      ]))
    }
    if (url === 'https://www.subtitlecat.com/subs/one.html')
      return new Response(createDownloadHtml('zh-CN', 'one.srt'))
    if (url === 'https://www.subtitlecat.com/subs/one.srt')
      return new Response('subtitle')
    throw new Error('unavailable')
  })
  const cat = new SubtitleCat({ request: createMockRequest(get) })
  const result = await cat.fetchSubtitle(keyword, 'zh-CN', { signal, onDownloadError })
  expect(result).toHaveLength(1)
  expect(get.mock.calls[0][0]).toBe(`https://www.subtitlecat.com/index.php?search=${encodeURIComponent(keyword)}`)
  expect(get.mock.calls.every(([, options]) => options?.signal === signal)).toBe(true)
  expect(onDownloadError).toHaveBeenCalledOnce()
})

it('reports an unavailable search page instead of treating it as no matches', async () => {
  const cat = new SubtitleCat({ request: createMockRequest(vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }))) })
  await expect(cat.fetchSubtitle('movie', 'zh-CN')).rejects.toThrow('Subtitle request failed: 503')
})

it('retains the resolved subtitle file URL with its query string', async () => {
  const get = vi.fn<IRequest['get']>(async (url) => {
    if (url.includes('/index.php?search=')) {
      return new Response(createSearchHtml([
        { title: 'Example movie', href: '/subs/example.html', downloads: 42, comment: 'up', originLanguage: 'en' },
      ]))
    }
    if (url === 'https://www.subtitlecat.com/subs/example.html')
      return new Response(createDownloadHtml('zh-CN', 'example-zh.srt?token=abc&v=2'))
    if (url === 'https://www.subtitlecat.com/subs/example-zh.srt?token=abc&v=2') {
      const response = new Response('1\n00:00:01,000 --> 00:00:02,000\n你好\n')
      Object.defineProperty(response, 'url', { value: 'https://cdn.redirected.example/final.srt' })
      return response
    }
    throw new Error(`unexpected url: ${url}`)
  })
  const cat = new SubtitleCat({ request: createMockRequest(get) })

  const result = await cat.fetchSubtitle('Example movie', 'zh-CN')

  expect(result).toHaveLength(1)
  expect(result[0].downloadUrl).toBe('https://www.subtitlecat.com/subs/example-zh.srt?token=abc&v=2')
})

it.each([
  'https://www.subtitlecat.com.example.org/file',
  'https://example.org@www.subtitlecat.com/file',
  '//example.org/file',
  'http://subtitlecat.com/file',
  'https://subtitlecat.com:8080/file',
  'javascript:void(0)',
])('blocks untrusted detail and download links before requesting %s', async (href) => {
  const get = vi.fn<IRequest['get']>(async (url) => {
    if (url.includes('/index.php?search=')) {
      return new Response(createSearchHtml([href, '/subs/one.html'].map(href => ({
        title: 'movie',
        href,
        downloads: 1,
        comment: 'none',
        originLanguage: 'en',
      }))))
    }
    return new Response(createDownloadHtml('zh-CN', href))
  })
  const onDownloadError = vi.fn()
  const cat = new SubtitleCat({ request: createMockRequest(get) })

  expect(await cat.fetchSubtitle('movie', 'zh-CN', { onDownloadError })).toEqual([])
  expect(onDownloadError).toHaveBeenCalledTimes(2)
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    'https://www.subtitlecat.com/index.php?search=movie',
    'https://www.subtitlecat.com/subs/one.html',
  ])
})

it('checks redirected URLs and limits redirect loops', async () => {
  const get = vi.fn<IRequest['get']>()
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://example.org/' } }))
    .mockImplementation(async () => new Response(null, { status: 307, headers: { location: '/loop' } }))
  const cat = new SubtitleCat({ request: createMockRequest(get) })
  await expect(cat.fetchSubtitle('movie', 'zh-CN')).rejects.toThrow('不受信任')
  expect(get).toHaveBeenCalledOnce()
  await expect(cat.fetchSubtitle('movie', 'zh-CN')).rejects.toThrow('重定向次数')
  expect(get).toHaveBeenCalledTimes(7)
})
