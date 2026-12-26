import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { useReducedMotion } from '@115master/ui'
import { useEventListener, useResizeObserver } from '@vueuse/core'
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
    const floatingControls = shallowRef<HTMLElement[]>([])
    const rightInset = shallowRef(0)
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
    let restoring = props.restoreLeft > 0
    watch([pictures, track, rightInset, settled], () => {
      const el = track.value
      if (el && restoring) {
        el.scrollLeft = props.restoreLeft
        restoring = !settled.value && el.scrollLeft < props.restoreLeft
      }
      updateEdges()
    }, { flush: 'post' })

    function keepCurrentPosition() {
      restoring = false
    }

    /** 悬浮任务入口可能因上传失败提示而变宽，按实际边界给整条剧照和翻页按钮留位。 */
    function updateInset() {
      const bounds = section.value?.getBoundingClientRect()
      if (!bounds)
        return
      let inset = 0
      for (const control of floatingControls.value) {
        const rect = control.getBoundingClientRect()
        if (rect.width && rect.right > bounds.left && rect.left < bounds.right && rect.right > window.innerWidth / 2 && getComputedStyle(control).position === 'fixed')
          inset = Math.max(inset, Math.ceil(bounds.right - rect.left + 8))
      }
      rightInset.value = inset
    }

    function measureControls() {
      const el = section.value
      floatingControls.value = el
        ? Array.from(document.querySelectorAll<HTMLElement>('[data-app-task-entry], [data-app-mobile-sider-trigger]'))
        : []
      updateInset()
    }
    watch(section, (el) => {
      measureControls()
      if (el)
        emit('ready')
    }, { flush: 'post' })
    useResizeObserver(() => [section.value, ...floatingControls.value], updateInset)
    useEventListener('resize', measureControls)

    function scroll(direction: -1 | 1) {
      keepCurrentPosition()
      const el = track.value
      el?.scrollBy({
        left: direction * el.clientWidth,
        behavior: reducedMotion.value ? 'instant' : 'smooth',
      })
    }

    return () => pictures.value.length > 0 && (
      <section ref={section} class="lib-stills" style={{ paddingRight: `${rightInset.value}px` }} aria-label="剧照">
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
          onScroll={updateEdges}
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
