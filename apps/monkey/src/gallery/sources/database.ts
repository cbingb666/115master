import type { IRequest } from '@115master/shared'
import type { GallerySite } from '../preferences'
import type { SourceIO } from './io'
import type { Artwork, SourceContext } from './types'
import type { TmdbQuery } from '@/utils/tmdbQuery'
import { readThePornDB } from '@/preferences/thePornDB'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { createStashDBClient } from '@/utils/stashDB'
import { createThePornDBApi } from '@/utils/thePornDBApi'
import { findTmdbMovie } from '@/utils/tmdb'
import { userSettings } from '@/utils/userSettings'
import { galleryPortraitLimit, SourceError } from './types'

const limit = 1024 * 1024

export async function databaseSource(site: GallerySite, query: string | TmdbQuery, duration: number | undefined, ctx: SourceContext, io: SourceIO): Promise<Artwork> {
  /** 客户端将网络错误归一为连接失败。保留本次读取的状态，便于报告限流、超时等可确认原因。 */
  let failure: unknown
  const send: IRequest['request'] = async (url, options) => {
    if (new URL(url).origin !== site.origin)
      throw new SourceError('unavailable', undefined, '请求地址与已授权来源不一致')
    try {
      const bytes = await io.request(ctx, {
        url,
        online: true,
        kind: 'metadata',
        limit,
        send: signal => GMRequestInstance.request(url, {
          ...options,
          signal,
          maxResponseBytes: limit,
          responseType: 'arraybuffer',
        }),
      })
      return new Response(bytes)
    }
    catch (error) {
      if ((site.name === 'ThePornDB' || site.name === 'TMDB') && error instanceof Error && 'status' in error && error.status === 404)
        return new Response(null, { status: 404 })
      failure = error
      throw error
    }
  }

  function client() {
    if (site.name === 'StashDB') {
      const config = userSettings.value.stashDB
      if (config.apiKey && site.origin.startsWith('https://') && new URL(config.endpoint).origin === site.origin)
        return createStashDBClient(config, send)
    }
    else if (site.name === 'ThePornDB') {
      const config = readThePornDB()
      if (config?.apiKey)
        return createThePornDBApi(config.apiKey, send)
    }
    throw new SourceError('unavailable', undefined, '请在「影片外部源」检查配置并重新启用此来源')
  }

  const lookup = typeof query === 'string'
    ? client().findMovieByCode(query, ctx.signal, duration)
    : site.configId && findTmdbMovie(query, site.configId, ctx.signal, send)
  if (!lookup)
    return { stills: [] }
  const data = await lookup.catch(() => {
    ctx.signal.throwIfAborted()
    throw failure ?? new SourceError('unavailable', undefined, '未能解析返回的资料，请检查「影片外部源」中的配置')
  })
  if (!data)
    return { stills: [] }

  function image(raw: string | undefined, kind: 'poster' | 'still') {
    if (!raw || !URL.canParse(raw))
      return
    const url = new URL(raw)
    if (url.protocol !== 'https:' || !site.images.includes(url.origin) || url.username || url.password || url.search || url.hash)
      return
    return io.image(site.name, url.href, kind, url.href)
  }
  const poster = image(data.art?.poster?.url, 'poster')
  return {
    movie: {
      source: site.name,
      title: data.title,
      year: data.year,
      plot: data.plot,
      rating: data.ratings?.[0],
      genres: (data.genres ?? data.tags)?.map(tag => tag.name),
      actors: data.actors?.map((actor, index) => ({
        name: actor.name,
        portrait: index < galleryPortraitLimit ? image(actor.thumb, 'poster') : undefined,
      })),
    },
    poster,
    stills: (data.art?.fanart ?? []).flatMap(({ url }) => {
      const still = image(url, 'still')
      return still && still.id !== poster?.id ? [still] : []
    }),
  }
}
