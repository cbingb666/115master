import type { PropType } from 'vue'
import type { TransferTarget } from '@/components/TransferDestination/target'
import type { UploadDraftItem } from '@/uploads/entries'
import type { UploadFeedback } from '@/uploads/presentation'
import { Button, Dialog, useToast } from '@115master/ui'
import { defineComponent, watch } from 'vue'
import UploadDropzone from './UploadDropzone'
import UploadForm from './UploadForm'

const UploadDialog = defineComponent({
  name: 'UploadDialog',
  props: {
    open: { type: Boolean, required: true },
    items: { type: Array as PropType<readonly UploadDraftItem[]>, default: () => [] },
    destination: { type: String as PropType<string | null>, default: null },
    source: String as PropType<TransferTarget['source']>,
    manual: Boolean,
    targetError: String,
    canResetTarget: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    retryError: String,
    submitting: { type: Boolean, default: false },
    scanning: { type: Object as PropType<{ files: number, folders: number } | null>, default: null },
    checkable: { type: Boolean, default: false },
    feedback: { type: Object as PropType<UploadFeedback | null>, default: null },
  },
  emits: {
    'update:open': (_open: boolean) => true,
    'folder': () => true,
    'files': () => true,
    'drop': (_event: DragEvent) => true,
    'remove': (_id: string) => true,
    'target': () => true,
    'follow': () => true,
    'submit': () => true,
    'check': () => true,
    'closed': () => true,
  },
  setup(props, { emit }) {
    const toast = useToast()
    watch(() => props.feedback, (feedback) => {
      if (feedback)
        toast[feedback.type](feedback.message)
    }, { immediate: true })

    return () => (
      <Dialog open={props.open} title="上传" size="lg" closeOnEscape={!props.submitting} closeOnBackdrop={!props.submitting} closeOnSwipe={!props.submitting} onUpdate:open={open => emit('update:open', open)} onClosed={() => emit('closed')}>
        {{
          default: () => (
            <UploadDropzone onFiles={event => emit('drop', event)}>
              <div class="flex flex-col gap-4">
                <UploadForm
                  items={props.items}
                  destination={props.destination}
                  source={props.source}
                  manual={props.manual}
                  targetError={props.targetError}
                  canResetTarget={props.canResetTarget}
                  busy={props.busy}
                  onFiles={() => emit('files')}
                  onFolder={() => emit('folder')}
                  onRemove={id => emit('remove', id)}
                  onTarget={() => emit('target')}
                  onFollow={() => emit('follow')}
                />
                {props.retryError && <p role="alert" class="bg-error/10 text-error rounded-lg p-2 text-sm">{`${props.retryError}。已保留内容和目录，请重试。`}</p>}
                {props.items.some(item => item.entries.some(entry => entry.file && !entry.source)) && <p class="ui-text-muted text-sm">上传期间请保持当前页面打开。</p>}
                {props.scanning && <p role="status" class="text-primary text-sm">{`正在读取文件夹，已发现 ${props.scanning.files} 个文件、${props.scanning.folders} 个文件夹…`}</p>}
                {props.checkable && <Button variant="soft" size="sm" class="self-start sm:rounded-lg" onClick={() => emit('check')}>重新检查</Button>}
              </div>
            </UploadDropzone>
          ),
          actions: () => (
            <>
              <Button variant="ghost" disabled={props.submitting} onClick={() => emit('update:open', false)}>取消</Button>
              <Button color="primary" variant="solid" loading={props.submitting} disabled={props.busy || !props.items.length || !props.destination} onClick={() => emit('submit')}>
                {props.retryError ? '重试' : props.items.length ? `上传（${props.items.length}）` : '上传'}
              </Button>
            </>
          ),
        }}
      </Dialog>
    )
  },
})

export default UploadDialog
