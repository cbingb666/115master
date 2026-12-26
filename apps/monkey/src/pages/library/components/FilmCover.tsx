import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { computed, defineComponent, onBeforeUnmount, shallowRef, watch } from 'vue'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { acquireCoverFrame, coverFrameKey, coverVersion } from '../coverSources'
import { filmDisplayTitle } from '../model'

type CoverState
  = | { kind: 'design' | 'unavailable' }
    | { kind: 'poster' | 'frame', url: string, key: symbol, loaded: boolean }

const visibleCovers = new Map<Element, (visible: boolean) => void>()
let observer: IntersectionObserver | undefined

function paletteFor(mediaKey: string) {
  let hash = 0
  for (const ch of mediaKey)
    hash = Math.imul(hash, 31) + ch.codePointAt(0)! | 0
  return ['sea', 'clay', 'pine', 'slate'][Math.abs(hash) % 4]
}

export default defineComponent({
  name: 'FilmCover',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    eager: Boolean,
  },
  setup(props) {
    const element = shallowRef<HTMLElement>()
    const visible = shallowRef(false)
    const version = computed(() => coverVersion(props.film))
    const frameKey = computed(() => version.value && coverFrameKey(props.film.mediaKey, version.value))
    const state = shallowRef<CoverState>({ kind: 'design' })
    watch(element, (target, _, onCleanup) => {
      if (!target || typeof IntersectionObserver === 'undefined')
        return
      observer ??= new IntersectionObserver((entries) => {
        for (const entry of entries)
          visibleCovers.get(entry.target)?.(entry.isIntersecting && entry.intersectionRatio > 0)
      })
      visibleCovers.set(target, value => visible.value = value)
      observer.observe(target)
      onCleanup(() => {
        visibleCovers.delete(target)
        observer?.unobserve(target)
      })
    }, { flush: 'post' })

    const posterUrl = computed(() => props.film.posterUrl)
    watch([() => props.film.mediaKey, posterUrl, frameKey, historySessionSignal], () => {
      const url = posterUrl.value
      state.value = url ? { kind: 'poster', url, key: Symbol('poster'), loaded: false } : { kind: 'design' }
    }, { immediate: true, flush: 'sync' })

    const canCapture = computed(() => visible.value && state.value.kind === 'design')
    watch([canCapture, frameKey, historySessionSignal], ([eligible, key], _, onCleanup) => {
      if (!eligible || !key || !version.value)
        return
      const current = state.value
      const job = acquireCoverFrame(key, version.value)
      let cancelled = false
      onCleanup(() => {
        cancelled = true
        job.release()
      })
      void job.result.then((blob) => {
        if (!cancelled && visible.value && state.value === current && frameKey.value === key)
          state.value = blob ? { kind: 'frame', url: URL.createObjectURL(blob), key: Symbol('frame'), loaded: false } : { kind: 'unavailable' }
      })
    })

    watch(state, (_, old) => {
      if (old.kind === 'frame' && (state.value.kind !== 'frame' || old.url !== state.value.url))
        URL.revokeObjectURL(old.url)
    }, { flush: 'sync' })
    onBeforeUnmount(() => {
      if (state.value.kind === 'frame')
        URL.revokeObjectURL(state.value.url)
    })

    return () => {
      const { film } = props
      const title = film.code || filmDisplayTitle(film)
      const episode = film.defaultVersion?.episode ?? version.value?.episode
      const totalEpisodes = film.record?.totalEpisodes
      const showEpisodes = !film.code && (film.mediaType === 'tv' || film.mediaType === 'anime')
      const subtitle = showEpisodes && (episode !== undefined
        ? `第 ${String(episode).padStart(2, '0')} 集`
        : totalEpisodes && `共 ${totalEpisodes} 集`)
      const current = state.value
      return (
        <span ref={element} class="lib-cover" aria-hidden="true">
          <span class="lib-cover__design" data-palette={paletteFor(film.mediaKey)}>
            <span class={['lib-cover__title', film.code && 'lib-cover__title--code']}>{title}</span>
            {subtitle && <span class="lib-cover__episode">{subtitle}</span>}
          </span>
          {(current.kind === 'poster' || current.kind === 'frame') && (
            <img
              key={current.key}
              class={['lib-cover__image', current.loaded && 'is-loaded']}
              src={current.url}
              alt=""
              loading={current.kind === 'poster' && !props.eager ? 'lazy' : 'eager'}
              decoding="async"
              onLoad={() => {
                if (current === state.value)
                  state.value = { ...current, loaded: true }
              }}
              onError={() => {
                if (current === state.value)
                  state.value = { kind: current.kind === 'poster' ? 'design' : 'unavailable' }
              }}
            />
          )}
        </span>
      )
    }
  },
})
