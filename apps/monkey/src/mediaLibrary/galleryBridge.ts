import type { MediaRecordRow } from '@115master/media-library'
import type { GalleryImage, GalleryResult, SourceContext } from '@/gallery/sources/types'
import { mediaRecordToNfoMovie } from '@115master/media-library'
import { galleryPortraitLimit } from '@/gallery/sources/types'

interface ImageHandleFactory {
  image: (
    source: string,
    id: string,
    kind: 'poster' | 'still',
    target: string,
    referer?: string,
  ) => GalleryImage
}

function makeDirectImage(source: string, id: string, url: string, referer: string | undefined, io: ImageHandleFactory): GalleryImage {
  // 本地演示 / 同源静态资源直接通过 fetch 加载为 Blob，避开外域限制
  if (typeof location !== 'undefined') {
    try {
      const resolved = new URL(url, location.href)
      if (resolved.origin === location.origin) {
        return {
          id: `${source}:${id}`,
          source,
          online: true,
          async load(ctx: SourceContext) {
            const response = await fetch(resolved.href, { signal: ctx.signal })
            if (!response.ok)
              return null
            return response.blob()
          },
        }
      }
    }
    catch {}
  }
  return io.image(source, id, 'poster', url, referer)
}

/**
 * 将本地影库 `media_records` 直接转换为 Space 长廊可消费的 `GalleryResult`（0 网络元数据请求）。
 */
export function mediaRecordToGalleryResult(
  record: MediaRecordRow,
  io: ImageHandleFactory,
): GalleryResult {
  const movie = mediaRecordToNfoMovie(record)
  const primarySource = record.sources[0] || 'MediaLibrary'
  const poster = record.poster
    ? makeDirectImage(record.poster.source || primarySource, `${record.mediaKey}:poster`, record.poster.url, record.poster.referer, io)
    : undefined

  const stills: GalleryImage[] = record.stills.map((still, index) =>
    makeDirectImage(still.source || primarySource, `${record.mediaKey}:still:${index}`, still.url, still.referer, io))

  const actorsSource = record.fieldSources?.find(origin => origin.fields.includes('actors'))?.id ?? primarySource
  const actorsReferer = record.poster?.source === actorsSource ? record.poster.referer : undefined
  const portraits: GalleryImage[] = []
  const actorPortraits = new Map<string, GalleryImage>()
  for (const actor of record.actors) {
    if (portraits.length >= galleryPortraitLimit)
      break
    if (!actor.avatarUrl || actorPortraits.has(actor.name))
      continue
    const handle = makeDirectImage(actorsSource, `${record.mediaKey}:actor:${actor.name}`, actor.avatarUrl, actorsReferer, io)
    portraits.push(handle)
    actorPortraits.set(actor.name, handle)
  }

  return {
    meta: {
      status: 'ready',
      category: record.mediaType === 'tv' ? 'tv_episode' : record.mediaType === 'jav' ? 'jav_code' : record.mediaType,
      movie,
      source: record.sources.length ? record.sources.join(' · ') : primarySource,
      sources: record.sources.length ? record.sources : [primarySource],
      actorPortraits: actorPortraits.size ? actorPortraits : undefined,
      stills,
    },
    poster,
    stills,
    portraits,
    confirmed: true,
  }
}
