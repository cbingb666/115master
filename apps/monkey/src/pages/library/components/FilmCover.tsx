import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { Skeleton } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, shallowRef, watch } from 'vue'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { useLibraryArtwork } from '../artwork'
import { acquireCoverFrame, coverFrameKey, coverVersion } from '../coverSources'
import { filmDisplayTitle } from '../model'

type CoverState
  = | { kind: 'design' | 'unavailable' }
    | { kind: 'poster' | 'frame', url: string, key: symbol, loaded: boolean, position?: number }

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
    const visible = useViewportVisibility(element, true)
    const version = computed(() => coverVersion(props.film))
    const frameKey = computed(() => version.value && coverFrameKey(props.film.mediaKey, version.value))
    const state = shallowRef<CoverState>({ kind: 'design' })
    const { src: posterUrl, pending, canFallback, landscapePosition } = useLibraryArtwork(() => props.film, 'poster', () => visible.value, props.eager)

    watch([() => props.film.mediaKey, posterUrl, frameKey, historySessionSignal], () => {
      const url = posterUrl.value
      state.value = url ? { kind: 'poster', url, key: Symbol('poster'), loaded: false } : { kind: 'design' }
    }, { immediate: true, flush: 'sync' })

    const canCapture = computed(() => visible.value && state.value.kind === 'design'
      && (canFallback.value || (props.film.mediaType !== 'jav' && !!posterUrl.value)))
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
          {pending.value || ('loaded' in current && !current.loaded)
            ? <Skeleton class="absolute inset-0" />
            : !('loaded' in current) && (
                <span class="lib-cover__design" data-palette={paletteFor(film.mediaKey)}>
                  <span class={['lib-cover__title', film.code && 'lib-cover__title--code']}>{title}</span>
                  {subtitle && <span class="lib-cover__episode">{subtitle}</span>}
                </span>
              )}
          {(current.kind === 'poster' || current.kind === 'frame') && (
            <img
              key={current.key}
              class={['lib-cover__image', current.loaded && 'is-loaded']}
              style={current.position !== undefined
                ? { objectPosition: current.position === 100 ? 'right center' : `${current.position}% center` }
                : undefined}
              src={current.url}
              alt=""
              loading={current.kind === 'poster' && !props.eager ? 'lazy' : 'eager'}
              decoding="async"
              onLoad={(event) => {
                if (current !== state.value)
                  return
                /** 回退的拼版横图也可能已存入 poster，按原图尺寸识别。 */
                const { naturalWidth, naturalHeight } = event.currentTarget as HTMLImageElement
                const position = film.mediaType === 'jav' && current.kind === 'poster' && naturalWidth > naturalHeight && naturalHeight > 0
                  ? landscapePosition(naturalWidth / naturalHeight, (position) => {
                      const active = state.value
                      if (active.kind === 'poster' && active.key === current.key && active.position !== position)
                        state.value = { ...active, position }
                    })
                  : undefined
                state.value = { ...current, loaded: true, position }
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
