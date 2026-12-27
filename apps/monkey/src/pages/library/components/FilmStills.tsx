import type { PropType } from 'vue'
import type { LibraryFilm } from '../model'
import { defineComponent } from 'vue'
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
    const { pictures: ready, signal, settled } = useLibraryStills(() => props.film.record)
    const { pictures, openById, fail } = useFilmGallery(
      () => ({ pictures: ready.value, signal: signal.value }),
      () => props.film.title,
    )

    return () => pictures.value.length > 0 && (
      <LibraryRail
        class="lib-stills"
        railId="stills"
        title="剧照"
        kind="landscape"
        itemCount={pictures.value.length}
        subtitle={`${pictures.value.length} 张`}
        restoreLeft={props.restoreLeft}
        loading={!settled.value}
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
      </LibraryRail>
    )
  },
})
