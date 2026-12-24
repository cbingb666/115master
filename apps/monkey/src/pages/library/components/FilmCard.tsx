import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { formatRating } from '../model'

function imageFallback(event: Event) {
  const image = event.currentTarget as HTMLImageElement | null
  if (image)
    image.style.opacity = '0'
}

function filmMeta(film: LibraryFilm): string {
  const parts: string[] = []
  if (film.year)
    parts.push(String(film.year))
  if (film.genres.length)
    parts.push(film.genres.slice(0, 2).join(' / '))
  return parts.join(' · ') || film.categoryLabel
}

export const FilmPosterCard = defineComponent({
  name: 'FilmPosterCard',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
  },
  setup(props) {
    return () => {
      const film = props.film
      return (
        <button
          type="button"
          class="lib-pcard"
          data-action="open-film"
          data-film={film.mediaKey}
          aria-label={`查看影片：${film.title}`}
          onClick={() => props.onOpen(film)}
        >
          <span class="lib-pcard__art">
            {film.posterUrl && (
              <img
                src={film.posterUrl}
                alt=""
                loading="lazy"
                decoding="async"
                onError={imageFallback}
              />
            )}
            {film.rating !== undefined && (
              <span class="lib-pcard__rating">
                <span aria-hidden="true">★</span>
                {formatRating(film.rating)}
              </span>
            )}
            {film.versions.length > 1 && (
              <span class="lib-pcard__badge">{`${film.versions.length} 个版本`}</span>
            )}
            {film.progress && (
              <span class="lib-pcard__prog" aria-hidden="true">
                <i style={{ width: `${film.progress.percent}%` }} />
              </span>
            )}
          </span>
          <span class="lib-pcard__info">
            <span class="lib-pcard__title">{film.title}</span>
            <span class="lib-pcard__meta">{filmMeta(film)}</span>
          </span>
        </button>
      )
    }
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
    return () => {
      const film = props.film
      const image = film.backdropUrl || film.posterUrl
      const percent = film.progress?.percent ?? 0
      return (
        <div
          class="lib-cwcard"
          role="group"
          data-film={film.mediaKey}
        >
          <button
            type="button"
            class="lib-cwcard__play"
            data-action="continue-watch"
            data-film={film.mediaKey}
            aria-label={`继续播放：${film.title}`}
            onClick={() => props.onPlay(film)}
          >
            <span class="lib-cwcard__art">
              {image && (
                <img src={image} alt="" loading="lazy" decoding="async" onError={imageFallback} />
              )}
              <span class="lib-cwcard__shade" aria-hidden="true" />
              <span class="lib-cwcard__playicon" aria-hidden="true"><Icon name={I.PLAY} /></span>
              <span class="lib-cwcard__body">
                <span class="lib-cwcard__title">{film.title}</span>
                <span class="lib-cwcard__meta">{`${film.year ? `${film.year} · ` : ''}已看 ${percent}%`}</span>
                <span class="lib-cwcard__prog" aria-hidden="true"><i style={{ width: `${percent}%` }} /></span>
              </span>
            </span>
          </button>
          <button
            type="button"
            class="lib-cwcard__detail"
            data-action="open-film"
            data-film={film.mediaKey}
            aria-label={`查看详情：${film.title}`}
            onClick={() => props.onOpen(film)}
          >
            详情
          </button>
        </div>
      )
    }
  },
})
