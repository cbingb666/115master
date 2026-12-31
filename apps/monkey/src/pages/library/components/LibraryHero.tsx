import type { CSSProperties, PropType } from 'vue'
import type { LibraryFilm } from '../model'
import type { HeroPress } from './heroSwipe'
import { useReducedMotion } from '@115master/ui'
import { useDocumentVisibility, useEventListener, useStorage } from '@vueuse/core'
import { computed, defineComponent, nextTick, onBeforeUnmount, shallowRef, Transition, watch } from 'vue'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { I, Icon } from '@/icons'
import { useLibraryArtwork } from '../artwork'
import { heroPalette } from '../heroPalette'
import { filmDisplayTitle, formatRating, formatRuntime, resolveLibraryPlayback } from '../model'
import FilmArtwork from './FilmArtwork'
import { shouldAdvanceHero, trackHeroPress } from './heroSwipe'

const DWELL_MS = 7000
const FADE_MS = 500
const ADVANCE_MS = 280
const RETURN_MS = 200

interface Slide {
  from: string
  to: string
  dx: number
  width: number
  phase: 'drag' | 'advance' | 'return'
}

const HeroBackdrop = defineComponent({
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    visible: Boolean,
    active: Boolean,
  },
  setup(props) {
    const { src, pending } = useLibraryArtwork(() => props.film, 'backdrop', () => props.visible, () => props.active)
    return () => (
      <div
        class={['lib-hero__bg', pending.value && 'lib-hero-art-pending']}
        style={src.value ? { backgroundImage: `url("${src.value}")` } : undefined}
      />
    )
  },
})

function renderCopy(film: LibraryFilm) {
  const runtime = formatRuntime(film.durationSec)
  return (
    <div class="lib-hero__copy" key={film.mediaKey}>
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
    </div>
  )
}

