import type { PropType } from 'vue'
import type { TransferTarget } from './target'
import { Button } from '@115master/ui'
import { computed, defineComponent, ref, watch } from 'vue'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'TransferDestination',
  props: {
    upload: Boolean,
    source: String as PropType<TransferTarget['source']>,
    manual: Boolean,
    canReset: Boolean,
    disabled: Boolean,
    segments: { type: Array as PropType<readonly string[]>, required: true },
    error: String,
  },
  emits: { change: () => true, reset: () => true },
  setup(props, { emit, slots }) {
    const expanded = ref(false)
    const source = computed(() => props.source === 'global' ? '全局默认' : '当前目录')
    const label = computed(() => props.upload ? '上传' : '保存')
    const path = computed(() => props.segments.join(' › '))
    watch(path, () => expanded.value = false)

    return () => {
      const name = props.segments[props.segments.length - 1]
      const parents = props.segments.slice(0, -1)
      const long = parents.length > 2
      return (
        <div role="group" aria-label={`${label.value}位置`} class="flex min-w-0 basis-full flex-col gap-2 max-sm:[&~.ui-button]:basis-0">
          <div class="flex min-h-8 flex-wrap items-center gap-2">
            <h3 class="font-medium">{`${label.value}到`}</h3>
            {props.source && (
              <span class={['rounded-md px-2 py-1 text-xs', props.manual ? 'bg-secondary/10 text-secondary' : 'bg-primary/10 text-primary']}>
                {props.manual ? '仅本次' : source.value}
              </span>
            )}
            {props.canReset && (
              <Button class="ui-text-muted enabled:hover:text-base-content ms-auto gap-1 px-2 font-normal sm:rounded-lg" variant="ghost" size="sm" disabled={props.disabled} onClick={() => emit('reset')}>
                <Icon name={I.RESET} size="xs" aria-hidden="true" />
                {`恢复${source.value}`}
              </Button>
            )}
          </div>
          <button
            type="button"
            aria-label={`选择${label.value}目录，${name ? `当前：${name}` : '尚未选择'}`}
            title={props.error || path.value}
            class={[
              'rounded-field focus-visible:outline-primary relative flex w-full min-w-0 cursor-pointer items-center gap-2 border-0 p-3 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed sm:gap-3 sm:rounded-lg',
              props.error ? 'bg-error/10 text-error' : 'app-field-choice',
              !props.upload && 'app-cloud-download-destination-card',
            ]}
            disabled={props.disabled}
            onClick={() => emit('change')}
          >
            {props.error
              ? <Icon name={I.STATUS_ERROR} size="lg" class="shrink-0" aria-hidden="true" />
              : slots.default?.() ?? <Icon name={I.FILE_FOLDER} size="lg" class="text-primary/80 shrink-0 drop-shadow-md" aria-hidden="true" />}
            <span class="flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]">
              {props.error || (
                <>
                  <bdi class="font-medium">{name || `请选择${label.value}目录`}</bdi>
                  {parents.length > 0 && (expanded.value || !long
                    ? <span class="ui-text-muted max-h-24 overflow-y-auto">{parents.join(' › ')}</span>
                    : <FilePathSummary class="ui-text-muted" separator=" › " segments={parents} />)}
                </>
              )}
            </span>
            <span class="text-primary flex shrink-0 items-center gap-1">
              {name ? '更改' : '选择目录'}
              <Icon name={I.RIGHT} size="sm" aria-hidden="true" />
            </span>
          </button>
          {props.source === 'global' && props.error && (
            <p class="ui-text-muted text-xs">在这里选择目录仅对本次生效。要设置全局默认目录，请前往偏好设置 → 账号。</p>
          )}
          {long && (
            <Button variant="ghost" color="primary" size="sm" class="self-start font-normal" aria-expanded={expanded.value} onClick={() => expanded.value = !expanded.value}>
              {expanded.value ? '收起路径' : '展开完整路径'}
            </Button>
          )}
        </div>
      )
    }
  },
})
