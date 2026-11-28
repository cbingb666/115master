import { defineComponent } from 'vue'
import styles from './MovieInfoOverlay.module.css'

const label = '向下滚动查看影片信息'

export const MovieInfoScrollCue = defineComponent({
  name: 'MovieInfoScrollCue',
  props: {
    overlayId: { type: String, required: true },
    controlsVisible: Boolean,
    compactProgress: Boolean,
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
        class={[styles.cue, 'text-base-content pointer-events-auto relative flex h-[20px] w-[64px] cursor-pointer touch-manipulation items-center justify-center rounded-full bg-transparent p-0']}
        data-app-movie-info-cue=""
        data-controls-visible={props.controlsVisible}
        data-compact-progress={props.compactProgress}
        aria-label={label}
        aria-controls={props.overlayId}
        aria-expanded="false"
        onKeydown={handleActivationKey}
        onClick={() => emit('open')}
      >
        <span class={styles.cueBar} aria-hidden="true" />
        <span class={[styles.cueTooltip, 'ui-z-elevated font-medium whitespace-nowrap']} aria-hidden="true">
          {label}
        </span>
      </button>
    )
  },
})
