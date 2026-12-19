import type { PropType } from 'vue'
import type { UploadFeedback } from '@/uploads/presentation'
import type { UploadEntry } from '@/uploads/queue'
import { Button, Dialog } from '@115master/ui'
import { defineComponent, watch } from 'vue'
import { ToastContainer, useToast } from '@/components/Toast'
import UploadDropzone from './UploadDropzone'
import UploadForm from './UploadForm'

const UploadDialogToast = defineComponent({
  name: 'UploadDialogToast',
  props: {
    feedback: { type: Object as PropType<UploadFeedback | null>, default: null },
  },
  setup(props) {
    const toast = useToast()
    watch(() => props.feedback, (feedback) => {
      if (feedback)
        toast[feedback.type](feedback.message)
    }, { immediate: true })
    return () => null
  },
})

const UploadDialog = defineComponent({
  name: 'UploadDialog',
  props: {
    open: { type: Boolean, required: true },
    entries: { type: Array as PropType<readonly UploadEntry[]>, default: () => [] },
    destination: { type: String as PropType<string | null>, default: null },
    canResetTarget: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    submitting: { type: Boolean, default: false },
    scanning: { type: Object as PropType<{ files: number, folders: number } | null>, default: null },
    checkable: { type: Boolean, default: false },
    feedback: { type: Object as PropType<UploadFeedback | null>, default: null },
  },
  emits: {
    'update:open': (_open: boolean) => true,
    'files': () => true,
    'drop': (_event: DragEvent) => true,
    'target': () => true,
    'follow': () => true,
    'submit': () => true,
    'check': () => true,
  },
  setup(props, { emit }) {
    return () => (
      <Dialog open={props.open} title="上传" size="lg" closeOnEscape={!props.submitting} closeOnBackdrop={!props.submitting} closeOnSwipe={!props.submitting} onUpdate:open={open => emit('update:open', open)}>
        {{
          default: () => (
            <ToastContainer>
              <UploadDialogToast feedback={props.feedback} />
              <UploadDropzone onFiles={event => emit('drop', event)}>
                <div class="flex flex-col gap-4">
                  <UploadForm entries={props.entries} destination={props.destination} canResetTarget={props.canResetTarget} busy={props.busy} onFiles={() => emit('files')} onTarget={() => emit('target')} onFollow={() => emit('follow')} />
                  {props.entries.some(entry => entry.file && !entry.source) && <p class="ui-text-muted text-sm">上传期间请保持当前页面打开。</p>}
                  {props.scanning && <p role="status" class="text-primary text-sm">{`正在读取文件夹，已发现 ${props.scanning.files} 个文件、${props.scanning.folders} 个文件夹…`}</p>}
                  {props.checkable && <Button variant="soft" size="sm" class="self-start sm:rounded-lg" onClick={() => emit('check')}>重新检查</Button>}
                </div>
              </UploadDropzone>
            </ToastContainer>
          ),
          actions: () => (
            <>
              <Button variant="ghost" disabled={props.submitting} onClick={() => emit('update:open', false)}>取消</Button>
              <Button color="primary" variant="solid" loading={props.submitting} disabled={props.busy || !props.entries.length} onClick={() => emit('submit')}>上传</Button>
            </>
          ),
        }}
      </Dialog>
    )
  },
})

export default UploadDialog
