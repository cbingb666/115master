import type { PropType } from 'vue'
import type { UploadEntry } from '@/uploads/queue'
import { Button, Dialog } from '@115master/ui'
import { defineComponent } from 'vue'
import UploadDropzone from './UploadDropzone'
import UploadForm from './UploadForm'

const UploadDialog = defineComponent({
  name: 'UploadDialog',
  props: {
    open: { type: Boolean, required: true },
    entries: { type: Array as PropType<readonly UploadEntry[]>, default: () => [] },
    destination: { type: String, default: '请选择上传目录' },
    customTarget: { type: Boolean, default: false },
    busy: { type: Boolean, default: false },
    ready: { type: Boolean, default: true },
    submitting: { type: Boolean, default: false },
    scanning: { type: Object as PropType<{ files: number, folders: number } | null>, default: null },
    error: { type: String, default: '' },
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
            <UploadDropzone onFiles={event => emit('drop', event)}>
              <div class="flex flex-col gap-4">
                <UploadForm entries={props.entries} destination={props.destination} customTarget={props.customTarget} busy={props.busy} onFiles={() => emit('files')} onTarget={() => emit('target')} onFollow={() => emit('follow')} />
                {props.entries.some(entry => entry.file && !entry.source) && <p class="ui-text-muted text-sm">上传期间请保持当前页面打开。</p>}
                {props.scanning && <p role="status" class="text-primary text-sm">{`正在读取文件夹，已发现 ${props.scanning.files} 个文件、${props.scanning.folders} 个文件夹…`}</p>}
                {props.error && (
                  <p role="alert" class="text-error text-sm break-words">
                    {props.error}
                    {' '}
                    {!props.ready && <button type="button" class="underline" onClick={() => emit('check')}>重新检查</button>}
                  </p>
                )}
              </div>
            </UploadDropzone>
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
