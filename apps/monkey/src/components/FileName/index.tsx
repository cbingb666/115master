import type { PropType, SlotsType, VNodeChild } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, onMounted, ref, shallowRef, watch } from 'vue'
import { splitFileName } from '@/utils/fileName'

export interface FileNamePart {
  text: string
  start: number
  end: number
}

const startClasses = {
  1: 'min-w-0 truncate',
  2: 'line-clamp-2 min-w-0 wrap-anywhere',
  3: 'line-clamp-3 min-w-0 wrap-anywhere',
  4: 'line-clamp-4 min-w-0 wrap-anywhere',
}

export default defineComponent({
  name: 'FileName',
  props: {
    name: { type: String, required: true },
    title: { type: [String, Boolean] as PropType<string | false>, default: undefined },
    directory: Boolean,
    lines: { type: Number as PropType<1 | 2 | 3 | 4>, default: 1 },
  },
  slots: Object as SlotsType<{
    default: (part: FileNamePart) => VNodeChild
  }>,
  setup(props, { slots }) {
    const probe = shallowRef<HTMLElement>()
    const truncated = ref(false)
    function measure() {
      truncated.value = !!probe.value && probe.value.scrollHeight > probe.value.clientHeight
    }
    useResizeObserver(probe, measure)
    onMounted(measure)
    watch(() => [props.name, props.lines, props.directory], measure, { flush: 'post' })
    const parts = computed(() => props.lines > 1 && !truncated.value
      ? { start: props.name, end: '' }
      : splitFileName(props.name, { directory: props.directory }))
    return () => (
      <span class="relative flex max-w-full min-w-0 items-end" title={props.title === false ? undefined : props.title ?? props.name} aria-label={props.name}>
        <span class={startClasses[props.lines]}>
          {slots.default?.({ text: parts.value.start, start: 0, end: parts.value.start.length }) ?? parts.value.start}
        </span>
        {parts.value.end && (
          <span class="shrink-0 whitespace-nowrap">
            {slots.default?.({ text: parts.value.end, start: parts.value.start.length, end: props.name.length }) ?? parts.value.end}
          </span>
        )}
        {props.lines > 1 && (
          <span
            ref={probe}
            aria-hidden="true"
            data-name={props.name}
            class={['pointer-events-none invisible absolute inset-x-0 top-0 before:content-[attr(data-name)]', startClasses[props.lines]]}
          />
        )}
      </span>
    )
  },
})
