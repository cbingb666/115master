import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { defineComponent, nextTick, shallowRef, Transition, watchPostEffect } from 'vue'
import { I, Icon } from '@/icons'
import { heroPalette } from '../heroPalette'
import { filmDisplayTitle, formatRating, formatRuntime, resolveLibraryPlayback } from '../model'
import FilmArtwork from './FilmArtwork'

export default defineComponent({
  name: 'LibraryHero',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    picks: { type: Array as PropType<LibraryFilm[]>, required: true },
    backdrop: String,
    pending: Boolean,
    onElement: { type: Function as PropType<(el: HTMLElement | undefined) => void>, required: true },
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onPlay: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onPick: { type: Function as PropType<(key: string) => void>, required: true },
  },
  setup(props) {
    const element = shallowRef<HTMLElement>()
    watchPostEffect(() => props.onElement(element.value))
    let swipe: { x: number, y: number, id: number } | undefined

    function move(direction: number, focus = false) {
      const { picks, film } = props
      const active = picks.findIndex(pick => pick.mediaKey === film.mediaKey)
      const next = picks[(active + direction + picks.length) % picks.length]
      if (next && next !== film) {
        props.onPick(next.mediaKey)
        if (focus)
          void nextTick(() => element.value?.querySelector<HTMLButtonElement>('.lib-hero-pick[aria-pressed="true"]')?.focus({ preventScroll: true }))
      }
    }

    function onKeydown(event: KeyboardEvent) {
      if (props.picks.length < 2 || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft'))
        return
      event.preventDefault()
      move(event.key === 'ArrowRight' ? 1 : -1, true)
    }

    function startSwipe(event: TouchEvent) {
      const touch = event.touches[0]
      swipe = event.touches.length === 1 && touch
        ? { x: touch.clientX, y: touch.clientY, id: touch.identifier }
        : undefined
    }

    function endSwipe(event: TouchEvent) {
      const start = swipe
      swipe = undefined
      if (!start)
        return
      const touch = Array.from(event.changedTouches).find(point => point.identifier === start.id)
      if (!touch)
        return
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (Math.abs(dx) > 58 && Math.abs(dx) > Math.abs(dy))
        move(dx < 0 ? 1 : -1)
    }

    return () => {
      const film = props.film
      const picks = props.picks
      const backdrop = props.backdrop
      const runtime = formatRuntime(film.durationSec)
      const playback = resolveLibraryPlayback(film)
      const progress = playback?.progress
      return (
        <section
          ref={element}
          class="lib-hero"
          data-app-lib-hero=""
          onTouchstart={startSwipe}
          onTouchend={endSwipe}
          onTouchcancel={() => swipe = undefined}
          data-hero-film={film.mediaKey}
          style={{ '--hero-tone': heroPalette(film).c }}
        >
          <Transition name="lib-hero-crossfade">
            <div
              key={film.mediaKey}
              class={['lib-hero__bg', props.pending && 'lib-hero-art-pending']}
              style={backdrop ? { backgroundImage: `url("${backdrop}")` } : undefined}
              aria-hidden="true"
            />
          </Transition>
          <div class="lib-hero__shade" aria-hidden="true" />
          <div class="lib-hero__body" key={film.mediaKey}>
            {(film.originalTitle || film.code || film.mediaType === 'jav') && (
              <div class="lib-hero__kicker">
                {film.originalTitle || (
                  <span>
                    {film.code ? <span class="lib-hero__code">{film.code}</span> : film.categoryLabel}
                    {film.ratingSource && ` · ${film.ratingSource}`}
                  </span>
                )}
              </div>
            )}
            <h1>{filmDisplayTitle(film)}</h1>
            <div class="lib-hero__meta">
              {film.rating !== undefined && (
                <span class="lib-hero__rate" aria-label={`${formatRating(film.rating)} 分`}>
                  <Icon name={I.STAR_FILL} size="xs" aria-hidden="true" />
                  {formatRating(film.rating)}
                </span>
              )}
              {film.year && <span>{film.year}</span>}
              {film.genres.length > 0 && <span>{film.genres.join(' / ')}</span>}
              {runtime && <span>{runtime}</span>}
            </div>
            {film.plot && <p class="lib-hero__syn">{film.plot}</p>}
            <div class="lib-hero__actions">
              <button
                type="button"
                class="lib-btn lib-btn--hero"
                data-action="hero-play"
                data-library-return-focus="hero-play"
                disabled={!playback}
                title={!playback ? '暂无可播放版本' : undefined}
                onClick={() => props.onPlay(film)}
              >
                <Icon name={I.PLAY} size="sm" aria-hidden="true" />
                {progress ? `继续播放 ${progress.percent}%` : '立即播放'}
              </button>
              <button
                type="button"
                class="lib-btn lib-btn--ghost"
                data-action="hero-detail"
                data-library-return-focus="hero-detail"
                onClick={() => props.onOpen(film)}
              >
                查看详情
                <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
              </button>
            </div>
          </div>
          {picks.length > 1 && (
            <div class="lib-hero__picks" aria-label="主推影片" onKeydown={onKeydown}>
              {picks.map(pick => (
                <button
                  type="button"
                  key={pick.mediaKey}
                  class={['lib-hero-pick', pick.mediaKey === film.mediaKey && 'is-on']}
                  data-action="hero-pick"
                  data-film={pick.mediaKey}
                  aria-label={pick.title}
                  aria-pressed={pick.mediaKey === film.mediaKey}
                  onClick={() => props.onPick(pick.mediaKey)}
                >
                  <FilmArtwork class="lib-hero-pick__art" film={pick} background />
                </button>
              ))}
            </div>
          )}
        </section>
      )
    }
  },
})
