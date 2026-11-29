import { computed, defineComponent, useId } from 'vue'
import styles from './VolumeIcon.module.css'

export default defineComponent({
  name: 'VolumeIcon',

  props: {
    volume: { type: Number, required: true },
    muted: { type: Boolean, required: true },
  },

  setup(props) {
    const id = useId()
    const waveCount = computed(() => {
      if (props.muted || props.volume >= 50)
        return 2
      return props.volume > 0 ? 1 : 0
    })

    return () => (
      <svg
        class={styles.volumeIcon}
        data-muted={props.muted}
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <mask
            id={id}
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width="24"
            height="24"
          >
            <rect
              width="24"
              height="24"
              fill="#fff"
            />
            <path
              class={styles.slash}
              d="M4 4 L20 20"
              fill="none"
              stroke="#000"
              stroke-width="3"
              stroke-linecap="round"
              pathLength="1"
            />
          </mask>
        </defs>
        <g
          class={styles.glyph}
          data-wave-count={waveCount.value}
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
        >
          <g mask={`url(#${id})`}>
            <path
              d="M3 9 L7 9 L12 5 L12 19 L7 15 L3 15 Z"
              fill="currentColor"
              stroke-width="0.5"
              stroke-linejoin="round"
            />
            <path
              class={[styles.wave, waveCount.value > 0 && styles.visible]}
              d="M15 8.5 C17.5 10.3 17.5 13.7 15 15.5"
              pathLength="1"
            />
            <path
              class={[styles.wave, waveCount.value === 2 && styles.visible]}
              d="M18 5.5 C22.5 9 22.5 15 18 18.5"
              pathLength="1"
            />
          </g>
          <path
            class={styles.slash}
            d="M4 4 L20 20"
            pathLength="1"
          />
        </g>
      </svg>
    )
  },
})
