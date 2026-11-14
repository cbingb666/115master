import type { PropType, SlotsType } from 'vue'
import type { SubtitleTextIntegrity } from '../types'
import { computed, defineComponent } from 'vue'
import { subtitleSourceLabel } from '@/components/SubtitlePreview/subtitleSourceLabel'
import { clsx } from '@/utils/clsx'

const styles = clsx({
  root: 'flex min-w-0 flex-1 items-start gap-2',
  itemContent: 'flex min-w-0 flex-1 flex-col gap-0.5',
  firstLine: 'flex items-center gap-1.5',
  secondLine: 'ui-text-muted flex min-w-0 items-center gap-1 text-xs font-normal',
  label: 'focus-visible:outline-primary max-w-full min-w-0 truncate text-sm leading-5 font-normal focus-visible:outline-2',
})

export default defineComponent({
  props: {
    label: { type: String, required: true },
    format: String,
    source: String,
    textIntegrity: Object as PropType<SubtitleTextIntegrity>,
    selected: Boolean,
    previewDisabled: Boolean,
    previewType: { type: String as PropType<'list' | 'search'>, required: true },
    previewId: { type: String, required: true },
  },
  emits: { preview: () => true },
  slots: Object as SlotsType<{ 'meta-action'?: () => unknown }>,
  setup(props, { emit, slots }) {
    const sourceLabel = computed(() => subtitleSourceLabel(props.source))
    return () => (
      <div class={[styles.root, 'h-17 px-4 py-3']}>
        <div class={styles.itemContent}>
          <div class={styles.firstLine}>
            <button type="button" class={[styles.label, props.selected && 'text-primary', 'x-player-subtitle-select x-player-subtitle-label text-left']} title={props.label} aria-label={`查看 ${props.label}`} disabled={props.previewDisabled} data-app-subtitle-preview={props.previewType === 'list' ? props.previewId : undefined} data-app-search-preview={props.previewType === 'search' ? props.previewId : undefined} onClick={() => emit('preview')}>
              {props.label}
            </button>
          </div>
          <div class={styles.secondLine}>
            {props.format ? <span class="badge badge-sm bg-base-content/20 text-base-content shrink-0 border-0">{props.format.toUpperCase()}</span> : null}
            {props.source ? <span class="badge badge-sm bg-base-content/20 text-base-content min-w-0 truncate border-0">{sourceLabel.value}</span> : null}
            {props.textIntegrity?.kind === 'replacement-characters' && <span class="badge badge-sm badge-warning shrink-0 border-0">文字可能损坏</span>}
            {slots['meta-action']?.()}
          </div>
        </div>
      </div>
    )
  },
})
