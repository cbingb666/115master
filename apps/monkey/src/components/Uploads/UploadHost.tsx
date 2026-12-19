import type { UploadDraftItem } from '@/uploads/entries'
import type { UploadFeedback } from '@/uploads/presentation'
import type { UploadEntry } from '@/uploads/queue'
import { useEventListener } from '@vueuse/core'
import { computed, defineComponent, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { showLogin } from '@/app/login'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { ALL_FILES_LABEL } from '@/constants'
import { useUserAqStore } from '@/store/userAq'
import { destinationIssue } from '@/transfers/destination'
import { createDestination } from '@/uploads/destination'
import { createUploadDraftItems, dropped, picked } from '@/uploads/entries'
import { active } from '@/uploads/presentation'
import { uploads } from '@/uploads/runtime'
import { takeUploadTarget } from './openUploadDialog'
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
    const folder = ref<HTMLInputElement>()
    const working = ref(false)
    const items = shallowRef<UploadDraftItem[]>([])
    const picking = ref(false)
    const submitting = ref(false)
    let selection = 0
    let inputSelection = 0
    let feedbackId = 0
    let openPanelAfterClose = false
    const panelFeedback = shallowRef<UploadFeedback | null>(null)
    const dialogFeedback = shallowRef<UploadFeedback | null>(null)
    const initial = shallowRef<ReturnType<typeof takeUploadTarget>>()
    const retryError = ref('')
    const destination = createDestination()
    watch([items, destination.value], () => retryError.value = '', { flush: 'sync' })
    const busy = computed(() => working.value || !!uploads.scanning.value || !uploads.ready.value)
    const checkable = computed(() => !uploads.ready.value && !!uploads.error.value)

    function notify(target: typeof panelFeedback, type: UploadFeedback['type'], message: string) {
      target.value = { id: ++feedbackId, type, message }
    }

    watch(uid, (value) => {
      panelFeedback.value = null
      dialogFeedback.value = null
      void uploads.connect(value).catch(fail)
    }, { immediate: true })
    watch(uploads.error, (message) => {
      if (!message)
        return
      if (submitting.value && initial.value)
        retryError.value = message
      else if (uploads.dialogOpen.value)
        notify(dialogFeedback, 'error', message)
      else if (uploads.open.value)
        notify(panelFeedback, 'error', message)
    }, { immediate: true, flush: 'sync' })
    watch(uploads.dialogOpen, (value) => {
      selection++
      items.value = []
      initial.value = takeUploadTarget()
      const directory = initial.value?.directory
      destination.current.value = directory
        ? { cid: directory.cid, label: directory.path.map(item => item.name).join(' / ') }
        : initial.value ? null : uploads.location.current.value
      destination.reset()
      retryError.value = ''
      dialogFeedback.value = null
      if (value) {
        openPanelAfterClose = false
        if (uploads.ready.value)
          uploads.error.value = ''
        else if (uploads.error.value)
          notify(dialogFeedback, 'error', uploads.error.value)
        else
          void uploads.connect(uid.value).catch(fail)
        return
      }
      picking.value = false
      if (uploads.ready.value)
        uploads.error.value = ''
    }, { flush: 'sync', immediate: uploads.dialogOpen.value })
    watch(uploads.open, (value) => {
      if (!value) {
        panelFeedback.value = null
        if (uploads.ready.value)
          uploads.error.value = ''
        return
      }
      if (!uploads.ready.value)
        void uploads.connect(uid.value).catch(fail)
      else if (uploads.error.value)
        notify(panelFeedback, 'error', uploads.error.value)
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
      if (uploads.ready.value)
        uploads.error.value = ''
      working.value = true
      try {
        return { value: await action() }
      }
      catch (error) { fail(error) }
      finally { working.value = false }
    }

    function check() {
      uploads.error.value = ''
      return act(() => uploads.connect(uid.value))
    }

    function openUpload() {
      uploads.dialogOpen.value = true
    }

    function closeUpload(open: boolean) {
      if (submitting.value)
        return
      uploads.dialogOpen.value = open
    }

    function handleDialogClosed() {
      if (!openPanelAfterClose)
        return
      openPanelAfterClose = false
      uploads.open.value = true
    }

    function append(selected: readonly UploadEntry[]) {
      if (!selected.length)
        return
      items.value = [...items.value, ...createUploadDraftItems(selected)]
    }

    function removeItem(id: string) {
      if (busy.value || picking.value)
        return
      items.value = items.value.filter(item => item.id !== id)
    }

    async function submit() {
      if (busy.value || picking.value || !items.value.length)
        return
      const target = destination.value.value
      if (!target)
        return
      retryError.value = ''
      const pending = items.value.flatMap(item => item.entries)
      submitting.value = true
      const current = selection
      const result = await act(async () => {
        const entry = initial.value
        if (entry) {
          const issue = await destinationIssue(entry.source, target.cid, target.label)
          if (current !== selection)
            return false
          if (issue) {
            initial.value = { ...entry, error: issue, directory: null }
            destination.current.value = null
            destination.reset()
            return false
          }
        }
        await uploads.enqueue(pending, target.cid, target.label)
        return true
      })
      submitting.value = false
      if (current === selection && result?.value) {
        uploads.error.value = ''
        if (!uploads.open.value)
          openPanelAfterClose = true
        closeUpload(false)
      }
    }

    async function chooseFiles() {
      if (busy.value || picking.value)
        return
      if (uploads.ready.value)
        uploads.error.value = ''
      const current = selection
      picking.value = true
      try {
        const selected = await picked()
        if (current !== selection || !uploads.dialogOpen.value)
          return
        if (!selected) {
          inputSelection = current
          files.value?.click()
          return
        }
        append(selected)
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
      if (inputSelection === selection && uploads.dialogOpen.value)
        append(selected)
    }

    async function drop(event: DragEvent) {
      if (busy.value || picking.value)
        return
      if (uploads.ready.value)
        uploads.error.value = ''
      const current = selection
      try {
        const selected = await uploads.scan(progress => dropped(event.dataTransfer!, progress))
        if (current === selection && uploads.dialogOpen.value && selected?.length)
          append(selected)
      }
      catch (error) {
        if (current === selection)
          fail(error)
      }
    }

    async function changeTarget() {
      const current = selection
      const selectionResult = await act(() => browser.pick({
        intent: 'upload',
        initialCid: destination.value.value?.cid ?? '0',
        ...initial.value && { transfer: true, blocked: initial.value.blocked },
      }))
      const result = selectionResult?.value
      if (result && current === selection && uploads.dialogOpen.value) {
        destination.choose({ cid: result.cid, label: result.path.map(item => item.name).join(' / ') || ALL_FILES_LABEL })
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
        notify(panelFeedback, 'success', '已创建新的上传任务，目标目录保持不变。')
    }

    return () => (
      <>
        <UploadWindow open={uploads.open.value} onUpdate:open={open => uploads.open.value = open}>
          <UploadPanel
            tasks={uploads.tasks.value}
            busy={busy.value}
            checkable={checkable.value}
            feedback={panelFeedback.value}
            onUpload={openUpload}
            onClose={() => uploads.open.value = false}
            onPause={(id, batch, ids) => act(() => uploads.pause(id, batch, ids))}
            onResume={(id, batch, ids) => act(() => uploads.resume(id, batch, ids))}
            onRetry={retry}
            onCancel={(id, batch, ids) => act(() => uploads.cancel(id, batch, ids))}
            onRestart={restart}
            onForget={id => act(() => uploads.forget(id))}
            onClear={status => act(() => uploads.clear(status))}
            onCheck={check}
            onAuthorize={(batch, id) => act(() => uploads.authorize(batch, id))}
            onOpen={(cid) => {
              uploads.open.value = false
              void router.push(`/drive/${cid}`)
            }}
          />
        </UploadWindow>
        <UploadDialog
          open={uploads.dialogOpen.value}
          items={items.value}
          destination={destination.value.value?.label ?? null}
          source={initial.value?.source ?? 'current'}
          manual={!!destination.selected.value}
          targetError={destination.value.value ? undefined : initial.value?.error || '此页面没有唯一的保存目录，请选择上传目录'}
          retryError={retryError.value}
          canResetTarget={destination.canFollowCurrent.value}
          busy={busy.value || picking.value}
          submitting={submitting.value}
          scanning={uploads.scanning.value}
          checkable={checkable.value}
          feedback={dialogFeedback.value}
          onUpdate:open={closeUpload}
          onFiles={chooseFiles}
          onFolder={() => {
            inputSelection = selection
            folder.value?.click()
          }}
          onDrop={drop}
          onRemove={removeItem}
          onTarget={changeTarget}
          onFollow={destination.reset}
          onSubmit={submit}
          onCheck={check}
          onClosed={handleDialogClosed}
        />
        <input ref={folder} type="file" multiple {...{ webkitdirectory: '' }} class="hidden" aria-label="选择上传文件夹" onChange={changed} />
        <input ref={files} type="file" multiple class="hidden" aria-label="选择上传文件" onChange={changed} />
      </>
    )
  },
})

export default UploadHost
