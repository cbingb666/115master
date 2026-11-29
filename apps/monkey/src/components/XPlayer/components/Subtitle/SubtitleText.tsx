import type { PropType } from 'vue'
import type { SubtitleAppearance } from '@/preferences/subtitleAppearance'
import { computed, defineComponent } from 'vue'
import { DEFAULT_SUBTITLE_APPEARANCE, subtitleOutlineEnabled, subtitleOutlineStyle, subtitleTextStyle } from '@/preferences/subtitleAppearance'
import styles from './SubtitleText.module.css'

export default defineComponent({
  props: {
    text: { type: String, required: true },
    appearance: { type: Object as PropType<SubtitleAppearance>, default: () => ({ ...DEFAULT_SUBTITLE_APPEARANCE }) },
  },
  setup(props) {
    const comic = computed(() => subtitleOutlineEnabled(props.appearance) && subtitleOutlineStyle(props.appearance) === 'comic')
    return () => (
      <span class={comic.value ? styles['subtitle-comic'] : undefined} style={subtitleTextStyle(props.appearance)}>
        {comic.value ? <span aria-hidden="true" class={styles['subtitle-comic-outer']} data-text={props.text} /> : null}
        {props.text}
      </span>
    )
  },
})
