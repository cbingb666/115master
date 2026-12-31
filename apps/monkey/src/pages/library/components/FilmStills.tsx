import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { Skeleton } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { pictureLabel, useFilmGallery } from '@/components/ImagePreviewer/useFilmGallery'
import { useLibraryStills } from '../stills'
import LibraryRail from './LibraryRail'
import './filmStills.css'

export default defineComponent({
  name: 'FilmStills',
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    restoreLeft: { type: Number, default: 0 },
  },
  emits: ['ready'],
  setup(props, { emit }) {
    const { pictures: ready, signal, pending } = useLibraryStills(() => props.film.record)
    const { pictures, openById, fail } = useFilmGallery(
      () => ({ pictures: ready.value, signal: signal.value }),
      () => props.film.title,
    )
    const count = computed(() => pictures.value.length + pending.value)

    return () => count.value > 0 && (
      <LibraryRail
        class="lib-stills"
        railId="stills"
        title="剧照"
        kind="landscape"
        itemCount={count.value}
        subtitle={pictures.value.length ? `${pictures.value.length} 张` : undefined}
        restoreLeft={props.restoreLeft}
        loading={pending.value > 0}
        aria-busy={pending.value > 0 || undefined}
        onReady={() => emit('ready')}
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
        {Array.from({ length: pending.value }, (_, index) => <Skeleton key={index} class="lib-stills__placeholder" />)}
      </LibraryRail>
    )
  },
})
