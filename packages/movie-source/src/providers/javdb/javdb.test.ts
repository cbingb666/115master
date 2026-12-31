import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../../model/errors.ts'
import { createJavDBClient } from './client.ts'

afterEach(() => {
  vi.useRealTimers()
})

function detailPage(
  labels: string[],
  values = [
    '<a href="/video_codes/TST">TST</a>-123',
    '2025-03-04',
    '160 min',
    '<a href="/directors/example">示例导演</a>',
    '<a href="/makers/example">示例片商</a>',
    '<a href="/series/example">示例系列</a>',
    '<a href="/tags?example">示例分类</a>',
    '<a href="/actors/example">示例演员</a><a>无链接演员</a>',
  ],
) {
  return `
    <div class="container">
      <strong class="current-title">示例影片</strong>
      <nav class="panel movie-panel-info">
        ${labels.map((label, index) => `
          <div class="panel-block"><strong>${label}:</strong><span class="value">${values[index]}</span></div>
        `).join('')}
      </nav>
    </div>
  `
}

describe('javDB provider', () => {
  it.each([
    { locale: '繁体中文', labels: ['番號', '日期', '時長', '導演', '片商', '系列', '類別', '演員'] },
    { locale: '简体中文', labels: ['番号', '日期', '时长', '导演', '片商', '系列', '类别', '演员'] },
    { locale: '英语', labels: ['ID', 'Released Date', 'Duration', 'Director', 'Maker', 'Series', 'Tags', 'Actor(s)'] },
  ])('parses $locale detail pages into standard NfoMovie', ({ labels }) => {
    const db = createJavDBClient({ transport: vi.fn() })
    const result = db.parseInfo(detailPage(labels))
    expect(result.movie).toMatchObject({
      uniqueIds: [{ type: 'jav', value: 'TST-123', default: true }],
      title: '示例影片',
      premiered: '2025-03-04',
      year: '2025',
      runtime: 160,
      directors: [{ name: '示例导演', url: 'https://javdb.com/directors/example' }],
      studios: [{ name: '示例片商' }],
      sets: [{ name: '示例系列' }],
      genres: [{ name: '示例分类' }],
      actors: [
        { name: '示例演员', thumb: 'https://c0.jdbstatic.com/avatars/ex/example.jpg' },
        { name: '无链接演员', thumb: undefined },
      ],
    })
  })

  it.each([
    ['評分', '<span class="score-stars"><i></i></span>&nbsp;4.15分, 由103人評價', 4.15, 103],
    ['评分', '4.2 分，由 1,234 人评价', 4.2, 1234],
    ['Rating', '3.8 by 52 users', 3.8, 52],
    ['评分', '4.25分', 4.25, undefined],
  ] as const)('reads the explicit %s row and optional vote count', (label, text, value, votes) => {
    const client = createJavDBClient({ transport: vi.fn() })
    const html = detailPage([label], [text])
    expect(client.parseInfo(html).movie.ratings).toEqual([{ name: 'JavDB', value, max: 5, votes }])
    expect(createJavDBClient({ transport: vi.fn(), includeMicrodata: false }).parseInfo(html).movie.ratings).toBeUndefined()
  })

  it('prefers valid structured ratings and ignores votes for a conflicting score', () => {
    const client = createJavDBClient({ transport: vi.fn() })
    const html = detailPage(['評分'], ['4.15分, 由103人評價'])
    const data = '<div itemprop="aggregateRating"><meta itemprop="ratingValue" content="9"><meta itemprop="bestRating" content="10"></div>'
    expect(client.parseInfo(html + data).movie.ratings).toEqual([{ name: 'JavDB', value: 9, max: 10 }])
    const counted = data.replace('</div>', '<meta itemprop="ratingCount" content="28"></div>')
    expect(client.parseInfo(html + counted).movie.ratings).toEqual([{ name: 'JavDB', value: 9, max: 10, votes: 28 }])
    expect(client.parseInfo(html + data.replace('10', '5')).movie.ratings).toEqual([{ name: 'JavDB', value: 4.15, max: 5, votes: 103 }])
  })

  it.each(['', '暫無評分', '由103人評價', '5.2分', '-1分', '4.1/10', '<i class="icon-star"></i>'])('leaves missing or invalid score %s blank', (text) => {
    const info = detailPage(['時長', '評分', '我的評分'], ['120 分', text, '4.9分'])
    const html = `${info}<div class="panel-block"><strong>評分:</strong><span class="value">4.9分</span></div>`
    expect(createJavDBClient({ transport: vi.fn() }).parseInfo(html).movie.ratings).toBeUndefined()
  })

  it('supports strict single-page unique search matching and rejects paginated/ambiguous results', () => {
    const db = createJavDBClient({ baseUrl: 'https://db.example.test', transport: vi.fn() })
    const hit = '<div class="item"><a href="/v/demo"><span class="uid">ABC-123</span></a></div>'
    expect(db.getDetailUrl(`<div class="movie-list">${hit}</div>`, true, 'ABC-123')).toBe('https://db.example.test/v/demo')
    expect(db.getDetailUrl('<div class="movie-list"></div>', true, 'ABC-123')).toBeUndefined()
    expect(() => db.getDetailUrl(`<div class="movie-list">${hit}<a rel="next"></a></div>`, true, 'ABC-123')).toThrow()
    expect(() => db.getDetailUrl(`<div class="movie-list">${hit}${hit}</div>`, true, 'ABC-123')).toThrow()

    const shortHit = '<div class="item"><a href="/v/short"><span class="uid">GANA-1986</span></a></div>'
    expect(db.getDetailUrl(`<div class="movie-list">${shortHit}</div>`, true, '200GANA-1986')).toBe('https://db.example.test/v/short')
    const detail = db.parseInfo(
      detailPage(['番號', '日期'], ['<a href="/video_codes/GANA">GANA</a>-1986', '2025-03-04']),
      { expectedCode: '200GANA-1986' },
    )
    expect(detail.movie?.uniqueIds).toContainEqual(expect.objectContaining({ type: 'jav', value: 'GANA-1986' }))
  })

  it('fetches signed reviews and confirms 403 missing avatars', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(Response.json({
        success: 1,
        data: {
          reviews: [{ id: 1, username: '用户甲', content: '不错', score: 5, created_at: '2026-01-02 12:30:00', likes_count: 3 }],
        },
      }))
      .mockResolvedValueOnce(new Response('<div class="actor-section-name">示例演员</div>'))

    const db = createJavDBClient({ transport })
    const signal = new AbortController().signal
    const page = await db.getReviews('example', 1, signal)
    expect(page.hasMore).toBe(false)
    expect(page.comments[0]).toMatchObject({ id: '1', name: '用户甲', content: '不错', score: 5, likeCount: 3 })
    expect(await db.confirmMissingAvatar('https://c0.jdbstatic.com/avatars/ex/example.jpg', 403, signal)).toBe(true)
  })

  it('rejects off-origin detail links in lenient mode', async () => {
    const transport = vi.fn().mockResolvedValueOnce(new Response('<div class="movie-list"><div class="item"><a href="https://evil.test/v/x"></a></div></div>'))
    const db = createJavDBClient({ baseUrl: 'https://db.example.test', transport })
    await expect(db.getInfoByAvNumber('TST-123')).rejects.toSatisfy(error => isScraperError(error, 'network'))
  })

  it('classifies HTTP 403 and 302 login redirect as challenge to trip circuit breaker immediately', async () => {
    const transport403 = vi.fn().mockResolvedValueOnce(new Response('Forbidden', { status: 403 }))
    const db403 = createJavDBClient({ baseUrl: 'https://db.example.test', transport: transport403 })
    await expect(db403.getInfoByAvNumber('TST-123')).rejects.toSatisfy(error => isScraperError(error, 'challenge'))

    const transportLogin = vi.fn().mockResolvedValueOnce(new Response(null, {
      status: 302,
      headers: { location: 'https://db.example.test/login' },
    }))
    const dbLogin = createJavDBClient({ baseUrl: 'https://db.example.test', transport: transportLogin, allowRedirect: false })
    await expect(dbLogin.getInfoByAvNumber('TST-123')).rejects.toSatisfy(error => isScraperError(error, 'challenge'))
  })

  it('throws rate_limited ScraperError with clamped retryAt on HTTP 429 + Retry-After', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '45' } }))
      .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '5' } }))

    const db = createJavDBClient({ baseUrl: 'https://db.example.test', transport, allowRedirect: false })
    await expect(db.getInfoByAvNumber('TST-123')).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 45_000
    ))

    await expect(db.getInfoByAvNumber('TST-123')).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 15_000
    ))
  })
})
