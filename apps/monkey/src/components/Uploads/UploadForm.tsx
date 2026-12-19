import type { PropType } from 'vue'
import type { UploadDraftItem } from '@/uploads/entries'
import { Button, FileName, scrollbar } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { I, Icon } from '@/icons'
import { splitDestinationPath } from '@/uploads/destination'

const UploadForm = defineComponent({
  name: 'UploadForm',
  props: {
    items: { type: Array as PropType<readonly UploadDraftItem[]>, default: () => [] },
    busy: { type: Boolean, default: false },
    destination: { type: String as PropType<string | null>, default: null },
    canResetTarget: { type: Boolean, default: false },
  },
  emits: {
    files: () => true,
    remove: (_id: string) => true,
    target: () => true,
    follow: () => true,
  },
  setup(props, { emit }) {
    const destinationParts = computed(() => {
      if (!props.destination)
        return null
      const parts = splitDestinationPath(props.destination)
      return parts.current ? parts : null
    })
    return () => (
      <div class="flex flex-col gap-3 sm:gap-4">
        <div role="group" aria-label="上传位置" class="flex flex-col gap-2">
          <div class="flex min-h-8 items-center justify-between gap-2">
            <h3 class="font-medium">上传到</h3>
            {props.canResetTarget && (
              <Button
                class="ui-text-muted enabled:hover:text-base-content disabled:text-base-content/25 shrink-0 gap-1 px-2 font-normal sm:rounded-lg"
                variant="ghost"
                size="sm"
                disabled={props.busy}
                onClick={() => emit('follow')}
              >
                <Icon name={I.RESET} size="xs" aria-hidden="true" />
                恢复当前目录
              </Button>
            )}
          </div>
          <button
            type="button"
            aria-label={destinationParts.value ? `选择上传目录，当前：${destinationParts.value.current}` : '选择上传目录，尚未选择'}
            class="app-field-choice rounded-field focus-visible:outline-primary flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:rounded-lg"
            disabled={props.busy}
            onClick={() => emit('target')}
          >
            <Icon name={I.FILE_FOLDER} size="lg" class={['shrink-0 drop-shadow-md', destinationParts.value ? 'text-primary/80' : 'ui-text-muted']} aria-hidden="true" />
            <span class="flex min-w-0 flex-1 flex-col">
              {destinationParts.value
                ? (
                    <>
                      <FileName class="text-sm font-medium" name={destinationParts.value.current} directory />
                      {destinationParts.value.parents.length > 0 && <FilePathSummary class="ui-text-muted text-sm" segments={destinationParts.value.parents} />}
                    </>
                  )
                : <span class="ui-text-muted text-sm font-medium">请选择上传目录</span>}
            </span>
            <Icon name={I.RIGHT} size="sm" class="text-base-content/40 shrink-0" aria-hidden="true" />
          </button>
        </div>
        <div
          class={[
            'rounded-field flex w-full items-center bg-(--ui-field-surface) sm:rounded-lg',
            props.items.length > 0
              ? 'gap-3 px-3.5 py-3 text-left sm:flex-col sm:gap-2.5 sm:px-4 sm:py-5 sm:text-center'
              : 'flex-col gap-2.5 px-4 py-5 text-center',
          ]}
        >
          <Icon
            name={I.FILE_UPLOAD}
            size="custom"
            class={['text-primary shrink-0', props.items.length > 0 ? 'size-6 sm:size-8' : 'size-8']}
            aria-hidden="true"
          />
          <p class={['text-sm font-medium', props.items.length > 0 && 'min-w-0 flex-1 sm:flex-none']}>拖入文件或文件夹</p>
          <Button color="primary" variant="solid" size="sm" class="shrink-0 px-4 sm:rounded-lg" disabled={props.busy} onClick={() => emit('files')}>选择文件</Button>
        </div>
        {props.items.length > 0 && (
          <section aria-label="上传内容" class="flex min-w-0 flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-medium">上传内容</h3>
              <span class="ui-text-muted text-xs tabular-nums">{`共 ${props.items.length} 项`}</span>
            </div>
            <ul aria-label="待上传内容" class={['flex max-h-36 flex-col gap-2 overflow-y-auto sm:max-h-40', ...scrollbar()]}>
              {props.items.map(item => (
                <li key={item.id} class="rounded-field flex min-w-0 items-center gap-3 bg-(--ui-field-surface) py-2 ps-3 pe-2 sm:rounded-lg">
                  <Icon name={item.directory ? I.FILE_FOLDER : I.DOCUMENT} size="lg" class={['shrink-0 drop-shadow-md', item.directory ? 'text-primary/80' : 'ui-text-muted']} aria-hidden="true" />
                  <FileName class="min-w-0 flex-1 text-sm font-medium" name={item.name} directory={item.directory} />
                  <Button
                    class="ui-text-muted enabled:hover:text-base-content shrink-0"
                    variant="ghost"
                    size="sm"
                    shape="circle"
                    aria-label={`移除 ${item.name}`}
                    title={`移除 ${item.name}`}
                    disabled={props.busy}
                    onClick={() => emit('remove', item.id)}
                  >
                    <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    )
  },
})

export default UploadForm
