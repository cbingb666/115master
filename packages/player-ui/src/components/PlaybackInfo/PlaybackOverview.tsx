import type { PropType } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { defineComponent, ref, shallowRef, useId, watch } from 'vue'
import { I, Icon } from '../../icons'

export default defineComponent({
  name: 'PlaybackOverview',
  props: {
    items: { type: Object as PropType<Record<string, string>>, required: true },
    url: String,
  },
  setup(props) {
    const addressId = useId()
    const addressText = shallowRef<HTMLElement>()
    const addressExpanded = ref(false)
    const addressOverflows = ref(false)

    function measureAddress() {
      const element = addressText.value
      if (!element?.clientWidth)
        return
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      addressOverflows.value = element.scrollWidth > element.clientWidth + 1
        || element.scrollHeight > lineHeight + 1
    }

    useResizeObserver(addressText, measureAddress)
    watch(() => props.url, () => {
      addressExpanded.value = false
    }, { flush: 'pre' })
    watch(() => props.url, measureAddress, { flush: 'post' })

    return () => {
      const Address = addressOverflows.value ? 'button' : 'div'

      return (
        <dl class="m-0 space-y-2">
          {Object.entries(props.items).map(([label, value]) => (
            <div key={label} class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <dt class="text-base-content/70 min-w-0 [overflow-wrap:anywhere]">{label}</dt>
              <dd class="text-base-content m-0 min-w-0 [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
          {props.url
            ? (
                <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
                  <dt class="text-base-content/70 min-w-0 [overflow-wrap:anywhere]">视频源地址</dt>
                  <dd class="text-base-content m-0 min-w-0 [overflow-wrap:anywhere]">
                    <Address
                      type={addressOverflows.value ? 'button' : undefined}
                      aria-expanded={addressOverflows.value ? addressExpanded.value : undefined}
                      aria-label={addressOverflows.value ? (addressExpanded.value ? '收起视频源地址' : '展开视频源地址') : undefined}
                      aria-describedby={addressOverflows.value ? addressId : undefined}
                      class={['text-base-content/80 focus-visible:outline-primary relative block w-full min-w-0 rounded py-1 pr-7 text-left font-mono text-xs leading-6 focus-visible:outline-2 focus-visible:outline-offset-2', addressOverflows.value ? 'cursor-pointer' : 'cursor-text']}
                      onClick={() => addressOverflows.value && (addressExpanded.value = !addressExpanded.value)}
                    >
                      <span
                        id={addressId}
                        ref={addressText}
                        class={['block min-w-0 select-text', addressExpanded.value
                          ? '[overflow-wrap:anywhere] whitespace-normal'
                          : ['overflow-hidden whitespace-nowrap', addressOverflows.value && 'mask-[linear-gradient(to_right,#000_calc(100%_-_3rem),transparent)]']]}
                      >
                        {props.url}
                      </span>
                      {addressOverflows.value
                        ? (
                            <Icon
                              name={I.EXPAND}
                              size="sm"
                              aria-hidden="true"
                              class={['text-base-content pointer-events-none absolute top-2 right-0', addressExpanded.value && 'rotate-180']}
                            />
                          )
                        : null}
                    </Address>
                  </dd>
                </div>
              )
            : null}
        </dl>
      )
    }
  },
})
