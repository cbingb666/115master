<template>
  <div v-if="route.name !== 'video' && !uploads.open.value" class="ui-z-fab app-compact:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))]">
    <UploadButton :tasks="uploads.tasks.value" :scanning="uploads.scanning.value" @open="uploads.open.value = true" />
  </div>
  <UploadWindow :open="uploads.open.value" @update:open="uploads.open.value = $event">
    <UploadDropzone :destination="uploads.location.value.value?.label" @files="drop">
      <UploadPanel
        :tasks="uploads.tasks.value" :busy="busy" :ready="uploads.ready.value" :error="uploads.error.value"
        :destination="uploads.label.value" :custom-target="!!uploads.location.selected.value" :scanning="uploads.scanning.value" :notice="notice"
        @files="chooseFiles" @target="changeTarget" @follow="uploads.location.selected.value = null"
        @pause="(id, batch, ids) => act(() => uploads.pause(id, batch, ids))"
        @resume="(id, batch, ids) => act(() => uploads.resume(id, batch, ids))"
        @retry="retry" @cancel="(id, batch, ids) => act(() => uploads.cancel(id, batch, ids))"
        @restart="restart" @forget="id => act(() => uploads.forget(id))" @clear="status => act(() => uploads.clear(status))" @check="act(() => uploads.connect(uid))"
        @authorize="(batch, id) => act(() => uploads.authorize(batch, id))"
        @open="cid => { uploads.open.value = false; router.push(`/drive/${cid}`) }"
      />
    </UploadDropzone>
  </UploadWindow>
  <input ref="files" type="file" multiple class="hidden" aria-label="选择上传文件" @change="changed">
</template>

<script setup lang="ts">
import type { UploadEntry } from '@/uploads/queue'
import { useEventListener } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLogin } from '@/app/login'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { useUserAqStore } from '@/store/userAq'
import { dropped, picked } from '@/uploads/entries'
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
const working = ref(false)
const destination = ref({ cid: '0', label: '根目录' })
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
  const target = destination.value
  const result = await act(async () => {
    await uploads.enqueue(entries, target.cid, target.label)
    notice.value = `已添加 ${entries.filter(entry => entry.file).length} 个文件到上传队列。${entries.some(entry => entry.file && !entry.source) ? '部分文件仅能在当前页面继续上传，请保持页面打开。' : ''}`
  })
  if (result)
    uploads.error.value = ''
}
function snapshot() {
  destination.value = { cid: uploads.target.value, label: uploads.label.value }
  notice.value = ''
}
async function chooseFiles() {
  snapshot()
  try {
    /** 先打开本地选择器，避免等待目标目录弹窗后丢失用户激活。 */
    const entries = await picked()
    if (!entries) {
      files.value?.click()
      return
    }
    await selected(entries)
  }
  catch (error) { fail(error) }
}
async function selected(entries: UploadEntry[]) {
  if (!entries.length)
    return
  if (!uploads.location.value.value) {
    await changeTarget()
    if (!uploads.location.value.value)
      return
    snapshot()
  }
  await accept(entries)
}
function changed(event: Event) {
  const input = event.target as HTMLInputElement
  const entries = Array.from(input.files ?? []).map(file => ({ path: file.webkitRelativePath || file.name, file }))
  input.value = ''
  void selected(entries).catch(fail)
}
async function drop(event: DragEvent) {
  if (busy.value)
    return
  snapshot()
  try {
    const entries = await uploads.scan(progress => dropped(event.dataTransfer!, progress))
    if (entries)
      await selected(entries)
  }
  catch (error) { fail(error) }
}
async function changeTarget() {
  const selection = await act(() => browser.pick({ intent: 'upload', initialCid: uploads.target.value }))
  const result = selection?.value
  if (result) {
    uploads.location.selected.value = { cid: result.cid, label: result.path.map(item => item.name).join(' / ') || '根目录' }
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
</script>
