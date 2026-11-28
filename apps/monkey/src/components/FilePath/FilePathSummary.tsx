import type { PropType } from 'vue'
import { computed, defineComponent } from 'vue'
import FileName from '@/components/FileName'

export default defineComponent({
  name: 'FilePathSummary',
  props: {
    segments: {
      type: Array as PropType<readonly string[]>,
      required: true,
    },
    title: {
      type: [String, Boolean] as PropType<string | false>,
      default: undefined,
    },
    separator: {
      type: String,
      default: ' / ',
    },
  },
  setup(props) {
    const cleaned = computed(() => props.segments.map(segment => segment.trim()).filter(Boolean))
    const fullPath = computed(() => cleaned.value.join(props.separator))
    const resolvedTitle = computed(() => props.title === false ? undefined : props.title ?? fullPath.value)

    return () => {
      const items = cleaned.value
      if (items.length === 0)
        return null

      if (items.length === 1)
        return <FileName name={items[0]} directory title={props.title} />

      if (items.length === 2) {
        return (
          <span class="flex max-w-full min-w-0 items-center" dir="auto" title={resolvedTitle.value} aria-label={fullPath.value}>
            <FileName class="max-w-[40%] min-w-0 shrink" name={items[0]} directory truncate="end" title={false} />
            <span aria-hidden="true" class="shrink-0 whitespace-pre">{props.separator}</span>
            <FileName class="min-w-0 flex-1" name={items[1]} directory title={false} />
          </span>
        )
      }

      return (
        <span class="flex max-w-full min-w-0 items-center" dir="auto" title={resolvedTitle.value} aria-label={fullPath.value}>
          <FileName class="max-w-[32%] min-w-0 shrink" name={items[0]} directory truncate="end" title={false} />
          <span aria-hidden="true" class="shrink-0 whitespace-pre">{`${props.separator}…${props.separator}`}</span>
          <FileName class="min-w-0 flex-1" name={items[items.length - 1]} directory title={false} />
        </span>
      )
    }
  },
})
