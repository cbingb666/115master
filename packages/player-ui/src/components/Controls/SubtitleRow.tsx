import type { ComponentPublicInstance, PropType } from 'vue'
import type { Subtitle } from '../../types'
import { Button, FileName } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import styles from './SubtitleRow.module.css'
import SubtitleUnavailableWarning from './SubtitleUnavailableWarning'

export default defineComponent({
  name: 'SubtitleRow',
  props: {
    item: { type: Object as PropType<Subtitle>, required: true },
    previewType: { type: String as PropType<'list' | 'search'>, required: true },
    index: { type: Number, required: true },
    total: { type: Number, required: true },
    offset: { type: Number, required: true },
    measure: { type: Function as PropType<(el: Element | ComponentPublicInstance | null) => void>, required: true },
    error: String,
  },
  emits: { preview: () => true, apply: () => true, retry: () => true },
  setup(props, { emit }) {
    const { subtitles, rootProps } = usePlayerContext()
    const selected = computed(() => subtitles.current.value?.id === props.item.id)
    const pending = computed(() => subtitles.pending.value?.id === props.item.id)
    const unavailable = computed(() => subtitles.unavailableReason(props.item))

    return () => {
      const { item, index } = props
      const search = props.previewType === 'search'
      return (
        <li
          ref={props.measure}
          data-index={index}
          aria-posinset={index + 1}
          aria-setsize={props.total}
          style={{ transform: `translateY(${props.offset}px)` }}
          class={[
            styles.row,
            'absolute top-0 left-0 grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-1 pr-4',
            selected.value ? 'bg-primary/15 hover:bg-primary/20' : 'hover:bg-(--x-player-subtitle-row-hover)',
            index % 2 === 1 && !selected.value && 'bg-base-content/[0.03]',
          ]}
          data-selected={selected.value}
        >
          <div class="flex h-17 min-w-0 flex-1 items-start gap-2 px-4 py-3">
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <div class="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  class={['max-w-full min-w-0 text-left text-sm leading-5 font-normal enabled:hover:text-primary enabled:hover:underline focus-visible:text-primary focus-visible:underline focus-visible:outline-2 focus-visible:outline-primary', selected.value && 'text-primary']}
                  title={item.label}
                  aria-label={`查看 ${item.label}`}
                  disabled={!search && !item.raw && !item.url}
                  data-app-subtitle-preview={search ? undefined : item.id}
                  data-app-search-preview={search ? item.id : undefined}
                  onClick={() => emit('preview')}
                >
                  <FileName name={item.label} title={false} />
                </button>
              </div>
              <div class="ui-text-muted flex min-w-0 items-center gap-1 text-xs font-normal">
                {item.format && <span class="badge badge-sm bg-base-content/20 text-base-content shrink-0 border-0">{item.format.toUpperCase()}</span>}
                {item.source && <span class="badge badge-sm bg-base-content/20 text-base-content min-w-0 truncate border-0">{rootProps?.subtitleSourceLabel?.(item.source) ?? item.source}</span>}
                {unavailable.value && <SubtitleUnavailableWarning label={item.label} message={unavailable.value} />}
              </div>
            </div>
          </div>
          {!unavailable.value && (
            <Button
              size="sm"
              color="primary"
              variant="solid"
              class={[styles.apply, 'shrink-0 rounded-full focus-visible:-outline-offset-2 aria-disabled:cursor-default aria-disabled:translate-none']}
              aria-label={`使用 ${item.label}`}
              data-app-search-apply={search ? item.id : undefined}
              aria-pressed={selected.value}
              aria-busy={pending.value}
              aria-disabled={pending.value || selected.value}
              onClick={() => emit('apply')}
            >
              {selected.value ? '使用中' : '使用'}
            </Button>
          )}
          {props.error && !unavailable.value && (
            <div class="col-span-full space-y-1 px-2 pb-2">
              <p role="alert" class="text-error text-xs [overflow-wrap:anywhere]">{props.error}</p>
              <Button
                size="sm"
                variant="ghost"
                class="rounded-lg focus-visible:-outline-offset-2"
                aria-label={`重试使用 ${item.label}`}
                onClick={() => emit('retry')}
              >
                重试使用
              </Button>
            </div>
          )}
        </li>
      )
    }
  },
})
