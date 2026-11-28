import type { PropType } from 'vue'
import type { UploadEntry } from '@/uploads/queue'
import { Button, scrollbar } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import FileName from '@/components/FileName'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { ALL_FILES_LABEL } from '@/constants'
import { I, Icon } from '@/icons'

const UploadForm = defineComponent({
  name: 'UploadForm',
  props: {
    entries: { type: Array as PropType<readonly UploadEntry[]>, default: () => [] },
    busy: { type: Boolean, default: false },
    destination: { type: String, default: '请选择上传目录' },
    customTarget: { type: Boolean, default: false },
  },
  emits: {
    files: () => true,
    target: () => true,
    follow: () => true,
  },
  setup(props, { emit }) {
    const items = computed(() => {
      const roots = new Map<string, { name: string, directory: boolean }>()
      for (const entry of props.entries) {
        const name = entry.path.split('/')[0]
        roots.set(name, { name, directory: !entry.file || entry.path !== name })
      }
      return [...roots.values()]
    })
    const destinationParts = computed(() => {
      const parts = props.destination.split('/').map(part => part.trim()).filter(Boolean)
      return { current: parts[parts.length - 1] ?? ALL_FILES_LABEL, parents: parts.slice(0, -1) }
    })
    return () => (
      <div class="flex flex-col gap-4">
        <div class="rounded-field flex w-full flex-col items-center gap-2.5 bg-(--ui-field-surface) px-4 py-5 text-center sm:rounded-lg">
          <Icon name={I.FILE_UPLOAD} size="custom" class="text-primary size-8" aria-hidden="true" />
          <p class="text-sm font-medium">拖入文件或文件夹</p>
          <Button color="primary" variant="solid" size="sm" class="px-4 sm:rounded-lg" disabled={props.busy} onClick={() => emit('files')}>选择文件</Button>
        </div>
        {props.entries.length > 0 && (
          <section aria-label="上传内容" class="flex min-w-0 flex-col gap-2">
            <h3 class="font-medium">上传内容</h3>
            <ul aria-label="待上传内容" class={['flex max-h-40 flex-col gap-2 overflow-y-auto', ...scrollbar()]}>
              {items.value.map(item => (
                <li key={item.name} class="rounded-field flex min-w-0 items-center gap-3 bg-(--ui-field-surface) p-3 sm:rounded-lg">
                  <Icon name={item.directory ? I.FILE_FOLDER : I.DOCUMENT} size="lg" class={['shrink-0 drop-shadow-md', item.directory ? 'text-primary/80' : 'ui-text-muted']} aria-hidden="true" />
                  <FileName class="min-w-0 flex-1 text-sm font-medium" name={item.name} directory={item.directory} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <div role="group" aria-label="上传位置" class="flex flex-col gap-2">
          <div class="flex min-h-8 items-center justify-between gap-2">
            <h3 class="font-medium">上传到</h3>
            {props.customTarget && <Button class="ui-text-muted enabled:hover:text-base-content disabled:text-base-content/25 shrink-0 px-2 font-normal sm:rounded-lg" variant="ghost" size="sm" disabled={props.busy} onClick={() => emit('follow')}>跟随当前目录</Button>}
          </div>
          <button type="button" aria-label={`选择上传目录，当前：${destinationParts.value.current}`} class="app-field-choice rounded-field focus-visible:outline-primary flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:rounded-lg" disabled={props.busy} onClick={() => emit('target')}>
            <Icon name={I.FILE_FOLDER} size="lg" class="text-primary/80 shrink-0 drop-shadow-md" aria-hidden="true" />
            <span class="flex min-w-0 flex-1 flex-col">
              <FileName class="text-sm font-medium" name={destinationParts.value.current} directory />
              {destinationParts.value.parents.length > 0 && <FilePathSummary class="ui-text-muted text-sm" segments={destinationParts.value.parents} />}
            </span>
            <Icon name={I.RIGHT} size="sm" class="text-base-content/40 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  },
})

export default UploadForm
