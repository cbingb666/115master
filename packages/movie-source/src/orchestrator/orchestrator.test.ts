import type { MovieSourceResult } from '../model/types.ts'
import type { BatchMergeState } from './batchMerge.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ScraperError } from '../model/errors.ts'
import { getPrimaryRating } from '../model/nfo.ts'
import { extractOnlineArtworkHandles, resolveBatchMerge } from './batchMerge.ts'
import { createOriginChallengeGuard } from './challengeGuard.ts'
import { mergeMovieSourceResults, mergeNfoMovie } from './merge.ts'
import { lookupByCodeOrOshash, lookupWithCacheFallback } from './single.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('orchestrator', () => {
  it('keeps the actual winner for local and remote fields, including a remote default rating', () => {
    const merged = mergeMovieSourceResults({
      provider: { id: 'NFO', name: 'NFO' },
      sources: ['NFO'],
      movie: { title: '本地', ratings: [{ name: 'IMDb', value: 7, max: 10 }] },
    }, {
      provider: { id: 'JavDB', name: 'JavDB', detailUrl: 'https://javdb.com/v/demo' },
      sources: ['JavDB'],
      movie: {
        title: '线上',
        plot: '简介',
        ratings: [{ name: '其他', value: 9, max: 10, default: true }],
        art: { landscape: { url: 'https://example.test/image.jpg' } },
      },
    })
    const remote = { id: 'JavDB', detailUrl: 'https://javdb.com/v/demo' }
    expect(merged?.fieldSources).toEqual({ title: { id: 'NFO' }, plot: remote, landscape: remote, primaryRating: remote })
  })

  it('merges local NFO and remote NfoMovie field-by-field while preserving all NFO fields', () => {
    const merged = mergeNfoMovie(
      {
        kind: 'movie',
        title: '本地标题',
        uniqueIds: [{ type: 'imdb', value: 'tt001', default: true }],
        ratings: [{ name: 'NFO', value: 5, max: 5 }],
        studios: [{ name: '本地片商' }],
      },
      {
        kind: 'movie',
        title: '线上标题',
        premiered: '2025-05-01',
        year: '2025',
        plot: '线上简介',
        directors: [{ name: '线上导演' }],
        actors: [{ name: '演员甲' }],
        genres: [{ name: '剧情' }],
        tags: [{ name: '海岸' }],
        uniqueIds: [{ type: 'jav', value: 'ABC-123', default: true }],
        ratings: [{ name: 'JavBus', value: 4.3, max: 5 }],
      },
    )

    expect(merged).toMatchObject({
      title: '本地标题',
      premiered: '2025-05-01',
      year: '2025',
      plot: '线上简介',
      directors: [{ name: '线上导演' }],
      studios: [{ name: '本地片商' }],
      actors: [{ name: '演员甲' }],
      genres: [{ name: '剧情' }],
      tags: [{ name: '海岸' }],
      uniqueIds: [
        { type: 'imdb', value: 'tt001', default: true },
        { type: 'jav', value: 'ABC-123', default: false },
      ],
    })
    expect(getPrimaryRating(merged)).toEqual({ name: 'JavBus', value: 4.3, max: 5 })
  })

  it('single lookup tries code first, falls back to OSHASH only on empty match, never on error', async () => {
    const loadOshash = vi.fn().mockResolvedValue('0123456789abcdef')
    const findByCode = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('auth failed'))
    const findByOshash = vi.fn().mockResolvedValue({
      movie: { title: '指纹命中' },
      provider: { id: 'StashDB', name: 'StashDB' },
      sources: ['StashDB'],
    })
    const signal = new AbortController().signal

    const first = await lookupByCodeOrOshash({ avNumber: 'ABC-123', duration: 1200, signal, findByCode, findByOshash, loadOshash })
    expect(first?.movie.title).toBe('指纹命中')
    expect(loadOshash).toHaveBeenCalledOnce()

    await expect(lookupByCodeOrOshash({ avNumber: 'ABC-123', signal, findByCode, findByOshash, loadOshash })).rejects.toThrow('auth failed')
    expect(loadOshash).toHaveBeenCalledOnce()
  })

  it('cache fallback checks all provider caches before falling back on not_found', async () => {
    const hit: MovieSourceResult = { movie: { title: '命中' }, provider: { id: 'JavBus', name: 'JavBus' }, sources: ['JavBus'] }
    const p1 = {
      id: 'JavDB' as const,
      baseUrl: 'https://javdb.com',
      getCached: vi.fn().mockResolvedValue(undefined),
      lookup: vi.fn().mockRejectedValue(new ScraperError('not_found')),
    }
    const p2 = {
      id: 'JavBus' as const,
      baseUrl: 'https://www.javbus.com',
      getCached: vi.fn().mockResolvedValue(undefined),
      lookup: vi.fn().mockResolvedValue(hit),
    }
    expect(await lookupWithCacheFallback([p1, p2], { avNumber: 'ABC-123' })).toEqual(hit)
  })

  it('batchMerge prioritizes local NFO, falls back across JavBus challenge, and keeps merged NfoMovie', async () => {
    const remoteResult: MovieSourceResult = {
      movie: {
        title: '线上标题',
        year: '2025',
        directors: [{ name: '导演甲' }],
        art: {
          landscape: { url: 'https://img.example.test/poster.jpg' },
          fanart: [{ url: 'https://img.example.test/still.jpg' }],
        },
      },
      provider: { id: 'JavDB', name: 'JavDB', baseUrl: 'https://db.example.test' },
      sources: ['JavDB'],
    }

    const artwork = extractOnlineArtworkHandles(remoteResult, {
      source: 'JavDB',
      origin: 'https://db.example.test',
      allowedImageOrigins: ['https://img.example.test'],
      createHandle: (role, id, url, actor) => ({ id: `JavDB:${id}`, role, url, actor, source: 'JavDB', online: true }),
    })

    const state: BatchMergeState<unknown> = { stage: 'NFO', online: new Map() }
    const resolved = await resolveBatchMerge({
      filename: 'ABC-123.mp4',
      enableNfo: true,
      enableOnline: true,
      signal: new AbortController().signal,
      state,
      loadLocal: async () => ({
        result: { movie: { title: '本地标题', studios: [{ name: '本地片商' }] }, provider: { id: 'NFO', name: 'NFO' }, sources: ['NFO'] },
        stills: [],
        portraits: [],
      }),
      sites: [
        {
          id: 'JavBus',
          resolve: async () => {
            throw new ScraperError('challenge', '验证', { kind: 'verification' })
          },
        },
        {
          id: 'JavDB',
          resolve: async () => ({
            result: { ...remoteResult, artwork },
            poster: artwork.poster,
            stills: artwork.stills,
            portraits: artwork.portraits,
          }),
        },
      ],
    }, {})

    expect(resolved.result?.sources).toEqual(['NFO', 'JavDB'])
    expect(resolved.result?.movie).toMatchObject({
      title: '本地标题',
      year: '2025',
      studios: [{ name: '本地片商' }],
      directors: [{ name: '导演甲' }],
    })
    expect(resolved.stills.map(item => item.id)).toEqual(['JavDB:https://img.example.test/still.jpg'])
  })

  it('challengeGuard gates concurrent JavBus requests per origin', async () => {
    vi.useFakeTimers()
    const guard = createOriginChallengeGuard()
    const origin = 'https://bus.example.test'
    let release!: () => void
    const firstRun = vi.fn(() => new Promise<string>((resolve) => {
      release = () => {
        guard.markAllowed(origin)
        resolve('ok')
      }
    }))
    const secondRun = vi.fn(async () => 'second')
    const p1 = guard.run('JavBus', origin, {}, firstRun)
    const p2 = guard.run('JavBus', origin, {}, secondRun)
    expect(firstRun).toHaveBeenCalledOnce()
    expect(secondRun).not.toHaveBeenCalled()
    release()
    expect(await Promise.all([p1, p2])).toEqual(['ok', 'second'])
  })
})
