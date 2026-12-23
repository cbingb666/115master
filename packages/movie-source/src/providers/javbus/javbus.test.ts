import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../../model/errors.ts'
import { createOriginChallengeGuard } from '../../orchestrator/challengeGuard.ts'
import { createJavBusClient } from './client.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('javBus provider', () => {
  it('parses full NfoMovie fields, microdata, publishers, cover/poster, and filters nowprinting.gif', async () => {
    const transport = vi.fn(async () => new Response(`
      <div class="container">
        <h3>TST-123 示例影片</h3>
        <div class="movie">
          <a class="bigImage"><img src="/pics/cover/demo_b.jpg"></a>
          <div class="info">
            <p><span class="header">識別碼:</span><span>TST-123</span></p>
            <p><span class="header">發行日期:</span> 2024-02-29</p>
            <p><span class="header">長度:</span> 120 分鐘</p>
            <p><span class="header">導演:</span><a href="/director/a">导演甲</a></p>
            <p><span class="header">製作商:</span><a>制作甲</a></p>
            <p><span class="header">發行商:</span><a>发行乙</a></p>
            <p><span class="header">系列:</span><a>系列一</a><a>系列二</a></p>
            <p class="header">類別:</p><p><a>剧情</a></p>
            <p class="header">演員</p>
          </div>
          <ul>
            <li><a href="/star/a"><img title="有头像" src="/pics/actress/a.jpg"></a></li>
            <li><a href="/star/b"><img title="占位图" src="/pics/actress/nowprinting.gif?v=1"></a></li>
          </ul>
        </div>
        <div itemprop="description">海边故事</div>
        <div itemprop="aggregateRating"><meta itemprop="ratingValue" content="4.5"><meta itemprop="bestRating" content="5"></div>
      </div>
      <div id="sample-waterfall"><a href="/sample.jpg"><img src="/small.jpg"></a></div>
    `))
    const bus = createJavBusClient({ transport })
    const result = await bus.getInfoByAvNumber('TST-123')
    const detailUrl = 'https://www.javbus.com/TST-123'
    const searchUrl = 'https://www.javbus.com/search/TST-123'

    expect(result).toMatchObject({
      provider: { id: 'JavBus', name: 'JavBus', baseUrl: 'https://www.javbus.com', detailUrl, searchUrl },
      sources: ['JavBus'],
      extra: { publishers: [{ name: '发行乙' }] },
      movie: {
        uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
        title: '示例影片',
        plot: '海边故事',
        premiered: '2024-02-29',
        year: '2024',
        runtime: 120,
        directors: [{ name: '导演甲', url: 'https://www.javbus.com/director/a' }],
        studios: [{ name: '制作甲' }],
        sets: [{ name: '系列一' }, { name: '系列二' }],
        genres: [{ name: '剧情' }],
        ratings: [{ name: 'JavBus', value: 4.5, max: 5 }],
        actors: [
          { name: '有头像', url: 'https://www.javbus.com/star/a', thumb: 'https://www.javbus.com/pics/actress/a.jpg' },
          { name: '占位图', url: 'https://www.javbus.com/star/b', thumb: undefined },
        ],
        art: {
          landscape: { url: 'https://www.javbus.com/pics/cover/demo_b.jpg', referer: detailUrl },
          poster: { url: 'https://www.javbus.com/pics/thumb/demo.jpg', referer: searchUrl },
          fanart: [{ url: 'https://www.javbus.com/sample.jpg', preview: 'https://www.javbus.com/small.jpg' }],
        },
      },
    })
  })

  it('enforces strict code match and challenge guard cooldown on /doc/driver-verify redirects', async () => {
    vi.useFakeTimers()
    const guard = createOriginChallengeGuard()
    const origin = 'https://bus.example.test'
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: `${origin}/doc/driver-verify` } }))
      .mockResolvedValueOnce(new Response('<div class="movie"><div class="info"><span class="header">識別碼:</span><span>OTHER-999</span></div></div>'))
    const bus = createJavBusClient({ baseUrl: origin, transport, allowRedirect: false, challengeGuard: guard })

    await expect(bus.getInfoByAvNumber('ABC-123', { strict: true })).rejects.toSatisfy(error => isScraperError(error, 'challenge'))
    await expect(bus.getInfoByAvNumber('DEF-456', { strict: true })).rejects.toSatisfy(error => isScraperError(error, 'challenge'))
    expect(transport).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(30_000)
    await expect(bus.getInfoByAvNumber('ABC-123', { strict: true, retry: true })).rejects.toSatisfy(error => isScraperError(error, 'ambiguous'))
    expect(transport).toHaveBeenCalledTimes(2)
  })

  it('accepts equivalent short and numeric-prefixed codes in strict parsing', () => {
    const bus = createJavBusClient({ baseUrl: 'https://bus.example.test', transport: vi.fn() })
    const html = `
      <div class="container">
        <h3>GANA-1986 示例影片</h3>
        <div class="movie">
          <div class="info">
            <p><span class="header">識別碼:</span><span>GANA-1986</span></p>
          </div>
        </div>
      </div>`
    const result = bus.parseInfo(html, { expectedCode: '200GANA-1986' })
    expect(result?.movie?.uniqueIds).toContainEqual(expect.objectContaining({ type: 'jav', value: 'GANA-1986' }))
  })

  it('throws rate_limited ScraperError with clamped retryAt on HTTP 429 + Retry-After', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const transport = vi.fn().mockResolvedValueOnce(
      new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '120' } }),
    )
    const bus = createJavBusClient({ baseUrl: 'https://bus.example.test', transport, allowRedirect: false })

    await expect(bus.getInfoByAvNumber('ABC-123')).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 120_000
    ))
  })
})
