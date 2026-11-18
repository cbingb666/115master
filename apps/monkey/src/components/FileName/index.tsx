import type { PropType, SlotsType, VNodeChild } from 'vue'
import { computed, defineComponent } from 'vue'
import { getFileNameWrapParts, splitFileName } from '@/utils/fileName'

export interface FileNamePart {
  text: string
  start: number
  end: number
}

const lineClamp = {
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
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
    const parts = computed(() => splitFileName(props.name, { directory: props.directory }))
    const wrapParts = computed(() => getFileNameWrapParts(props.name, { directory: props.directory }))
    const renderPart = (text: string, start: number) => slots.default?.({ text, start, end: start + text.length }) ?? text

    function renderWrapPart(part: (typeof wrapParts.value)[number]) {
      switch (part.kind) {
        case 'join':
          return <span key={part.offset} class="app-file-name-join" aria-hidden="true" />
        case 'break':
          return <wbr key={part.offset} />
        case 'ending':
          return <span class="inline-block max-w-full">{renderPart(part.text, part.start)}</span>
        case 'text':
          return renderPart(part.text, part.start)
      }
    }

    return () => {
      const attrs = {
        'dir': 'auto',
        'title': props.title === false ? undefined : props.title ?? props.name,
        'aria-label': props.name,
      }
      if (props.lines !== 1) {
        return (
          <span {...attrs} class={['app-file-name-wrap max-w-full min-w-0', lineClamp[props.lines], props.directory && 'text-balance']}>
            {wrapParts.value.map(renderWrapPart)}
          </span>
        )
      }
      const { start, end } = parts.value
      if (!start || !end)
        return <span {...attrs} class="block max-w-full min-w-0 truncate">{renderPart(props.name, 0)}</span>

      return (
        <span {...attrs} class="flex max-w-full min-w-0">
          <span class="min-w-0 truncate">{renderPart(start, 0)}</span>
          <span dir="auto" class="app-file-name-tail">{renderPart(end, start.length)}</span>
        </span>
      )
    }
  },
})
