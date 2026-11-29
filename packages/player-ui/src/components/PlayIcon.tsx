import { defineComponent } from 'vue'
import styles from './PlayIcon.module.css'

export default defineComponent({
  props: { paused: { type: Boolean, required: true } },
  setup(props) {
    return () => (
      <svg class={styles['play-icon']} data-paused={props.paused} viewBox="2 2 20 20" fill="currentColor" aria-hidden="true" focusable="false">
        <rect class={styles.left} width="24" height="24" />
        <rect class={styles.right} width="24" height="24" />
      </svg>
    )
  },
})
