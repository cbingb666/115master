import type { PropType } from 'vue'
import type { ArtworkKind } from '../artwork'
import type { LibraryFilm } from '../model'
import { defineComponent, shallowRef } from 'vue'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { useLibraryArtwork } from '../artwork'

export default defineComponent({
  name: 'FilmArtwork',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    kind: { type: String as PropType<ArtworkKind>, default: 'backdrop' },
    background: Boolean,
    interactive: Boolean,
  },
  setup(props) {
    const element = shallowRef<HTMLElement>()
    const visible = useViewportVisibility(element, true)
    const { src } = useLibraryArtwork(() => props.film, props.kind, () => visible.value, props.interactive)
    return () => props.background
      ? <span ref={element} aria-hidden="true" style={src.value ? { backgroundImage: `url("${src.value}")` } : undefined} />
      : (
          <span ref={element} class="lib-artwork-image" aria-hidden="true">
            {src.value && (
              <img
                key={src.value}
                src={src.value}
                alt=""
                decoding="async"
                loading="lazy"
                draggable={false}
                onLoad={event => (event.currentTarget as HTMLImageElement).classList.add('is-loaded')}
              />
            )}
          </span>
        )
  },
})
