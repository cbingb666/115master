import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../../model/errors.ts'
import { createThePornDBClient, ThePornDBError } from './client.ts'
import { parseThePornDBMovie } from './parser.ts'

const apiKey = 'example-theporndb-key'
const hash = '0123456789abcdef'

afterEach(() => {
  vi.useRealTimers()
})

describe('thePornDB provider', () => {
  it('parses full NfoMovie fields and strips untrusted image origins or unsafe links', () => {
    const result = parseThePornDBMovie({
      data: {
        id: 'example-scene',
        slug: 'day-at-the-lighthouse',
        title: ' 灯塔的一天 ',
        description: ' 虚构的海边故事。 ',
        sku: ' COAST-007 ',
        date: '2025-07-25',
        duration: 1350,
        directors: [{ name: '周舟' }],
        site: { name: '北岸工作室', url: 'https://studio.example.test' },
        performers: [{
          name: '林青',
          slug: 'qing-lin',
          thumbnail: 'https://thumb.theporndb.net/example/portrait.jpg',
          extras: { gender: 'Female' },
        }],
        tags: [{ name: '灯塔' }],
        url: 'https://studio.example.test/example-scene',
        posters: { full: 'https://cdn.theporndb.net/example/poster.jpg' },
        background: { large: 'https://cdn.theporndb.net/example/still.jpg' },
        hashes: [{ hash: hash.toUpperCase(), type: 'OSHASH' }],
      },
    }, 'scenes', hash)

    expect(result).toEqual({
      provider: {
        id: 'ThePornDB',
        name: 'ThePornDB',
        baseUrl: 'https://theporndb.net',
        detailUrl: 'https://theporndb.net/scenes/day-at-the-lighthouse',
      },
      sources: ['ThePornDB'],
      movie: {
        kind: 'movie',
        code: 'COAST-007',
        title: '灯塔的一天',
        plot: '虚构的海边故事。',
        premiered: '2025-07-25',
        year: '2025',
        runtime: 23,
        uniqueIds: [{ type: 'theporndb', value: 'example-scene', default: true }],
        directors: [{ name: '周舟' }],
        studios: [{ name: '北岸工作室', url: 'https://studio.example.test/' }],
        actors: [{ name: '林青', url: 'https://theporndb.net/performers/qing-lin', thumb: 'https://thumb.theporndb.net/example/portrait.jpg', sex: 1 }],
        tags: [{ name: '灯塔' }],
        links: [{ name: '北岸工作室', url: 'https://studio.example.test/example-scene' }],
        trailer: undefined,
        art: {
          poster: { url: 'https://cdn.theporndb.net/example/poster.jpg' },
          landscape: { url: 'https://cdn.theporndb.net/example/still.jpg' },
          fanart: [{ url: 'https://cdn.theporndb.net/example/still.jpg' }],
        },
      },
    })
  })

  it('walks categories for OSHASH, matches code with duration, and throws ThePornDBError on 401', async () => {
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ data: null }))
      .mockResolvedValueOnce(Response.json({ id: 'example-jav', hashes: [{ hash, type: 'OSHASH' }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: 'jav-1', sku: 'SEA-123', title: '海边', duration: 1200 }] }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))

    const client = createThePornDBClient(apiKey, transport)
    const signal = new AbortController().signal
    const byHash = await client.findMovieByOshash(hash, signal)
    expect(byHash?.provider.detailUrl).toBe('https://theporndb.net/jav/example-jav')

    const byCode = await client.findMovieByCode('sea-123', signal, 1200)
    expect(byCode?.movie.title).toBe('海边')

    await expect(client.findMovieByCode('SEA-123', signal)).rejects.toBeInstanceOf(ThePornDBError)
  })

  it('throws rate_limited ScraperError with clamped retryAt on HTTP 429 + Retry-After', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '45' } }))
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '9999' } }))

    const client = createThePornDBClient(apiKey, transport)

    await expect(client.findMovieByCode('SEA-123', new AbortController().signal)).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 45_000
    ))

    await expect(client.findMovieByCode('SEA-123', new AbortController().signal)).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 5 * 60_000
    ))
  })
})
