import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { defineComponent, shallowRef, Transition, watchPostEffect } from 'vue'
import { I, Icon } from '@/icons'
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

    function move(direction: number) {
      const { picks, film } = props
      const active = picks.findIndex(pick => pick.mediaKey === film.mediaKey)
      const next = picks[(active + direction + picks.length) % picks.length]
      if (next && next !== film)
        props.onPick(next.mediaKey)
    }

    function onKeydown(event: KeyboardEvent) {
      if (props.picks.length < 2 || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft'))
        return
      event.preventDefault()
      move(event.key === 'ArrowRight' ? 1 : -1)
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
      if (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.5)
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
          onKeydown={onKeydown}
          data-hero-film={film.mediaKey}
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
          {progress && (
            <span class="lib-hero__prog" aria-hidden="true">
              <i style={{ width: `${progress.percent}%` }} />
            </span>
          )}
          <div class="lib-hero__body">
            <div class="lib-hero__kicker">
              <span>
                {film.code ? <span class="lib-hero__code">{film.code}</span> : film.categoryLabel}
                {film.ratingSource ? ` · ${film.ratingSource}` : ''}
              </span>
              <i aria-hidden="true" />
              <span>本期主推</span>
            </div>
            <h1>{filmDisplayTitle(film)}</h1>
            <div class="lib-hero__meta">
              {film.year && <span>{film.year}</span>}
              {runtime && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span>{runtime}</span>
                </>
              )}
              {film.genres.length > 0 && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span>{film.genres.slice(0, 3).join(' / ')}</span>
                </>
              )}
              {film.rating !== undefined && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span class="lib-hero__rate">{`${formatRating(film.rating)} 分`}</span>
                </>
              )}
              {film.originalTitle && (
                <>
                  <i class="lib-dot-sep" aria-hidden="true" />
                  <span class="lib-hero__original">{film.originalTitle}</span>
                </>
              )}
            </div>
            {film.plot && <p class="lib-hero__syn">{film.plot}</p>}
            <div class="lib-hero__actions">
              <button
                type="button"
                class="lib-btn lib-btn--hero"
                data-action="hero-play"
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
                onClick={() => props.onOpen(film)}
              >
                查看详情
                <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
              </button>
            </div>
          </div>
          {picks.length > 1 && (
            <div class="lib-hero__picks" aria-label="主推影片">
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
                  <span class="lib-hero-pick__title">{pick.title}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      )
    }
  },
})
