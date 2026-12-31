import type { FileIndexReader, SourceId } from '@115master/file-index'
import type { FileCapabilitiesPort, ManualOverride, MediaBinding, MediaKey, MediaRecordField, MediaRecordRow } from '@115master/media-library'
import type { IdbMediaLibraryStore } from '@115master/media-library/idb'
import type { MovieSourceResult, ScrapeInput, ScrapePolicy, ScraperEngine } from '@115master/movie-source'
import { buildMediaRecordFromResult, findMatchingSidecarNfo, groupFieldSources, recordFieldOwners } from '@115master/media-library'
import { MAX_NFO_BYTES } from '@115master/movie-source'
import { isEqual } from 'lodash'

const RECORD_CATEGORIES = { movie: 'movie', tv: 'tv_episode', anime: 'anime', jav: 'jav_code' } as const

function refreshInput(record: MediaRecordRow, binding: MediaBinding, override?: ManualOverride): ScrapeInput {
  const custom = override?.mode === 'custom_query' ? override : undefined
  const ids = { ...record.ids, ...custom?.externalIds }
  const { douban, imdb, tmdb } = ids
  const category = RECORD_CATEGORIES[record.mediaType]
  const episodic = record.mediaType === 'tv' || (record.mediaType === 'anime' && (binding.season !== undefined || binding.episode !== undefined))
  const code = category === 'jav_code' ? ids.javCode ?? binding.parsedIdentity.javCode : undefined
  const tmdbId = Number(tmdb)
  return {
    fileName: binding.fileSnapshot.name,
    durationSec: binding.derived?.stream?.info.durationSec ?? record.durationSec,
    ...(record.mediaType === 'anime' && ids.bangumi ? { animeIds: { bangumi: ids.bangumi } } : {}),
    identity: {
      filename: binding.fileSnapshot.name,
      cleanFilename: binding.fileSnapshot.name,
      code,
      codeAmbiguous: false,
      tmdbIds: tmdb ? [tmdb] : [],
      isEpisodic: episodic,
      ...(tmdbId > 0 && category !== 'jav_code' ? { tmdb: { id: tmdbId, mediaType: episodic ? 'tv' : 'movie' } } : {}),
      parsed: {
        category,
        javCode: code,
        title: custom?.customTitle?.trim() || record.title,
        altTitle: record.originalTitle ?? binding.parsedIdentity.altTitle,
        year: custom?.customYear ?? record.year ?? binding.parsedIdentity.year,
        season: episodic ? binding.season : undefined,
        explicitIds: { douban, imdb, tmdb },
        confidence: 'high',
        qualityTags: binding.qualityTags,
      },
    },
  }
}

function mergeRefreshedRecord(previous: MediaRecordRow, binding: MediaBinding, override: ManualOverride | undefined, result: MovieSourceResult, now: number) {
  const next = buildMediaRecordFromResult({
    fileUid: binding.fileUid,
    fileName: binding.fileSnapshot.name,
    parsedIdentity: { ...binding.parsedIdentity, category: RECORD_CATEGORIES[previous.mediaType], title: undefined, altTitle: undefined, year: undefined },
    dedupeQueryKey: previous.dedupeQueryKey,
  }, result, now, previous)
  next.ids = { ...next.ids, ...previous.ids }
  next.dedupeQueryKey = previous.dedupeQueryKey

  const owners = recordFieldOwners(next)
  const previousOwners = recordFieldOwners(previous)
  const custom = override?.mode === 'custom_query' ? override : undefined
  const keepOwner = (field: MediaRecordField) => {
    const prior = previousOwners.get(field)?.id ?? (previous.fieldSources?.length ? undefined : previous.sources[0])
    return prior === 'Manual' || (prior === 'NFO' && owners.get(field)?.id !== 'NFO')
  }
  const restoreOwnership = (field: MediaRecordField) => owners.set(field, previousOwners.get(field))
  const keptRating = keepOwner('primaryRating') ? previous.primaryRating : undefined
  for (const field of ['title', 'originalTitle', 'year', 'releaseDate', 'durationSec', 'plot', 'directors', 'actors', 'studio', 'seriesName', 'primaryRating', 'poster', 'backdrop', 'stills'] as const) {
    const manuallySet = (field === 'title' && custom?.customTitle?.trim()) || (field === 'year' && custom?.customYear !== undefined)
    const prior = previous[field]
    if (prior === undefined || (Array.isArray(prior) && !prior.length) || (!manuallySet && !keepOwner(field)))
      continue
    Object.assign(next, { [field]: prior })
    restoreOwnership(field)
    if (field === 'actors')
      next.actorNames = previous.actorNames
    if (field === 'seriesName') {
      next.seriesKey = previous.seriesKey
      next.collection = previous.collection
    }
    if (field === 'studio')
      next.publisher = previous.publisher
    if (field === 'primaryRating') {
      if (previous.primaryRatingSource)
        next.primaryRatingSource = previous.primaryRatingSource
      else
        delete next.primaryRatingSource
    }
  }
  if (previous.ids.javCode)
    restoreOwnership('javCode')
  for (const field of ['genres', 'tags'] as const) {
    const prior = new Map(previous[field].map((value, index) => [value, previousOwners.get(`${field}:${index}`)]))
    for (const [index, value] of next[field].entries()) {
      const key = `${field}:${index}` as const
      const source = prior.get(value)
      if (source?.id === 'NFO' && owners.get(key)?.id !== 'NFO')
        owners.set(key, source)
    }
  }
  const ratings = new Map(next.ratings.map(rating => [rating.source.toLowerCase(), rating]))
  for (const rating of previous.ratings) {
    const key = rating.source.toLowerCase()
    if (!ratings.has(key) || (keptRating !== undefined && Math.round(rating.score * 100 / rating.max) / 10 === keptRating))
      ratings.set(key, rating)
  }
  next.ratings = [...ratings.values()]
  const sources = groupFieldSources(owners)
  next.fieldSources = sources.length ? sources : previous.fieldSources

  const comparable = { ...next, updatedAtMs: previous.updatedAtMs }
  const changed = !isEqual(comparable, { ...previous, dedupeQueryKey: previous.dedupeQueryKey, fieldSources: previous.fieldSources })
  const record = changed ? next : previous
  return { changed, record: { ...record, refreshedAtMs: now } }
}

