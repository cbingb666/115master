import { useResizeObserver } from '@vueuse/core'
import { defineComponent, ref, shallowRef, useId, watchPostEffect } from 'vue'

export default defineComponent({
  name: 'FilmSynopsis',
  props: {
    text: { type: String, required: true },
    profile: Boolean,
  },
  setup(props) {
    const paragraph = shallowRef<HTMLParagraphElement>()
    const id = useId()
    const expanded = ref(false)
    const overflowing = ref(false)

    function measure() {
      const element = paragraph.value
      if (!element?.clientWidth)
        return
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      overflowing.value = element.scrollHeight > 3 * lineHeight + 1
      if (!overflowing.value)
        expanded.value = false
    }

    useResizeObserver(paragraph, measure)
    watchPostEffect(() => {
      if (props.text)
        measure()
    })

    return () => (
      <>
        <p
          ref={paragraph}
          id={id}
          class={[!props.profile && 'lib-dt-plot', 'lib-dt-synopsis']}
          data-expanded={expanded.value || undefined}
        >
          {props.text}
        </p>
        {overflowing.value && (
          <button
            type="button"
            class="lib-dt-more"
            aria-expanded={expanded.value}
            aria-controls={id}
            onClick={() => { expanded.value = !expanded.value }}
          >
            {expanded.value ? '收起简介' : '展开简介'}
          </button>
        )}
      </>
    )
  },
})
