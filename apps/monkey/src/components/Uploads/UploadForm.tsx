import type { PropType } from 'vue'
import type { TransferTarget } from '@/components/TransferDestination/target'
import type { UploadDraftItem } from '@/uploads/entries'
import { Button, FileName, scrollbar } from '@115master/ui'
import { defineComponent } from 'vue'
import TransferDestination from '@/components/TransferDestination/TransferDestination'
import { I, Icon } from '@/icons'

const UploadForm = defineComponent({
  name: 'UploadForm',
  props: {
    items: { type: Array as PropType<readonly UploadDraftItem[]>, default: () => [] },
    busy: { type: Boolean, default: false },
    destination: { type: String as PropType<string | null>, default: null },
    source: String as PropType<TransferTarget['source']>,
    manual: Boolean,
    targetError: String,
    canResetTarget: { type: Boolean, default: false },
  },
  emits: {
    folder: () => true,
    files: () => true,
    remove: (_id: string) => true,
    target: () => true,
    follow: () => true,
  },
  setup(props, { emit }) {
    return () => (
      <div class="flex flex-col gap-3 sm:gap-4">
        <TransferDestination
          upload
          source={props.source}
          manual={props.manual}
          canReset={props.canResetTarget}
          disabled={props.busy}
          segments={props.destination?.split(' / ') ?? []}
          error={props.targetError}
          onChange={() => emit('target')}
          onReset={() => emit('follow')}
        />
        <div class="rounded-field flex w-full flex-col items-center gap-2.5 bg-(--ui-field-surface) px-4 py-5 text-center sm:rounded-lg">
          <Icon name={I.FILE_UPLOAD} size="custom" class="text-primary size-8 shrink-0" aria-hidden="true" />
          <p class="text-sm font-medium">拖入文件或文件夹</p>
          <div class="flex shrink-0 items-center gap-2">
            <Button color="primary" variant="solid" size="sm" class="shrink-0 px-4 sm:rounded-lg" disabled={props.busy} onClick={() => emit('files')}>选择文件</Button>
            <Button color="primary" variant="ghost" size="sm" class="sm:rounded-lg" disabled={props.busy} onClick={() => emit('folder')}>选择文件夹</Button>
          </div>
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
