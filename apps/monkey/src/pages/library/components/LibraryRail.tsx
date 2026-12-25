import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useDragScroll } from '@/hooks/useDragScroll'
import { I, Icon } from '@/icons'
import { FilmLandscapeCard, FilmPosterCard } from './FilmCard'

export default defineComponent({
  name: 'LibraryRail',
  props: {
    railId: { type: String, required: true },
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    films: { type: Array as PropType<LibraryFilm[]>, required: true },
    kind: { type: String as PropType<'poster' | 'landscape'>, default: 'poster' },
    limit: { type: Number, default: 20 },
    dragScroll: Boolean,
    onOpen: { type: Function as PropType<(film: LibraryFilm) => void>, required: true },
    onPlay: { type: Function as PropType<(film: LibraryFilm) => void>, default: undefined },
    onViewAll: { type: Function as PropType<(railId: string) => void>, default: undefined },
  },
  setup(props) {
    const track = ref<HTMLElement | null>(null)
    const visibleFilms = computed(() => props.limit > 0 && props.films.length > props.limit
      ? props.films.slice(0, props.limit)
      : props.films)
    const hasMore = computed(() => Boolean(props.onViewAll) && props.films.length > visibleFilms.value.length)
    const overflowing = ref(false)
    const canScrollLeft = ref(false)
    const canScrollRight = ref(false)
    let resizeObserver: ResizeObserver | undefined

    useDragScroll(track, { enabled: () => props.dragScroll })

    function updateScrollState() {
      const el = track.value
      if (!el) {
        overflowing.value = false
        canScrollLeft.value = false
        canScrollRight.value = false
        return
      }
      const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth)
      overflowing.value = maxScrollLeft > 1
      canScrollLeft.value = el.scrollLeft > 1
      canScrollRight.value = el.scrollLeft < maxScrollLeft - 1
    }

    function scroll(direction: -1 | 1) {
      if ((direction < 0 && !canScrollLeft.value) || (direction > 0 && !canScrollRight.value))
        return
      track.value?.scrollBy({ left: direction * Math.min(620, Math.max(260, track.value.clientWidth * 0.72)), behavior: 'smooth' })
      updateScrollState()
    }

    watch(track, (el, previous) => {
      if (previous)
        previous.removeEventListener('scroll', updateScrollState)
      if (!el)
        return
      el.addEventListener('scroll', updateScrollState, { passive: true })
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver?.disconnect()
        resizeObserver = new ResizeObserver(updateScrollState)
        resizeObserver.observe(el)
      }
      void nextTick(updateScrollState)
    }, { flush: 'post' })

    watch(visibleFilms, () => {
      void nextTick(updateScrollState)
    })

    onMounted(() => {
      window.addEventListener('resize', updateScrollState)
      updateScrollState()
    })

    onBeforeUnmount(() => {
      track.value?.removeEventListener('scroll', updateScrollState)
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updateScrollState)
    })

    return () => {
      if (!props.films.length)
        return null
      return (
        <section class="lib-rail-sec" data-rail-sec={props.railId}>
          <div class="lib-sec-head">
            <div class="lib-sec-head__lead">
              <h2>{props.title}</h2>
              <span class="lib-sec-cnt">
                {props.films.length}
                {' '}
                部
              </span>
              {props.subtitle && <span class="lib-sec-sub">{props.subtitle}</span>}
            </div>
            <div class="lib-sec-head__tools">
              {hasMore.value && (
                <button
                  type="button"
                  class="lib-sec-more"
                  data-action="rail-view-all"
                  data-rail={props.railId}
                  onClick={() => props.onViewAll?.(props.railId)}
                >
                  查看全部
                  <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
                </button>
              )}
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
              props.dragScroll && 'drag-scroll',
            ]}
            id={`rail-${props.railId}`}
            data-rail-id={props.railId}
            data-drag={props.dragScroll ? 'true' : 'false'}
            ref={track}
          >
            {visibleFilms.value.map(film => props.kind === 'landscape'
              ? (
                  <FilmLandscapeCard
                    key={film.mediaKey}
                    film={film}
                    onPlay={props.onPlay ?? props.onOpen}
                    onOpen={props.onOpen}
                  />
                )
              : (
                  <FilmPosterCard
                    key={film.mediaKey}
                    film={film}
                    onOpen={props.onOpen}
                    onPlay={props.onPlay ?? props.onOpen}
                  />
                ))}
          </div>
        </section>
      )
    }
  },
})
