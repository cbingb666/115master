import type { ManualOverride, MediaBinding } from '@115master/media-library'
import type { ScrapeOutcome } from '@115master/movie-source'
import { createFileUid, createMemoryFileIndexStore, createSourceId } from '@115master/file-index'
import { buildMediaRecordFromResult, buildMediaVersionGroup } from '@115master/media-library'
import { createDefaultCategorySourceOrders } from '@115master/movie-source'
import { describe, expect, it, vi } from 'vitest'
import { refreshFilmRecord } from '../filmRefresh'

const sourceId = createSourceId('115', 'example')
const binding: MediaBinding = {
  sourceId,
  fileUid: createFileUid(sourceId, '1'),
  fileSnapshot: { name: 'Series.S02E01.mkv', parentNativeId: '100', sizeBytes: 100, modifiedAtMs: 1 },
  parsedIdentity: { category: 'tv_episode', qualityTags: [], confidence: 'high', season: 2, episode: 1 },
  qualityTags: [],
  presence: 'present',
  status: 'matched',
  season: 2,
  episode: 1,
  retryCount: 0,
  policyVersion: 1,
  updatedAtMs: 1,
}
const nfo = { id: 'NFO', name: 'NFO' } as const
const online = { id: 'TMDB', name: 'TMDB', detailUrl: 'https://www.themoviedb.org/tv/900001' } as const
const artwork = { id: 'Douban', detailUrl: 'https://movie.douban.com/subject/900000001/' } as const
const previous = buildMediaRecordFromResult(binding, {
  movie: {
    title: '旧标题',
    plot: '手改简介',
    year: '2025',
    ratings: [{ name: '手工评分', value: 7.4, max: 10 }],
    uniqueIds: [{ type: 'tmdb', value: '900001' }],
    art: { poster: { url: 'https://example.test/old.jpg' } },
  },
  provider: nfo,
  sources: ['NFO', 'Douban'],
  fieldSources: { title: nfo, plot: nfo, year: nfo, poster: artwork, primaryRating: nfo },
}, 1)
binding.mediaKey = previous.mediaKey

function setup(outcome: ScrapeOutcome, override?: ManualOverride, signal = new AbortController().signal) {
  const commit = vi.fn<Parameters<typeof refreshFilmRecord>[0]['store']['commitRecordRefresh']>().mockResolvedValue(true)
  const scrapeOne = vi.fn().mockResolvedValue(outcome)
  const run = () => refreshFilmRecord({
    signal,
    sourceId,
    mediaKey: previous.mediaKey,
    policy: { version: 1, nfoEnabled: false, enabledSources: ['TMDB'], categoryOrders: createDefaultCategorySourceOrders() },
    index: createMemoryFileIndexStore(),
    scraper: { scrapeOne },
    capabilities: {},
    store: {
      getVersionGroups: async () => [buildMediaVersionGroup(previous.mediaKey, [binding], previous)],
      getBinding: async () => binding,
      getOverrides: async () => override ? new Map([[binding.fileUid, override]]) : new Map(),
      commitRecordRefresh: commit,
    },
  })
  return { run, scrapeOne, commit }
}

const matched = {
  status: 'matched',
  matchedSource: 'TMDB',
  elapsedMs: 1,
  result: {
    provider: online,
    sources: ['TMDB'],
    movie: { title: '网上标题', plot: '网上简介', actors: [{ name: '新演员' }], ratings: [{ name: 'TMDB', value: 8.6, max: 10 }] },
  },
} as const satisfies ScrapeOutcome

describe('refreshFilmRecord', () => {
  it('queries the corrected series identity and only replaces fields with usable values', async () => {
    const custom = { mode: 'custom_query', customTitle: '手改搜索标题', customYear: 2024, lockedAtMs: 1 } as const
    const { run, scrapeOne, commit } = setup(matched, custom)
    const result = await run()
    expect(scrapeOne).toHaveBeenCalledWith(expect.objectContaining({
      refresh: true,
      priority: 0,
      input: expect.objectContaining({
        identity: expect.objectContaining({
          tmdb: { id: 900001, mediaType: 'tv' },
          parsed: expect.objectContaining({ category: 'tv_episode', season: 2, title: '手改搜索标题', year: 2024 }),
        }),
      }),
    }))
    expect(result).toMatchObject({
      status: 'updated',
      record: {
        title: previous.title,
        plot: previous.plot,
        year: previous.year,
        poster: previous.poster,
        primaryRating: 7.4,
        primaryRatingSource: '手工评分',
        actorNames: ['新演员'],
        fieldSources: expect.arrayContaining([
          expect.objectContaining({ id: 'NFO', fields: expect.arrayContaining(['plot', 'title', 'year']) }),
          { ...artwork, fields: ['poster'] },
          { id: online.id, detailUrl: online.detailUrl, fields: ['actors'] },
        ]),
      },
    })
    expect(commit).toHaveBeenCalledWith(previous, binding, custom, expect.any(Object), true, expect.any(AbortSignal))
  })

  it('keeps old data when no source matches or the transaction fails', async () => {
    const missing = setup({ status: 'unmatched', failureReason: '未找到影片', elapsedMs: 1 })
    expect(await missing.run()).toEqual({ status: 'unavailable', message: '未找到影片' })
    expect(missing.commit).not.toHaveBeenCalled()
    const failed = setup(matched)
    failed.commit.mockRejectedValueOnce(new DOMException('Disk full', 'QuotaExceededError'))
    expect(await failed.run()).toEqual({ status: 'unavailable', message: '保存影片资料失败' })
    failed.commit.mockResolvedValueOnce(false)
    expect(await failed.run()).toEqual({ status: 'unavailable', message: '影片资料或文件关联在刷新期间已变更' })
  })

  it('never saves a response received after leaving the film', async () => {
    const controller = new AbortController()
    const { run, scrapeOne, commit } = setup(matched, undefined, controller.signal)
    scrapeOne.mockImplementationOnce(async () => {
      controller.abort()
      return matched
    })
    await expect(run()).rejects.toMatchObject({ name: 'AbortError' })
    expect(commit).not.toHaveBeenCalled()
  })
})
