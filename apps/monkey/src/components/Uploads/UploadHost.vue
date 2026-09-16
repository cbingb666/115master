<template>
  <div v-if="route.name !== 'video' && !uploads.open.value" class="ui-z-fab fixed right-4 bottom-24">
    <UploadButton :tasks="uploads.tasks.value" :scanning="uploads.scanning.value" @open="uploads.open.value = true" />
  </div>
  <UploadWindow :open="uploads.open.value" @update:open="uploads.open.value = $event">
    <UploadDropzone :destination="recovery ? '原任务（校验后继续）' : uploads.location.value.value?.label" @files="drop">
      <UploadPanel
        :tasks="uploads.tasks.value" :busy="busy" :ready="uploads.ready.value" :error="uploads.error.value"
        :destination="uploads.label.value" :custom-target="!!uploads.location.selected.value" :scanning="uploads.scanning.value" :recovery="recovery" :notice="notice"
        @files="newFiles" @folder="newFolder" @target="changeTarget" @follow="uploads.location.selected.value = null"
        @pause="(id, batch) => act(() => uploads.pause(id, batch))"
        @resume="(id, batch) => act(() => uploads.resume(id, batch))"
        @retry="retry" @cancel="(id, batch) => act(() => uploads.cancel(id, batch))"
        @restart="restart" @clear="act(() => uploads.clear())" @check="act(() => uploads.connect(uid))"
        @reselect="id => { recovery = { batch: id }; notice = ''; uploads.error.value = '' }"
        @cancel-recovery="verification?.abort()" @recover-files="chooseFiles" @recover-folder="chooseFolder" @dismiss-recovery="recovery = null"
        @open="cid => { uploads.open.value = false; router.push(`/drive/${cid}`) }"
      />
    </UploadDropzone>
  </UploadWindow>
  <input ref="files" type="file" multiple class="hidden" aria-label="选择上传文件" @change="changed" @cancel="replacement = ''">
  <input ref="directories" type="file" multiple webkitdirectory class="hidden" aria-label="选择上传文件夹" @change="changed" @cancel="replacement = ''">
</template>

<script setup lang="ts">
import type { UploadEntry } from '@/uploads/queue'
import { useEventListener } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLogin } from '@/app/login'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { useUserAqStore } from '@/store/userAq'
import { dropped, folder } from '@/uploads/entries'
import { active } from '@/uploads/presentation'
import { uploads } from '@/uploads/runtime'
import UploadButton from './UploadButton.vue'
import UploadDropzone from './UploadDropzone.vue'
import UploadPanel from './UploadPanel.vue'
import UploadWindow from './UploadWindow.vue'

const router = useRouter()
const route = useRoute()
const browser = useFileBrowserDialog()
const user = useUserAqStore()
const uid = computed(() => String(user.state?.data?.uid ?? ''))
const files = ref<HTMLInputElement>()
const directories = ref<HTMLInputElement>()
const working = ref(false)
const destination = ref({ cid: '0', label: '根目录' })
const recovery = ref<{ batch: string, result?: string, error?: string, progress?: { name: string, completed: number, total: number } } | null>(null)
let verification: AbortController | undefined
const replacement = ref('')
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
async function accept(entries: UploadEntry[]) {
  if (!entries.length)
    return
  const context = recovery.value
  const id = replacement.value
  const target = destination.value
  const result = await act(async () => {
    if (id) {
      const selected = entries.filter(entry => entry.file)
      if (selected.length !== 1)
        throw new Error('请为此任务选择一个文件')
      await uploads.restart(id, selected[0].file)
      replacement.value = ''
      notice.value = '已创建新的上传任务，目标目录保持不变。'
      return
    }
    if (context) {
      const controller = new AbortController()
      verification = controller
      try {
        const matched = await uploads.reselect(context.batch, entries, {
          signal: controller.signal,
          progress: (value) => { recovery.value = { batch: context.batch, progress: value } },
        })
        const message = `已匹配 ${matched.matched} 个文件，${matched.remaining} 个仍待选择。${matched.issues.join('；')}`
        if (matched.remaining) {
          recovery.value = { batch: context.batch, result: message }
        }
        else {
          recovery.value = null
          notice.value = message
        }
      }
      catch (error) {
        recovery.value = controller.signal.aborted
          ? { batch: context.batch, result: '已停止校验，原任务保留。' }
          : { batch: context.batch, error: error instanceof Error ? error.message : String(error) }
      }
      finally { verification = undefined }
      return
    }
    await uploads.enqueue(entries, target.cid, target.label)
    notice.value = `已添加 ${entries.filter(entry => entry.file).length} 个文件到上传队列。`
  })
  if (result)
    uploads.error.value = ''
}
function snapshot() {
  destination.value = { cid: uploads.target.value, label: uploads.label.value }
  notice.value = ''
}
async function chooseFiles() {
  if (!recovery.value && !replacement.value && !uploads.location.value.value)
    await changeTarget()
  if (!recovery.value && !replacement.value && !uploads.location.value.value)
    return
  snapshot()
  files.value?.click()
}
async function chooseFolder() {
  if (!recovery.value && !uploads.location.value.value)
    await changeTarget()
  if (!recovery.value && !uploads.location.value.value)
    return
  snapshot()
  try {
    const entries = await uploads.scan(progress => folder(progress))
    if (!entries) {
      directories.value?.click()
      return
    }
    await accept(entries)
  }
  catch (error) { fail(error) }
}
function newFiles() {
  recovery.value = null
  replacement.value = ''
  chooseFiles()
}
function newFolder() {
  recovery.value = null
  replacement.value = ''
  void chooseFolder()
}
function changed(event: Event) {
  const input = event.target as HTMLInputElement
  const entries = Array.from(input.files ?? []).map(file => ({ path: file.webkitRelativePath || file.name, file }))
  input.value = ''
  void accept(entries)
}
async function drop(event: DragEvent) {
  if (busy.value)
    return
  replacement.value = ''
  snapshot()
  try {
    const entries = await uploads.scan(progress => dropped(event.dataTransfer!, progress))
    if (!recovery.value && !uploads.location.value.value) {
      await changeTarget()
      if (!uploads.location.value.value)
        return
      snapshot()
    }
    if (entries)
      await accept(entries)
  }
  catch (error) { fail(error) }
}
async function changeTarget() {
  const selection = await act(() => browser.pick({ intent: 'save', initialCid: uploads.target.value }))
  const result = selection?.value
  if (result) {
    uploads.location.selected.value = { cid: result.cid, label: result.path.map(item => item.name).join(' / ') || '根目录' }
  }
}
async function retry(id?: string, batch?: string) {
  const task = uploads.tasks.value.find(task => task.id === id)
  if (task?.remedy === 'relogin') {
    showLogin(task.error || '请重新登录后重试上传')
    return
  }
  await act(() => uploads.retry(id, batch))
}
async function restart(id: string) {
  const result = await act(() => uploads.restart(id))
  if (result?.value === false) {
    recovery.value = null
    replacement.value = id
    chooseFiles()
  }
}
</script>
