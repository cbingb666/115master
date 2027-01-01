import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { useReducedMotion } from '@115master/ui'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, nextTick, ref, watch } from 'vue'
import { useDragScroll } from '@/hooks/useDragScroll'
import { I, Icon } from '@/icons'
import { FilmLandscapeCard, FilmPosterCard } from './FilmCard'
import './libraryRail.css'

export default defineComponent({
  name: 'LibraryRail',
  props: {
    railId: { type: String, required: true },
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    films: { type: Array as PropType<LibraryFilm[]>, default: () => [] },
    total: { type: Number, default: undefined },
    itemCount: { type: Number, default: undefined },
    kind: { type: String as PropType<'poster' | 'landscape'>, default: 'poster' },
    restoreLeft: { type: Number, default: 0 },
    loading: Boolean,
    limit: { type: Number, default: 20 },
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, default: undefined },
    onPlay: { type: Function as PropType<(film: LibraryFilm) => void>, default: undefined },
    onViewAll: { type: Function as PropType<(railId: string) => void>, default: undefined },
  },
  emits: ['ready'],
  setup(props, { slots, emit }) {
    const count = computed(() => props.itemCount ?? props.total ?? props.films.length)
    const reducedMotion = useReducedMotion()
    const track = ref<HTMLElement | null>(null)
    const visibleFilms = computed(() => props.limit > 0 && props.films.length > props.limit
      ? props.films.slice(0, props.limit)
      : props.films)
    const overflowing = ref(false)
    const canScrollLeft = ref(false)
    const canScrollRight = ref(false)
    let resizeObserver: ResizeObserver | undefined

    const stopInertia = useDragScroll(track, { ignoreInteractive: false, inertia: true })

    let maxScrollLeft = 0
    let restoring = props.restoreLeft > 0

    function keepCurrentPosition() {
      restoring = false
    }

    if (restoring)
      useEventListener(track, ['pointerdown', 'wheel', 'keydown'], keepCurrentPosition, { passive: true })

    function updateEdges() {
      const left = track.value?.scrollLeft ?? 0
      canScrollLeft.value = overflowing.value && left > 1
      canScrollRight.value = overflowing.value && left < maxScrollLeft - 1
    }

    function measureTrack() {
      const el = track.value
      if (!el) {
        overflowing.value = false
        canScrollLeft.value = false
        canScrollRight.value = false
        return
      }
      // 逐张加载的剧照可能暂时还滚不到上次的位置。
      if (restoring) {
        el.scrollLeft = props.restoreLeft
        restoring = props.loading && el.scrollLeft < props.restoreLeft
      }
      maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth)
      overflowing.value = maxScrollLeft > 1
      updateEdges()
    }

    function scroll(direction: -1 | 1) {
      if ((direction < 0 && !canScrollLeft.value) || (direction > 0 && !canScrollRight.value))
        return
      keepCurrentPosition()
      stopInertia()
      track.value?.scrollBy({ left: direction * Math.min(620, Math.max(260, track.value.clientWidth * 0.72)), behavior: reducedMotion.value ? 'instant' : 'smooth' })
    }

    watch(track, (el, _, cleanup) => {
      if (!el)
        return
      emit('ready')
      el.addEventListener('scroll', updateEdges, { passive: true })
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(measureTrack)
        resizeObserver.observe(el)
      }
      else {
        window.addEventListener('resize', measureTrack)
        measureTrack()
      }
      /** 提前恢复即将进入视口的片架，避免绘制隔离影响可见海报的合成。 */
      let visibility: IntersectionObserver | undefined
      if (props.kind === 'poster' && !slots.default && typeof IntersectionObserver !== 'undefined') {
        visibility = new IntersectionObserver((entries) => {
          for (const entry of entries)
            entry.target.toggleAttribute('data-rail-offscreen', !entry.isIntersecting)
        }, { root: el.closest('[data-app-library-scroll]'), rootMargin: '128px 0px' })
        visibility.observe(el)
      }
      cleanup(() => {
        visibility?.disconnect()
        el.removeEventListener('scroll', updateEdges)
        window.removeEventListener('resize', measureTrack)
        resizeObserver?.disconnect()
      })
    }, { flush: 'post' })

    watch([visibleFilms, count, () => props.loading], () => nextTick(measureTrack))

    return () => {
      if (!count.value)
        return null
      return (
        <section class="lib-rail-sec" data-rail-sec={props.railId} aria-label={props.itemCount === undefined ? `${props.title}，${count.value} 部` : props.title}>
          <div class="lib-sec-head">
            <div class="lib-sec-head__lead">
              <h2>{props.title}</h2>
              {props.itemCount === undefined && <span class="lib-sec-cnt">{`${count.value} 部`}</span>}
              {props.subtitle && <span class="lib-sec-sub">{props.subtitle}</span>}
            </div>
            <div class="lib-sec-head__tools">
              {props.onViewAll && (
                <button
                  type="button"
                  class="lib-sec-more"
                  data-action="rail-view-all"
                  data-library-return-focus={`rail:${props.railId}`}
                  data-rail={props.railId}
                  onClick={() => props.onViewAll?.(props.railId)}
                >
                  查看全部
                  <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
                </button>
              )}
              {slots.tools?.()}
              {overflowing.value && (
                <div class="lib-rail-nav">
                  <button
                    type="button"
                    data-action="rail-scroll"
                    data-rail={props.railId}
                    data-dir="-1"
                    disabled={!canScrollLeft.value}
                    aria-disabled={!canScrollLeft.value}
                    aria-label={`${props.title}向左滚动`}
                    title={canScrollLeft.value ? '向左滚动' : '已到最左'}
                    onClick={() => scroll(-1)}
                  >
                    <Icon name={I.CHEVRON_LEFT} size="xs" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-action="rail-scroll"
                    data-rail={props.railId}
                    data-dir="1"
                    disabled={!canScrollRight.value}
                    aria-disabled={!canScrollRight.value}
                    aria-label={`${props.title}向右滚动`}
                    title={canScrollRight.value ? '向右滚动' : '已到最右'}
                    onClick={() => scroll(1)}
                  >
                    <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>
          <div
            class={[
              'lib-rail',
              props.kind === 'landscape' && 'lib-rail--landscape',
              overflowing.value && 'drag-scroll',
            ]}
            tabindex={overflowing.value ? 0 : undefined}
            aria-label={props.title}
            id={`rail-${props.railId}`}
            data-rail-id={props.railId}
            data-fade-left={canScrollLeft.value || undefined}
            data-fade-right={canScrollRight.value || undefined}
            data-ui-scrollbar-hidden=""
            ref={track}
          >
            {slots.default?.() ?? visibleFilms.value.map(film => props.kind === 'landscape'
              ? (
                  <FilmLandscapeCard
                    key={film.mediaKey}
                    film={film}
                    onPlay={target => (props.onPlay ?? props.onOpen)?.(target)}
                    onOpen={target => props.onOpen?.(target)}
                  />
                )
              : (
                  <FilmPosterCard
                    key={film.mediaKey}
                    film={film}
                    onOpen={target => props.onOpen?.(target)}
                    onPlay={target => (props.onPlay ?? props.onOpen)?.(target)}
                  />
                ))}
          </div>
        </section>
      )
    }
  },
})
