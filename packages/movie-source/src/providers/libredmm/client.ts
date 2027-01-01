import type { LibreDmmWorkReference, Rating } from '../../model/nfo.ts'
import type { MovieSourceResult, MovieTransport } from '../../model/types.ts'
import type { MovieSourceProvider } from '../types.ts'
import { areMovieCodesEquivalent } from '@115master/movie-code'
import { ScraperError } from '../../model/errors.ts'
import { LIBREDMM_IMAGE_ORIGINS, LIBREDMM_ORIGIN } from '../../registry/index.ts'
import { parseRetryAfter } from '../../service/failure.ts'
import { toProviderHttpError } from '../matching.ts'
import { filterAllowedAssetUrl, javIds, parsePremiered } from '../shared.ts'

export function libreDmmCode(value?: string): string | undefined {
  const parts = /^(\d{0,3}[A-Z]{2,12})[-_ ]?(\d{2,8})$/.exec(value?.normalize('NFKC').trim().toUpperCase() ?? '')
  if (parts)
    return `${parts[1]}-${parts[2]}`
}

export function isLibreDmmCompatibleFile(fileName?: string): boolean {
  return !/(?:^|[^a-z])(?:dvd|blu[ -]?ray|bdremux|bdmv|iso)(?:[^a-z]|$)/i.test(fileName ?? '')
}

function object(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return value as Record<string, unknown>
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function items(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object).filter(item => item !== undefined) : []
}

function names(value: unknown) {
  const entries = items(value).flatMap((item) => {
    const name = text(item.name)
    return name ? [{ name }] : []
  })
  return entries.length ? entries : undefined
}

function review(data: unknown, reference: LibreDmmWorkReference): Rating | undefined {
  const value = object(data)
  if (typeof value?.average !== 'number' || !Number.isFinite(value.average) || value.average < 1 || value.average > 5
    || typeof value.count !== 'number' || !Number.isSafeInteger(value.count) || value.count <= 0) {
    return
  }
  return { name: 'FANZA', value: value.average, max: 5, votes: value.count, default: true, libreDmm: reference }
}

function digitalArtwork(value: unknown, productId: string) {
  const url = filterAllowedAssetUrl(text(value), LIBREDMM_ORIGIN, LIBREDMM_IMAGE_ORIGINS)
  if (url && new URL(url).pathname.startsWith(`/digital/video/${productId}/`))
    return url
}

