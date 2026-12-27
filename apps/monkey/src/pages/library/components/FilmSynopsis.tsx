import { useResizeObserver } from '@vueuse/core'
import { defineComponent, nextTick, ref, shallowRef, useId, watchPostEffect } from 'vue'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'FilmSynopsis',
  props: {
    text: { type: String, required: true },
    profile: Boolean,
  },
  setup(props) {
    const wrapper = shallowRef<HTMLElement>()
    const probe = shallowRef<HTMLElement>()
    const probeText = shallowRef<HTMLElement>()
    const probeAction = shallowRef<HTMLElement>()
    const id = useId()
    const expanded = ref(false)
    const preview = ref<string>()

    function measure() {
      const element = probe.value
      const text = probeText.value
      const action = probeAction.value
      if (!element?.clientWidth || !text || !action)
        return

      const height = 3 * Number.parseFloat(getComputedStyle(element).lineHeight) + 1
      text.textContent = props.text
      action.hidden = true
      if (element.scrollHeight <= height) {
        preview.value = undefined
        expanded.value = false
        return
      }

      const characters = Array.from(props.text)
      action.hidden = false
      let first = 0
      let last = characters.length
      while (first < last) {
        const middle = Math.ceil((first + last) / 2)
        text.textContent = `${characters.slice(0, middle).join('').trimEnd()}…`
        if (element.scrollHeight <= height)
          first = middle
        else
          last = middle - 1
      }
      preview.value = `${characters.slice(0, first).join('').trimEnd()}…`
    }

    useResizeObserver(wrapper, measure)
    watchPostEffect(() => {
      if (props.text)
        measure()
    })

    async function toggle() {
      const element = wrapper.value
      const scroll = element?.closest<HTMLElement>('[data-app-library-scroll]')
      const before = element?.getBoundingClientRect().top
      expanded.value = !expanded.value
      await nextTick()
      if (!element || !scroll || before === undefined)
        return

      const top = scroll.getBoundingClientRect().top + 68
      const destination = Math.max(top, before)
      scroll.scrollTop += element.getBoundingClientRect().top - destination
    }

    return () => (
      <div ref={wrapper} class={[!props.profile && 'lib-dt-plot', 'lib-dt-synopsis-wrap']}>
        <p class="lib-dt-synopsis">
          <span id={id}>{expanded.value ? props.text : preview.value ?? props.text}</span>
          {preview.value !== undefined && (
            <button
              type="button"
              class="lib-dt-more"
              aria-expanded={expanded.value}
              aria-controls={id}
              aria-label={expanded.value ? '收起简介' : '展开简介'}
              onClick={() => void toggle()}
            >
              {expanded.value ? '收起' : '展开'}
              <Icon name={expanded.value ? I.CHEVRON_UP : I.CHEVRON_DOWN} size="xs" aria-hidden="true" />
            </button>
          )}
        </p>
        <div ref={probe} class="lib-dt-synopsis-probe" aria-hidden="true">
          <span ref={probeText} />
          <span ref={probeAction} class="lib-dt-more" hidden>
            展开
            <Icon name={I.CHEVRON_DOWN} size="xs" aria-hidden="true" />
          </span>
        </div>
      </div>
    )
  },
})
