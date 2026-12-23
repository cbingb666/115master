import { afterEach, describe, expect, it, vi } from 'vitest'
import { isScraperError } from '../../model/errors.ts'
import { createStashDBClient } from './client.ts'

const config = { endpoint: 'https://stash.example.test/graphql', apiKey: 'example-stashdb-key' }
const HASH = '0123456789abcdef'
const SCENE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_SCENE_ID = '22222222-2222-4222-8222-222222222222'
const PERFORMER_ID = '33333333-3333-4333-8333-333333333333'
const STUDIO_ID = '44444444-4444-4444-8444-444444444444'
const TAG_ID = '55555555-5555-4555-8555-555555555555'
const SCENE = { id: SCENE_ID, deleted: false, fingerprints: [{ hash: HASH, algorithm: 'OSHASH' }] }

afterEach(() => {
  vi.useRealTimers()
})

describe('stashDB provider', () => {
  it('tests connection and classifies auth/invalid/unreachable states', async () => {
    const transport = vi.fn()
    const client = createStashDBClient(config, transport)
    transport.mockResolvedValueOnce(Response.json({ data: { me: { id: 'user-1' } } }))
    await expect(client.testConnection(new AbortController().signal)).resolves.toBe('connected')

    for (const [status, body, expected] of [
      [401, '{}', 'unauthorized'],
      [403, '{}', 'unauthorized'],
      [200, '{"data":{"me":null}}', 'unauthorized'],
      [200, '{"data":{"me":{"id":" "}}}', 'invalid'],
      [503, '{}', 'unreachable'],
    ] as const) {
      transport.mockResolvedValueOnce(new Response(body, { status }))
      await expect(client.testConnection(new AbortController().signal)).resolves.toBe(expected)
    }
  })

  it('maps unique OSHASH match to unified MovieSourceResult with NfoMovie fields', async () => {
    const transport = vi.fn().mockResolvedValueOnce(Response.json({
      data: {
        findScenesBySceneFingerprints: [[
          { ...SCENE, deleted: true },
          {
            ...SCENE,
            title: ' 海边的一天 ',
            code: ' STUDIO-001 ',
            release_date: '2025-03-08',
            production_date: ' 2024-02 ',
            duration: 1350,
            details: '虚构的海边故事',
            director: '周舟',
            studio: { id: STUDIO_ID, name: '北岸工作室' },
            performers: [{
              as: '阿青',
              performer: {
                id: PERFORMER_ID,
                name: '林青',
                gender: 'FEMALE',
                images: [
                  { url: 'https://stash.example.test.evil.test/portrait.jpg' },
                  { url: 'https://stash.example.test/images/portrait.jpg' },
                ],
              },
            }],
            tags: [{ id: TAG_ID, name: ' 海边 ', description: ' 海岸边的故事。 ' }],
            urls: [{ url: 'https://film.example.test/film', site: { name: '北岸影业' } }],
            images: [{ url: 'https://stash.example.test/images/frame.jpg' }],
          },
        ]],
      },
    }))

    const client = createStashDBClient(config, transport)
    const result = await client.findMovieByOshash(HASH, new AbortController().signal)
    expect(result).toEqual({
      provider: { id: 'StashDB', name: 'StashDB', baseUrl: 'https://stash.example.test', detailUrl: `https://stash.example.test/scenes/${SCENE_ID}` },
      sources: ['StashDB'],
      movie: {
        kind: 'movie',
        uniqueIds: [{ type: 'stashdb', value: SCENE_ID, default: true }],
        code: 'STUDIO-001',
        title: '海边的一天',
        premiered: '2025-03-08',
        productionDate: '2024-02',
        year: '2025',
        runtime: 23,
        plot: '虚构的海边故事',
        directors: [{ name: '周舟' }],
        studios: [{ name: '北岸工作室', url: `https://stash.example.test/studios/${STUDIO_ID}` }],
        actors: [{
          name: '阿青',
          url: `https://stash.example.test/performers/${PERFORMER_ID}`,
          thumb: 'https://stash.example.test/images/portrait.jpg',
          sex: 1,
        }],
        tags: [{ name: '海边', url: `https://stash.example.test/tags/${TAG_ID}`, description: '海岸边的故事。' }],
        links: [{ name: '北岸影业', url: 'https://film.example.test/film' }],
        art: { fanart: [{ url: 'https://stash.example.test/images/frame.jpg' }] },
      },
    })
  })

  it('disambiguates code matches by fingerprint duration and appends fallback jav uniqueId', async () => {
    const first = { ...SCENE, code: 'SEA-123', duration: 1213 }
    const second = { ...SCENE, id: OTHER_SCENE_ID, title: '海边【sea00123】', fingerprints: [{ duration: 1201 }] }
    const transport = vi.fn().mockResolvedValueOnce(Response.json({
      data: { queryScenes: { scenes: [first] }, byTitle: { scenes: [second] } },
    }))
    const client = createStashDBClient(config, transport)
    const result = await client.findMovieByCode('sea-123', new AbortController().signal, 1200)
    expect(result?.movie).toMatchObject({
      title: second.title,
      code: undefined,
      uniqueIds: [{ value: OTHER_SCENE_ID }, { type: 'jav', value: 'SEA-123' }],
    })
  })

  it('throws rate_limited ScraperError with clamped retryAt on HTTP 429 + Retry-After', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const transport = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '45' } }))
      .mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '2' } }))

    const client = createStashDBClient(config, transport)

    await expect(client.findMovieByCode('SEA-123', new AbortController().signal)).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 45_000
    ))

    // 过短 Retry-After (2s) 夹紧至 StashDB minClamp (10s)
    await expect(client.findMovieByCode('SEA-123', new AbortController().signal)).rejects.toSatisfy((error: unknown) => (
      isScraperError(error, 'rate_limited')
      && error.httpStatus === 429
      && error.retryAt === Date.now() + 10_000
    ))
  })
})
