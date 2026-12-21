import type { NfoMovie } from '../model/nfo.ts'
import type { NfoArtworkMatch, NfoDirectoryFile } from './artwork.ts'

const kinds = { movie: '电影', tvshow: '剧集', episodedetails: '单集' } as const
const streamLabels = { video: '视频', audio: '音频', subtitle: '字幕' } as const

export function getNfoDetails<TFile extends NfoDirectoryFile = NfoDirectoryFile>(
  movie: NfoMovie,
  artwork: NfoArtworkMatch<TFile>[] = [],
) {
  const names = (items: NfoMovie['directors']) => items?.map(item => item.name).join('、')
  const title = movie.title ?? movie.originalTitle ?? movie.sortTitle
  const kind = movie.kind && kinds[movie.kind]
  const originalTitle = movie.originalTitle !== title ? movie.originalTitle : undefined
  const summary = movie.plot ?? movie.outline
  const episode = movie.kind === 'episodedetails'
    ? [movie.showTitle, movie.season !== undefined && `第 ${movie.season} 季`, movie.episode !== undefined && `第 ${movie.episode} 集`].filter(Boolean).join(' · ')
    : undefined
  const meta = [movie.premiered ?? movie.year, names(movie.genres), movie.runtime && `${movie.runtime} 分钟`].filter(Boolean).join(' · ')
  const ratings = movie.ratings?.map(rating => [rating.name, `${rating.value} / ${rating.max}`].filter(Boolean).join(' ')).join(' · ')
  const ids = movie.uniqueIds?.map(id => id.type ? `${id.value}（${id.type}）` : id.value).join('、')
  const rows: [string, string | undefined][] = [
    ['编号', ids],
    ['片商编号', movie.code],
    ['制作日期', movie.productionDate],
    ['导演', names(movie.directors)],
    ['编剧', names(movie.writers)],
    ['演员', movie.actors?.map(actor => actor.role ? `${actor.name}（${actor.role}）` : actor.name).join('、')],
    ['地区', movie.countries?.join('、')],
    ['片商', names(movie.studios)],
    ['系列', names(movie.sets)],
    ['标签', names(movie.tags)],
    ['分级', movie.mpaa],
    ['个人评分', movie.userRating?.toString()],
  ]
  const streams: [string, string][] = []
  for (const stream of movie.streams ?? []) {
    const resolution = stream.width && stream.height && `${stream.width} × ${stream.height}`
    const channels = stream.channels && `${stream.channels} 声道`
    streams.push([streamLabels[stream.type], [stream.codec, resolution, stream.language, channels].filter(Boolean).join(' · ')])
  }
  const fields = [...rows, ...streams].filter((entry): entry is [string, string] => Boolean(entry[1]))
  if (title || summary || episode || meta || ratings || movie.tagline || fields.length || movie.links?.length || artwork.length || movie.art?.fanart?.length)
    return { title, kind, originalTitle, summary, episode, meta, ratings, ids, streams, rows: fields, movie, artwork }
  return undefined
}

export type NfoDetailsData<TFile extends NfoDirectoryFile = NfoDirectoryFile> = NonNullable<ReturnType<typeof getNfoDetails<TFile>>>
