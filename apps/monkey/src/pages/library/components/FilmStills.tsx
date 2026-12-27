import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { useReducedMotion } from '@115master/ui'
import { useResizeObserver } from '@vueuse/core'
import { defineComponent, shallowRef, watch } from 'vue'
import { pictureLabel, useFilmGallery } from '@/components/ImagePreviewer/useFilmGallery'
import { useDragScroll } from '@/hooks/useDragScroll'
import { I, Icon } from '@/icons'
import { useLibraryStills } from '../stills'
import './filmStills.css'

export default defineComponent({
  name: 'FilmStills',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    restoreLeft: { type: Number, default: 0 },
  },
  emits: ['ready'],
  setup(props, { emit }) {
    const { pictures: ready, signal, settled } = useLibraryStills(() => props.film.record)
    const section = shallowRef<HTMLElement>()
    const track = shallowRef<HTMLElement>()
    const edges = shallowRef({ previous: false, next: false })
    const { pictures, openById, fail } = useFilmGallery(
      () => ({ pictures: ready.value, signal: signal.value }),
      () => props.film.title,
    )
    useDragScroll(track, { ignoreInteractive: false })
    const reducedMotion = useReducedMotion()

    let restoring = props.restoreLeft > 0
    function updateTrack() {
      const el = track.value
      if (!el)
        return
      if (restoring) {
        el.scrollLeft = props.restoreLeft
        restoring = !settled.value && el.scrollLeft < props.restoreLeft
      }
      const previous = el.scrollLeft > 1
      const next = el.scrollWidth - el.clientWidth - el.scrollLeft > 1
      if (previous !== edges.value.previous || next !== edges.value.next)
        edges.value = { previous, next }
    }

    useResizeObserver(track, updateTrack)
    watch([pictures, track, settled], updateTrack, { flush: 'post' })

    function keepCurrentPosition() {
      restoring = false
    }

    watch(section, (el) => {
      if (el)
        emit('ready')
    }, { flush: 'post' })

    function scroll(direction: -1 | 1) {
      keepCurrentPosition()
      const el = track.value
      el?.scrollBy({
        left: direction * el.clientWidth,
        behavior: reducedMotion.value ? 'instant' : 'smooth',
      })
    }

    return () => pictures.value.length > 0 && (
      <section ref={section} class="lib-stills" aria-label="剧照">
        <div class="lib-sec-head">
          <div class="lib-sec-head__lead">
            <h2>剧照</h2>
            <span class="lib-sec-sub">{`${pictures.value.length} 张`}</span>
          </div>
          {pictures.value.length > 1 && (edges.value.previous || edges.value.next) && (
            <div class="lib-rail-nav">
              <button type="button" aria-label="剧照向左滚动" disabled={!edges.value.previous} onClick={() => scroll(-1)}>
                <Icon name={I.CHEVRON_LEFT} size="xs" aria-hidden="true" />
              </button>
              <button type="button" aria-label="剧照向右滚动" disabled={!edges.value.next} onClick={() => scroll(1)}>
                <Icon name={I.CHEVRON_RIGHT} size="xs" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        <div
          ref={track}
          class="lib-stills__track"
          data-rail-id="stills"
          data-ui-scrollbar-hidden=""
          onScroll={updateTrack}
          onPointerdown={keepCurrentPosition}
          onWheel={keepCurrentPosition}
          onKeydown={keepCurrentPosition}
        >
          {pictures.value.map((picture, index) => (
            <button
              type="button"
              key={picture.id}
              aria-label={pictureLabel(picture, index)}
              onClick={event => openById(picture.id, event.currentTarget as HTMLButtonElement)}
            >
              <img src={picture.src} alt="" draggable={false} onError={() => fail(picture)} />
            </button>
          ))}
        </div>
      </section>
    )
  },
})
