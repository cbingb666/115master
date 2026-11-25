import type { UploadEntry } from '@/uploads/queue'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showLogin } from '@/app/login'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { ALL_FILES_LABEL } from '@/constants'
import { useUserAqStore } from '@/store/userAq'
import { dropped, picked } from '@/uploads/entries'
import { active } from '@/uploads/presentation'
import { uploads } from '@/uploads/runtime'
import UploadDialog from './UploadDialog'
import UploadPanel from './UploadPanel'
import UploadWindow from './UploadWindow'

const UploadHost = defineComponent({
  name: 'UploadHost',
  setup() {
    const router = useRouter()
    const browser = useFileBrowserDialog()
    const user = useUserAqStore()
    const uid = computed(() => String(user.state?.data?.uid ?? ''))
    const files = ref<HTMLInputElement>()
    const working = ref(false)
    const uploadOpen = ref(false)
    const entries = shallowRef<UploadEntry[]>([])
    const picking = ref(false)
    const submitting = ref(false)
    let selection = 0
    let inputSelection = 0
    const notice = ref('')
    const busy = computed(() => working.value || !!uploads.scanning.value || !uploads.ready.value)

    watch(uid, value => void uploads.connect(value).catch(fail), { immediate: true })
    watch(uploads.open, (value) => {
      if (value && !uploads.ready.value)
        void uploads.connect(uid.value).catch(fail)
    })
    useEventListener(window, 'beforeunload', (event) => {
      if (!working.value && !uploads.scanning.value && !uploads.tasks.value.some(active))
        return
      event.preventDefault()
      event.returnValue = ''
    })

    function fail(error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError')
        return
      uploads.error.value = error instanceof Error ? error.message : String(error)
    }

    async function act<T>(action: () => Promise<T>): Promise<{ value: T } | undefined> {
      working.value = true
      try {
        return { value: await action() }
      }
      catch (error) { fail(error) }
      finally { working.value = false }
    }

    function openUpload() {
      selection++
      entries.value = []
      notice.value = ''
      if (uploads.ready.value)
        uploads.error.value = ''
      uploadOpen.value = true
    }

    function closeUpload(open: boolean) {
      if (submitting.value)
        return
      uploadOpen.value = open
      if (!open) {
        selection++
        entries.value = []
        picking.value = false
      }
    }

    async function submit() {
      if (busy.value || picking.value || !entries.value.length)
        return
      const current = selection
      if (!uploads.location.value.value) {
        await changeTarget()
        if (!uploads.location.value.value || current !== selection || !uploadOpen.value)
          return
      }
      const target = uploads.location.value.value
      const pending = entries.value
      submitting.value = true
      const result = await act(() => uploads.enqueue(pending, target.cid, target.label))
      submitting.value = false
      if (result) {
        uploads.error.value = ''
        closeUpload(false)
      }
    }

    async function chooseFiles() {
      if (busy.value || picking.value)
        return
      const current = selection
      picking.value = true
      try {
        const selected = await picked()
        if (current !== selection || !uploadOpen.value)
          return
        if (!selected) {
          inputSelection = current
          files.value?.click()
          return
        }
        if (selected.length)
          entries.value = selected
      }
      catch (error) {
        if (current === selection)
          fail(error)
      }
      finally {
        if (current === selection)
          picking.value = false
      }
    }

    function changed(event: Event) {
      const input = event.target
      if (!(input instanceof HTMLInputElement))
        return
      const selected = Array.from(input.files ?? []).map(file => ({ path: file.webkitRelativePath || file.name, file }))
      input.value = ''
      if (inputSelection === selection && uploadOpen.value && selected.length)
        entries.value = selected
    }

    async function drop(event: DragEvent) {
      if (busy.value || picking.value)
        return
      const current = selection
      try {
        const selected = await uploads.scan(progress => dropped(event.dataTransfer!, progress))
        if (current === selection && uploadOpen.value && selected?.length)
          entries.value = selected
      }
      catch (error) {
        if (current === selection)
          fail(error)
      }
    }

    async function changeTarget() {
      const current = selection
      const selectionResult = await act(() => browser.pick({ intent: 'upload', initialCid: uploads.target.value }))
      const result = selectionResult?.value
      if (result && current === selection && uploadOpen.value) {
        uploads.location.selected.value = { cid: result.cid, label: result.path.map(item => item.name).join(' / ') || ALL_FILES_LABEL }
      }
    }

    async function retry(id?: string, batch?: string, ids?: string[]) {
      const task = uploads.tasks.value.find(task => task.id === id)
      if (task?.remedy === 'relogin') {
        showLogin(task.error || '请重新登录后重试上传')
        return
      }
      await act(() => uploads.retry(id, batch, ids))
    }

    async function restart(id: string, acknowledged?: boolean) {
      const result = await act(() => uploads.restart(id, acknowledged))
      if (result?.value)
        notice.value = '已创建新的上传任务，目标目录保持不变。'
    }

    return () => (
      <>
        <UploadWindow open={uploads.open.value} onUpdate:open={open => uploads.open.value = open}>
          <UploadPanel
            tasks={uploads.tasks.value}
            busy={busy.value}
            ready={uploads.ready.value}
            error={uploads.error.value}
            notice={notice.value}
            onUpload={openUpload}
            onClose={() => uploads.open.value = false}
            onPause={(id, batch, ids) => act(() => uploads.pause(id, batch, ids))}
            onResume={(id, batch, ids) => act(() => uploads.resume(id, batch, ids))}
            onRetry={retry}
            onCancel={(id, batch, ids) => act(() => uploads.cancel(id, batch, ids))}
            onRestart={restart}
            onForget={id => act(() => uploads.forget(id))}
            onClear={status => act(() => uploads.clear(status))}
            onCheck={() => act(() => uploads.connect(uid.value))}
            onAuthorize={(batch, id) => act(() => uploads.authorize(batch, id))}
            onOpen={(cid) => {
              uploads.open.value = false
              void router.push(`/drive/${cid}`)
            }}
          />
        </UploadWindow>
        <UploadDialog
          open={uploadOpen.value}
          entries={entries.value}
          destination={uploads.label.value}
          customTarget={!!uploads.location.selected.value}
          busy={busy.value || picking.value}
          ready={uploads.ready.value}
          submitting={submitting.value}
          scanning={uploads.scanning.value}
          error={uploads.error.value}
          onUpdate:open={closeUpload}
          onFiles={chooseFiles}
          onDrop={drop}
          onTarget={changeTarget}
          onFollow={() => uploads.location.selected.value = null}
          onSubmit={submit}
          onCheck={() => act(() => uploads.connect(uid.value))}
        />
        <input ref={files} type="file" multiple class="hidden" aria-label="选择上传文件" onChange={changed} />
      </>
    )
  },
})

export default UploadHost
