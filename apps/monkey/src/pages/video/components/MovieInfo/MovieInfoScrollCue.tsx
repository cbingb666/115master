import { defineComponent } from 'vue'
import styles from './MovieInfoOverlay.module.css'

const label = '向下滚动查看影片信息'

export const MovieInfoScrollCue = defineComponent({
  name: 'MovieInfoScrollCue',
  props: {
    overlayId: { type: String, required: true },
  },
  emits: ['open'],
  setup(props, { emit }) {
    function handleActivationKey(event: KeyboardEvent) {
      if (event.key === ' ' || event.key === 'Enter')
        event.stopPropagation()
    }

    return () => (
      <button
        type="button"
        data-theme="dark"
        class={[styles.cue, 'group text-base-content pointer-events-auto relative flex h-5 w-16 cursor-pointer items-center justify-center rounded-full bg-transparent']}
        data-app-movie-info-cue=""
        aria-label={label}
        aria-controls={props.overlayId}
        aria-expanded="false"
        onKeydown={handleActivationKey}
        onClick={() => emit('open')}
      >
        <span class="relative flex items-center justify-center" aria-hidden="true">
          <span class={styles.cueWave} />
          <span class={styles.cueBar} />
        </span>
        <span
          class="ui-z-elevated bg-base-100/85 pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap opacity-0 transition-opacity ease-[var(--ui-ease-standard)] group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
          aria-hidden="true"
        >
          {label}
        </span>
      </button>
    )
  },
})
