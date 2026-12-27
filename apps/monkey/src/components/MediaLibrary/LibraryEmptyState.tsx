import type { PropType } from 'vue'
import type { IconValue } from '@/icons'
import { defineComponent } from 'vue'
import { Icon } from '@/icons'
import './libraryEmptyState.css'

export default defineComponent({
  name: 'LibraryEmptyState',
  props: {
    icon: { type: String as PropType<IconValue>, required: true },
    title: { type: String, required: true },
    description: String,
    inline: Boolean,
  },
  setup(props, { slots }) {
    return () => (
      <section class={['lib-empty', props.inline && 'lib-empty--inline']} aria-label={props.title}>
        <Icon name={props.icon} class="lib-empty__icon" size="custom" aria-hidden="true" />
        <h2>{props.title}</h2>
        {props.description && <p>{props.description}</p>}
        {slots.default?.()}
      </section>
    )
  },
})