export default defineComponent({
  name: 'LibraryHero',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    picks: { type: Array as PropType<LibraryFilm[]>, required: true },
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onPlay: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onPick: { type: Function as PropType<(key: string) => void>, required: true },
  },
  setup(props) {
    const element = shallowRef<HTMLElement>()
    const motion = shallowRef<Slide>()
    const pressed = shallowRef(false)
    const hovered = shallowRef(false)
    const focused = shallowRef(false)
    const fade = shallowRef(false)
    const reduced = useReducedMotion()
    const visible = useViewportVisibility(element, true)
    const documentVisibility = useDocumentVisibility()
    const rotationPreference = useStorage<'system' | 'paused' | 'playing'>('115Master_library_hero_rotation', 'system')
    const rotation = computed(() => rotationPreference.value === 'system' ? !reduced.value : rotationPreference.value === 'playing')
    let press: HeroPress | undefined
    let preventClickFor: number | undefined
    let motionTimer: ReturnType<typeof setTimeout> | undefined
    let fadeUntil = 0

    function adjacent(direction: number) {
      const { picks, film } = props
      const index = picks.findIndex(pick => pick.mediaKey === film.mediaKey)
      return picks[(index + direction + picks.length) % picks.length]
    }

    function clearMotion() {
      clearTimeout(motionTimer)
      motion.value = undefined
    }

    function select(key: string) {
      if (key !== props.film.mediaKey) {
        fade.value = !reduced.value && !motion.value
        fadeUntil = fade.value ? performance.now() + FADE_MS : 0
      }
      props.onPick(key)
    }

    watch([rotation, visible, documentVisibility, hovered, focused, pressed, motion, () => props.picks.length, () => props.film.mediaKey], (_, __, onCleanup) => {
      if (!rotation.value || !visible.value || documentVisibility.value !== 'visible' || hovered.value || focused.value || pressed.value || motion.value || props.picks.length < 2)
        return
      const timer = setTimeout(() => {
        const next = adjacent(1)
        if (next)
          select(next.mediaKey)
      }, DWELL_MS + Math.max(0, fadeUntil - performance.now()))
      onCleanup(() => clearTimeout(timer))
    })

    function onKeydown(event: KeyboardEvent) {
      if (event.target === element.value?.querySelector('[data-action="hero-rotation"]') || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft'))
        return
      const next = adjacent(event.key === 'ArrowRight' ? 1 : -1)
      if (!next)
        return
      event.preventDefault()
      clearMotion()
      select(next.mediaKey)
      void nextTick(() => element.value?.querySelector<HTMLButtonElement>('.lib-hero-pick[aria-pressed="true"]')?.focus({ preventScroll: true }))
    }

    function start(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0)
        return
      preventClickFor = undefined
      const start = { x: event.clientX, y: event.clientY, time: event.timeStamp }
      press = {
        id: event.pointerId,
        start,
        samples: [start],
        axis: 'pending',
        canSwipe: props.picks.length > 1 && !(event.target as Element).closest('.lib-hero__actions, .lib-hero__picks'),
        moved: false,
      }
      pressed.value = true
    }

    function update(event: PointerEvent, current: HeroPress) {
      const dx = trackHeroPress(current, { x: event.clientX, y: event.clientY, time: event.timeStamp })
      if (current.axis !== 'horizontal')
        return
      const width = element.value?.clientWidth ?? 0
      const next = adjacent(dx < 0 ? 1 : -1)
      if (!next || width === 0 || next.mediaKey === props.film.mediaKey)
        return
      return { from: props.film.mediaKey, to: next.mediaKey, dx: Math.max(-width, Math.min(width, dx)), width }
    }

    function drag(event: PointerEvent) {
      if (press?.id !== event.pointerId)
        return
      const axis = press.axis
      const slide = update(event, press)
      if (!slide)
        return
      if (axis === 'pending') {
        clearMotion()
        fade.value = false
        element.value?.setPointerCapture?.(event.pointerId)
      }
      if (!reduced.value)
        motion.value = { ...slide, phase: 'drag' }
    }

    function settle(slide: Omit<Slide, 'phase'>, advance: boolean) {
      if (!reduced.value) {
        motion.value = { ...slide, phase: advance ? 'advance' : 'return' }
        motionTimer = setTimeout(clearMotion, advance ? ADVANCE_MS : RETURN_MS)
      }
      if (advance)
        select(slide.to)
    }

    function end(event: PointerEvent) {
      if (press?.id !== event.pointerId)
        return
      const current = press
      const slide = update(event, current)
      press = undefined
      pressed.value = false
      if (current.moved)
        preventClickFor = event.pointerId
      if (slide) {
        clearMotion()
        settle(slide, shouldAdvanceHero(current, slide.dx, slide.width))
      }
      else if (motion.value?.phase === 'drag') {
        settle(motion.value, false)
      }
    }

    function cancel() {
      press = undefined
      pressed.value = false
      if (motion.value?.phase === 'drag')
        settle(motion.value, false)
    }

    useEventListener('pointermove', drag, { passive: true })
    // 已接管的横滑不交给浏览器识别为滚动，避免它吞掉下一次独立点按。
    useEventListener(element, 'touchmove', (event) => {
      if (press?.axis === 'horizontal' && event.touches.length === 1 && event.cancelable)
        event.preventDefault()
    }, { passive: false })
    useEventListener('pointerup', end, { passive: true })
    useEventListener('pointercancel', (event) => {
      if (press?.id === event.pointerId)
        cancel()
    })
    useEventListener('pointerdown', (event) => {
      if (press && !event.isPrimary) {
        press.moved = true
        press.axis = 'scroll'
        if (motion.value?.phase === 'drag')
          settle(motion.value, false)
      }
    })
    useEventListener('blur', cancel)
    watch(reduced, clearMotion)
    onBeforeUnmount(clearMotion)

    function suppressDragClick(event: MouseEvent) {
      if (preventClickFor === undefined || event.detail === 0 || ('pointerId' in event && event.pointerId !== preventClickFor))
        return
      preventClickFor = undefined
      event.preventDefault()
      event.stopPropagation()
    }
    useEventListener(element, 'click', suppressDragClick, { capture: true })

    function slideStyle(key: string): CSSProperties | undefined {
      const slide = motion.value
      if (!slide || (slide.from !== key && slide.to !== key))
        return
      const incoming = slide.to === key
      const width = slide.dx <= 0 ? slide.width : -slide.width
      return {
        '--hero-slide-from': `${incoming ? slide.dx + width : slide.dx}px`,
        '--hero-slide-to': `${slide.phase === 'advance' ? (incoming ? 0 : -width) : (incoming ? width : 0)}px`,
        '--hero-slide-duration': `${slide.phase === 'advance' ? ADVANCE_MS : RETURN_MS}ms`,
      }
    }

    return () => {
      const { film, picks } = props
      const title = filmDisplayTitle(film)
      const playback = resolveLibraryPlayback(film)
      const progress = playback?.progress
      const rotationLabel = rotation.value ? '暂停轮播' : '开启轮播'
      return (
        <section
          ref={element}
          class="lib-hero"
          data-app-lib-hero=""
          data-hero-film={film.mediaKey}
          data-hero-motion={motion.value?.phase}
          data-hero-fade={fade.value || undefined}
          data-hero-reduced={reduced.value || undefined}
          onPointerdown={start}
          onPointerenter={(event: PointerEvent) => {
            if (event.pointerType !== 'touch')
              hovered.value = true
          }}
          onPointerleave={(event: PointerEvent) => {
            if (event.pointerType !== 'touch')
              hovered.value = false
          }}
          onFocusin={() => focused.value = true}
          onFocusout={(event: FocusEvent) => {
            focused.value = element.value?.contains(event.relatedTarget as Node | null) ?? false
          }}
          style={{ '--hero-fade-duration': `${FADE_MS}ms` }}
        >
          <div class="lib-hero__slides" aria-hidden="true">
            {picks.map((pick) => {
              const key = pick.mediaKey
              const active = key === film.mediaKey
              const style = slideStyle(key)
              return (
                <div
                  key={key}
                  class={['lib-hero__slide', active && 'is-active', style && 'is-sliding']}
                  data-hero-slide={key}
                  style={{ ...style, '--hero-tone': heroPalette(pick).c }}
                >
                  <HeroBackdrop film={pick} visible={visible.value} active={active} />
                </div>
              )
            })}
          </div>
          <div class="lib-hero__shade" aria-hidden="true" />
          <button
            type="button"
            class="lib-hero__open"
            data-action="hero-detail"
            data-library-return-focus="hero-detail"
            aria-label={`打开《${title}》详情`}
            onClick={() => props.onOpen(film)}
          />
          <div class="lib-hero__body">
            <div class="lib-hero__text">
              <Transition
                name="lib-hero-copy"
                css={!reduced.value}
                onBeforeLeave={el => el.setAttribute('aria-hidden', 'true')}
              >
                {renderCopy(film)}
              </Transition>
            </div>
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
            </div>
          </div>
          {picks.length > 1 && (
            <div class="lib-hero__picks" role="group" aria-label="主推影片" onKeydown={onKeydown}>
              {picks.map(pick => (
                <button
                  type="button"
                  key={pick.mediaKey}
                  class={['lib-hero-pick', pick.mediaKey === film.mediaKey && 'is-on']}
                  data-action="hero-pick"
                  data-film={pick.mediaKey}
                  aria-label={pick.title}
                  aria-pressed={pick.mediaKey === film.mediaKey}
                  onClick={() => {
                    clearMotion()
                    select(pick.mediaKey)
                  }}
                >
                  <FilmArtwork class="lib-hero-pick__art" film={pick} background />
                </button>
              ))}
              <button
                type="button"
                class="lib-hero__rotation"
                data-action="hero-rotation"
                aria-label={rotationLabel}
                title={rotationLabel}
                onClick={() => rotationPreference.value = rotation.value ? 'paused' : 'playing'}
              >
                <Icon name={rotation.value ? I.PAUSE : I.PLAY} size="sm" aria-hidden="true" />
              </button>
            </div>
          )}
        </section>
      )
    }
  },
})