type FilmRefreshResult = { status: 'updated' | 'unchanged', record: MediaRecordRow } | { status: 'unavailable' | 'busy', message: string }

interface FilmRefreshOptions {
  store: Pick<IdbMediaLibraryStore, 'getVersionGroups' | 'getBinding' | 'getOverrides' | 'commitRecordRefresh'>
  index: FileIndexReader
  scraper: Pick<ScraperEngine, 'scrapeOne'>
  capabilities: FileCapabilitiesPort
  policy: ScrapePolicy
  sourceId: SourceId
  mediaKey: MediaKey
  preferredFileUid?: string
  signal: AbortSignal
}

export async function refreshFilmRecord(options: FilmRefreshOptions): Promise<FilmRefreshResult> {
  const { store, index, scraper, capabilities, sourceId, mediaKey, policy, signal } = options
  const [group] = await store.getVersionGroups(sourceId, [mediaKey])
  const previous = group?.record
  if (!previous)
    return { status: 'unavailable', message: '这部影片已移出影库' }
  const overrides = await store.getOverrides(group.versions.map(version => version.fileUid))
  const candidates = group.versions.filter(version => overrides.get(version.fileUid)?.mode !== 'ignored')
  const target = candidates.find(version => version.fileUid === options.preferredFileUid && overrides.get(version.fileUid)?.mode === 'custom_query')
    ?? candidates.find(version => overrides.get(version.fileUid)?.mode === 'custom_query')
    ?? candidates.find(version => version.fileUid === options.preferredFileUid)
    ?? candidates[0]
  const binding = target && await store.getBinding(target.fileUid)
  if (binding?.status !== 'matched' || binding.presence !== 'present' || binding.mediaKey !== mediaKey)
    return { status: 'unavailable', message: '暂时找不到这部影片的关联文件' }

  const override = overrides.get(binding.fileUid)
  const input = refreshInput(previous, binding, override)
  const sidecar = capabilities.sidecar
  if (policy.nfoEnabled && sidecar) {
    input.loadLocalNfo = async (active, helpers) => {
      const nfo = await findMatchingSidecarNfo(index, {
        fileUid: binding.fileUid,
        sourceId,
        fileName: binding.fileSnapshot.name,
        parentNativeId: binding.fileSnapshot.parentNativeId,
      })
      if (!nfo)
        return null
      const bytes = await sidecar.readBytes(nfo, MAX_NFO_BYTES, active)
      return bytes ? (await helpers.decodeNfoDocument(bytes)).movie ?? null : null
    }
  }
  const hash = binding.derived?.oshash
  if (previous.mediaType === 'jav' && !input.identity.code && hash
    && hash.sizeBytes === binding.fileSnapshot.sizeBytes && hash.modifiedAtMs === binding.fileSnapshot.modifiedAtMs) {
    input.computeOshash = () => Promise.resolve(hash.value)
  }

  signal.throwIfAborted()
  const outcome = await scraper.scrapeOne({ input, policy, priority: 0, signal, refresh: true })
  signal.throwIfAborted()
  if (outcome.status !== 'matched')
    return { status: 'unavailable', message: outcome.failureReason ?? '来源未返回有效匹配' }

  const { changed, record } = mergeRefreshedRecord(previous, binding, override, outcome.result, Date.now())
  let saved: boolean
  try {
    saved = await store.commitRecordRefresh(previous, binding, override, record, changed, signal)
  }
  catch {
    signal.throwIfAborted()
    return { status: 'unavailable', message: '保存影片资料失败' }
  }
  return saved
    ? { status: changed ? 'updated' : 'unchanged', record }
    : { status: 'unavailable', message: '影片资料或文件关联在刷新期间已变更' }
}
