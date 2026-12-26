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
  },
  setup(props) {
    const { pictures: ready, signal } = useLibraryStills(() => props.film.record)
    const track = shallowRef<HTMLElement>()
    const edges = shallowRef({ previous: false, next: false })
    const { pictures, openById, fail } = useFilmGallery(
      () => ({ pictures: ready.value, signal: signal.value }),
      () => props.film.title,
    )
    useDragScroll(track, { ignoreInteractive: false })
    const reducedMotion = useReducedMotion()

    function updateEdges() {
      const el = track.value
      if (el) {
        edges.value = {
          previous: el.scrollLeft > 1,
          next: el.scrollWidth - el.clientWidth - el.scrollLeft > 1,
        }
      }
    }

    useResizeObserver(track, updateEdges)
    watch(pictures, updateEdges, { flush: 'post' })

    function scroll(direction: -1 | 1) {
      const el = track.value
      el?.scrollBy({
        left: direction * el.clientWidth,
        behavior: reducedMotion.value ? 'instant' : 'smooth',
      })
    }

    return () => pictures.value.length > 0 && (
      <section class="lib-stills" aria-label="剧照">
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
        <div ref={track} class="lib-stills__track" onScroll={updateEdges}>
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
