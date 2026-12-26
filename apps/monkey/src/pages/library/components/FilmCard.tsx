import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { defineComponent, withMemo } from 'vue'
import { I, Icon } from '@/icons'
import { filmDisplayTitle, formatRating, remainingMinutes, resolveLibraryPlayback } from '../model'

function revealArtwork(event: Event) {
  const image = event.currentTarget as HTMLImageElement | null
  image?.classList.add('is-loaded')
}

function filmMeta(film: LibraryFilm): string {
  const parts: string[] = []
  if (film.year)
    parts.push(String(film.year))
  if (!film.code && film.categoryLabel)
    parts.push(film.categoryLabel)
  if (film.genres.length)
    parts.push(film.genres.join(' / '))
  return parts.join(' · ')
}

function cardAriaLabel(film: LibraryFilm): string {
  const title = filmDisplayTitle(film)
  const prefix = film.code && title.toUpperCase() !== film.code ? `${film.code} ` : ''
  const details = [filmMeta(film)]
  if (film.rating !== undefined)
    details.push(`${formatRating(film.rating)} 分`)
  const detailText = details.filter(Boolean).join('，')
  return `${prefix}${title}${detailText ? `，${detailText}` : ''}，查看详情`
}

export const FilmPosterCard = defineComponent({
  name: 'FilmPosterCard',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onPlay: { type: Function as PropType<(film: LibraryFilm) => void>, default: undefined },
  },
  setup(props) {
    const memoCache: unknown[] = []

    function open() {
      props.onOpen(props.film)
    }

    function play(event: MouseEvent) {
      event.stopPropagation()
      props.onPlay?.(props.film)
    }

    return () => withMemo(
      [props.film, props.onOpen, props.onPlay],
      () => {
        const film = props.film
        const playback = resolveLibraryPlayback(film)
        const progress = playback?.progress
        return (
          <div class="lib-pcard" data-film={film.mediaKey}>
            <span class="lib-pcard__media">
              <span class="lib-pcard__art">
                {film.posterUrl && (
                  <img
                    key={film.posterUrl}
                    src={film.posterUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onLoad={revealArtwork}
                  />
                )}
                {film.versions.length > 1 && (
                  <span class="lib-pcard__badge">{`${film.versions.length} 个版本`}</span>
                )}
                {film.rating !== undefined && (
                  <span class="lib-pcard__rate" data-pcard-rate="">
                    <b>{formatRating(film.rating)}</b>
                    <span>分</span>
                  </span>
                )}
                {progress && (
                  <span class="lib-pcard__prog" aria-hidden="true">
                    <i style={{ width: `${progress.percent}%` }} />
                  </span>
                )}
              </span>
              <button
                type="button"
                class="lib-card-play"
                data-action="play-film"
                data-film={film.mediaKey}
                aria-label={`播放 ${film.title}`}
                title={playback ? '播放' : '暂无可播放版本'}
                disabled={!playback}
                onClick={play}
              >
                <Icon name={I.PLAY} size="sm" aria-hidden="true" />
              </button>
            </span>
            <span class="lib-pcard__info">
              <span class="lib-pcard__title">
                {film.code && <span class="lib-card-code">{film.code}</span>}
                {film.code ? ' ' : ''}
                {filmDisplayTitle(film)}
              </span>
              <span class="lib-pcard__meta">{filmMeta(film)}</span>
            </span>
            <button
              type="button"
              class="lib-pcard__open"
              data-action="open-film"
              data-film={film.mediaKey}
              aria-label={cardAriaLabel(film)}
              onClick={open}
            />
          </div>
        )
      },
      memoCache,
      0,
    )
  },
})

export const FilmLandscapeCard = defineComponent({
  name: 'FilmLandscapeCard',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    onPlay: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
  },
  setup(props) {
    const memoCache: unknown[] = []

    function open() {
      props.onOpen(props.film)
    }

    function play(event: MouseEvent) {
      event.stopPropagation()
      props.onPlay(props.film)
    }

    return () => withMemo(
      [props.film, props.onPlay, props.onOpen],
      () => {
        const film = props.film
        const image = film.backdropUrl || film.posterUrl
        const playback = resolveLibraryPlayback(film)
        const progress = playback?.progress
        const percent = progress?.percent ?? 0
        const remaining = progress ? remainingMinutes(film) : undefined
        return (
          <div class="lib-cwcard" data-film={film.mediaKey}>
            <span class="lib-cwcard__media">
              <span class="lib-cwcard__art">
                {image && (
                  <img key={image} src={image} alt="" loading="lazy" decoding="async" onLoad={revealArtwork} />
                )}
                <span class="lib-cwcard__shade" aria-hidden="true" />
              </span>
              <button
                type="button"
                class="lib-card-play"
                data-action="play-film"
                data-film={film.mediaKey}
                aria-label={`播放 ${film.title}`}
                title={progress ? '继续播放' : playback ? '播放' : '暂无可播放版本'}
                disabled={!playback}
                onClick={play}
              >
                <Icon name={I.PLAY} size="sm" aria-hidden="true" />
              </button>
            </span>
            <span class="lib-cwcard__info">
              <b class="lib-cwcard__title">
                {film.code && <span class="lib-card-code">{film.code}</span>}
                {film.code ? ' ' : ''}
                {filmDisplayTitle(film)}
              </b>
              <span class="lib-cwcard__meta">
                <span>{`已看 ${percent}%`}</span>
                {remaining !== undefined && <span>{`还剩 ${remaining} 分钟`}</span>}
              </span>
              <span class="lib-cwcard__prog" aria-hidden="true">
                <i style={{ width: `${percent}%` }} />
              </span>
            </span>
            <button
              type="button"
              class="lib-pcard__open lib-cwcard__open"
              data-action="open-film"
              data-film={film.mediaKey}
              aria-label={cardAriaLabel(film)}
              onClick={open}
            />
          </div>
        )
      },
      memoCache,
      0,
    )
  },
})
