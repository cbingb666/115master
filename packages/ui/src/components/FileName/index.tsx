import type { InjectionKey, PropType, SlotsType, VNodeChild } from 'vue'
import { computed, defineComponent, inject } from 'vue'
import { getFileNameWrapParts, splitFileName, splitFileNameForMatch } from './fileName'

/** 封闭 Shadow DOM 内的文字仍可能被宿主通过页面查找选中。 */
export const privateFileTextKey: InjectionKey<boolean> = Symbol('privateFileText')

export interface FileNamePart {
  text: string
  start: number
  end: number
}

export interface FileNameMatchRange {
  start: number
  end: number
}

const lineClamp = {
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
} as const

export default defineComponent({
  name: 'FileName',
  props: {
    name: { type: String, required: true },
    title: { type: [String, Boolean] as PropType<string | false>, default: undefined },
    directory: Boolean,
    lines: { type: Number as PropType<0 | 1 | 2 | 3 | 4>, default: 1 },
    truncate: { type: String as PropType<'middle' | 'end'>, default: 'middle' },
    matchRange: { type: Object as PropType<FileNameMatchRange | null>, default: null },
  },
  slots: Object as SlotsType<{
    default: (part: FileNamePart) => VNodeChild
  }>,
  setup(props, { slots }) {
    const isolated = inject(privateFileTextKey, false)
    const parts = computed(() => splitFileName(props.name, { directory: props.directory }))
    const matchSplit = computed(() => {
      if (props.lines !== 1 || props.truncate !== 'middle' || !props.matchRange)
        return null
      return splitFileNameForMatch(props.name, props.matchRange.start, props.matchRange.end, {
        directory: props.directory,
      })
    })
    const wrapParts = computed(() => getFileNameWrapParts(props.name, { directory: props.directory }))
    const renderPart = (text: string, start: number) => {
      const content = slots.default?.({ text, start, end: start + text.length }) ?? text
      return isolated ? <span inert>{content}</span> : content
    }

    function renderWrapPart(part: (typeof wrapParts.value)[number]) {
      switch (part.kind) {
        case 'join':
          return <span key={part.offset} class="app-file-name-join" aria-hidden="true" />
        case 'break':
          return <wbr key={part.offset} />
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
      if (props.lines === 0) {
        return (
          <span {...attrs} class={['app-file-name app-file-name-wrap block', props.directory && 'text-balance']}>
            {wrapParts.value.map(renderWrapPart)}
          </span>
        )
      }
      if (props.lines !== 1) {
        return (
          <span {...attrs} class={['app-file-name app-file-name-wrap', lineClamp[props.lines], props.directory && 'text-balance']}>
            {wrapParts.value.map(renderWrapPart)}
          </span>
        )
      }
      if (props.truncate === 'end') {
        return <span {...attrs} class="app-file-name block truncate">{renderPart(props.name, 0)}</span>
      }

      const matched = matchSplit.value
      if (matched) {
        const matchOffset = matched.before.length
        const afterOffset = matchOffset + matched.match.length
        const tailOffset = afterOffset + matched.after.length
        return (
          <span {...attrs} class="app-file-name flex overflow-hidden">
            {matched.before && <span class="min-w-0 shrink-[2] truncate">{renderPart(matched.before, 0)}</span>}
            <span class="max-w-[55%] min-w-0 shrink-0 truncate">{renderPart(matched.match, matchOffset)}</span>
            {matched.after && <span class="min-w-0 shrink truncate">{renderPart(matched.after, afterOffset)}</span>}
            {matched.tail && <bdi class="app-file-name-tail max-w-[45%]">{renderPart(matched.tail, tailOffset)}</bdi>}
          </span>
        )
      }

      const { start, end } = parts.value
      if (!start || !end)
        return <span {...attrs} class="app-file-name block truncate">{renderPart(props.name, 0)}</span>

      return (
        <span {...attrs} class="app-file-name flex overflow-hidden">
          <span class="min-w-0 truncate">{renderPart(start, 0)}</span>
          <bdi class="app-file-name-tail">{renderPart(end, start.length)}</bdi>
        </span>
      )
    }
  },
})