export function parseLibreDmmMovie(data: unknown, expectedCode: string, fetchedAtMs: number): MovieSourceResult | undefined {
  const movie = object(object(data)?.movie)
  if (!movie)
    throw new ScraperError('invalid_data', 'LibreDMM 返回了未知的资料格式')

  const code = libreDmmCode(text(movie.code))
  const title = text(movie.title)
  const workAnchor = text(movie.work_anchor)
  if (movie.source !== 'fanza' || !code || !title || !areMovieCodesEquivalent(code, expectedCode)
    || !areMovieCodesEquivalent(text(movie.base_code), code)
    || !workAnchor || !/^\d{1,20}$/.test(workAnchor)
    || !Array.isArray(movie.other_works) || movie.other_works.length || !Array.isArray(movie.products)) {
    return
  }
  const products = items(movie.products)
  const digital = products.filter(product => product.service === 'digital' && product.floor === 'videoa')
  const product = digital[0]
  const productId = text(product?.content_id)
  if (products.length !== movie.products.length || products.filter(item => item.preferred === true).length !== 1
    || digital.length !== 1 || product?.preferred !== true || !productId || !/^[a-z0-9]{3,40}$/.test(productId)) {
    return
  }

  const detailUrl = `${LIBREDMM_ORIGIN}/movies/${code}`
  const workId = `${code}~${workAnchor}`
  if (movie.pseudo_code !== undefined && movie.pseudo_code !== workId)
    return
  const canonicalProductUrl = `https://video.dmm.co.jp/av/content/?id=${productId}`
  const productUrl = product.url === canonicalProductUrl ? canonicalProductUrl : undefined
  const reference: LibreDmmWorkReference = {
    code,
    workId,
    productId,
    productService: 'digital/videoa',
    detailUrl,
    fetchedAtMs,
    ...(productUrl ? { productUrl } : {}),
  }
  const rating = review(movie.review, reference)
  const cover = object(movie.cover)
  const landscape = digitalArtwork(cover?.url, productId)
  const poster = digitalArtwork(cover?.thumb_url, productId)
  const previews = Array.isArray(movie.sample_images_small) ? movie.sample_images_small : []
  const fanart = Array.isArray(movie.sample_images)
    ? movie.sample_images.flatMap((image: unknown, index: number) => {
        const url = digitalArtwork(image, productId)
        const preview = digitalArtwork(previews[index], productId)
        return url ? [{ url, ...(preview ? { preview } : {}) }] : []
      })
    : []
  const actors = items(movie.actresses).flatMap((person) => {
    const name = text(person.name)
    const thumb = filterAllowedAssetUrl(text(person.image_url), LIBREDMM_ORIGIN, LIBREDMM_IMAGE_ORIGINS, true)
    return name ? [{ name, ...(thumb ? { thumb } : {}) }] : []
  })
  const premiered = parsePremiered(text(product.release_date))
  const runtime = movie.runtime_minutes
  const publishers = names(movie.labels)
  return {
    provider: { id: 'LibreDMM', name: 'LibreDMM', baseUrl: LIBREDMM_ORIGIN, detailUrl },
    sources: ['LibreDMM'],
    movie: {
      uniqueIds: [...javIds(code) ?? [], { type: 'libredmm', value: workId }, { type: 'fanza', value: productId }],
      title,
      plot: text(movie.description),
      premiered,
      year: premiered?.slice(0, 4),
      runtime: typeof runtime === 'number' && Number.isSafeInteger(runtime) && runtime > 0 ? runtime : undefined,
      actors: actors.length ? actors : undefined,
      directors: names(movie.directors),
      studios: names(movie.makers),
      sets: names(movie.series),
      genres: names(movie.genres),
      art: {
        poster: poster ? { url: poster } : undefined,
        landscape: landscape ? { url: landscape } : undefined,
        fanart: fanart.length ? fanart : undefined,
      },
      ratings: rating ? [rating] : undefined,
      links: productUrl ? [{ name: 'FANZA', url: productUrl }] : undefined,
    },
    extra: { ...(publishers ? { publishers } : {}), libreDmm: reference },
  }
}

export function createLibreDmmClient(transport: MovieTransport): MovieSourceProvider & { testConnection: (signal: AbortSignal) => Promise<boolean> } {
  const provider: MovieSourceProvider = {
    id: 'LibreDMM',
    baseUrl: LIBREDMM_ORIGIN,
    async lookup(query, { signal }) {
      const code = libreDmmCode(query.code)
      if (!code)
        return
      const url = `${LIBREDMM_ORIGIN}/api/v1/movies/${encodeURIComponent(code)}`
      const response = await transport(url, {
        method: 'GET',
        signal,
        credentials: 'omit',
        redirect: 'manual',
        cache: 'no-cache',
        headers: { Accept: 'application/json' },
      })
      if ((response.url && response.url !== url) || (response.status >= 300 && response.status < 400))
        throw new ScraperError('challenge', 'LibreDMM 需要验证或发生重定向', { kind: 'verification' })
      if (response.status === 404)
        return
      if (!response.ok) {
        const error = toProviderHttpError('LibreDMM', response, { sourceId: 'LibreDMM', challengeStatuses: [401, 403, 405, 418] })
        const retry = response.headers.get('retry-after')
        const retryAt = retry ? parseRetryAfter(retry) : error.retryAt
        throw new ScraperError(error.code, error.message, { httpStatus: error.httpStatus, kind: error.kind, reason: error.reason, retryAt })
      }
      if (!/^(?:application\/json|[^;]+\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''))
        throw new ScraperError('challenge', 'LibreDMM 返回了非 JSON 页面', { kind: 'verification' })
      let payload: unknown
      try {
        payload = await response.json()
      }
      catch {
        throw new ScraperError('invalid_data', 'LibreDMM JSON 格式无效')
      }
      signal.throwIfAborted()
      return parseLibreDmmMovie(payload, code, Date.now())
    },
  }
  return {
    ...provider,
    testConnection: async signal => Boolean(await provider.lookup({ code: 'SSIS-001' }, { signal })),
  }
}
