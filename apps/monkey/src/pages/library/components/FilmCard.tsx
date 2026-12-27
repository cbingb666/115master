import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { defineComponent, withMemo } from 'vue'
import { I, Icon } from '@/icons'
import { filmDisplayTitle, formatRating, remainingMinutes, resolveLibraryPlayback } from '../model'

import FilmArtwork from './FilmArtwork'
import FilmCover from './FilmCover'
import './filmCards.css'

function filmMeta(film: LibraryFilm, poster: boolean): string {
  const parts: string[] = []
  if (poster && film.code)
    parts.push(film.code)
  else if (film.year)
    parts.push(String(film.year))
  if (!film.code && film.categoryLabel)
    parts.push(film.categoryLabel)
  if (film.genres.length)
    parts.push(film.genres.join(' / '))
  return parts.join(' · ')
}

function cardAriaLabel(film: LibraryFilm, meta: string, includeCode = false): string {
  const title = filmDisplayTitle(film)
  const prefix = includeCode && film.code && title.toUpperCase() !== film.code ? `${film.code} ` : ''
  const details = [meta]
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
        const primary = film.code || film.year
        const [genre, secondGenre] = film.genres
        const meta = filmMeta(film, true)
        return (
          <div class="lib-pcard" data-film={film.mediaKey} data-numbered={film.code ? '' : undefined}>
            <span class="lib-pcard__media">
              <span class="lib-pcard__art">
                <FilmCover film={film} />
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
              <span class="lib-pcard__title">{filmDisplayTitle(film)}</span>
              {(primary || genre || film.rating !== undefined) && (
                <span class="lib-pcard__details">
                  {(primary || genre) && (
                    <span class="lib-pcard__meta">
                      {primary && <span>{primary}</span>}
                      {genre && (
                        <span class="lib-pcard__genres">
                          {primary ? ` · ${genre}` : genre}
                          {secondGenre && <span class="lib-pcard__genre-extra">{` / ${secondGenre}`}</span>}
                        </span>
                      )}
                    </span>
                  )}
                  {film.rating !== undefined && (
                    <span class="lib-pcard__rate" data-pcard-rate="">
                      <Icon name={I.STAR_FILL} size="xs" aria-hidden="true" />
                      {formatRating(film.rating)}
                    </span>
                  )}
                </span>
              )}
            </span>
            <button
              type="button"
              class="lib-pcard__open"
              data-action="open-film"
              data-film={film.mediaKey}
              aria-label={cardAriaLabel(film, meta)}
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
        const playback = resolveLibraryPlayback(film)
        const progress = playback?.progress
        const percent = progress?.percent ?? 0
        const remaining = progress ? remainingMinutes(film) : undefined
        const { season, episode } = playback?.version ?? {}
        const caption = [
          season !== undefined && `第 ${season} 季`,
          episode !== undefined && `第 ${episode} 集`,
          remaining !== undefined && `剩余 ${remaining} 分钟`,
        ].filter(Boolean).join(' · ')
        return (
          <div class="lib-cwcard" data-film={film.mediaKey}>
            <span class="lib-cwcard__media">
              <span class="lib-cwcard__art">
                <FilmArtwork film={film} />
                {progress && (
                  <span class="lib-cwcard__prog" role="meter" aria-label="播放进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                    <i style={{ width: `${percent}%` }} />
                  </span>
                )}
              </span>
            </span>
            <span class="lib-cwcard__info">
              <b class="lib-cwcard__title">
                {film.code && <span class="lib-card-code">{film.code}</span>}
                {film.code ? ' ' : ''}
                {filmDisplayTitle(film)}
              </b>
              <span class="lib-cwcard__meta">
                {caption}
              </span>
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
            <button
              type="button"
              class="lib-pcard__open lib-cwcard__open"
              data-action="open-film"
              data-film={film.mediaKey}
              aria-label={cardAriaLabel(film, filmMeta(film, false), true)}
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
