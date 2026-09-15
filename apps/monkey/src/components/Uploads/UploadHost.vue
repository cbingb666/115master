<template>
  <Button v-if="!uploads.open.value && uploads.tasks.value.some(task => !['completed', 'cancelled'].includes(task.status))" class="ui-z-fab fixed right-4 bottom-24" size="sm" variant="glass-floating" @click="uploads.open.value = true">
    上传任务
  </Button>
  <Dialog :open="uploads.open.value" label="上传" size="lg" @update:open="uploads.open.value = $event">
    <div
      :class="selecting ? 'outline-primary outline-2 outline-dashed' : ''"
      @dragover="event => { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); selecting = true } }"
      @dragleave="selecting = false"
      @drop="drop"
    >
      <p class="text-base-content/60 mb-4 text-sm">
        上传到：{{ uploads.label.value }}
      </p>
      <div v-if="recovery" class="bg-base-200 mb-4 flex flex-wrap items-center gap-2 rounded-xl p-3">
        <span class="text-sm">请选择这一批任务的原文件或原文件夹</span>
        <Button size="sm" @click="chooseFiles">
          选择原文件
        </Button>
        <Button size="sm" @click="chooseFolder">
          选择原文件夹
        </Button>
        <Button size="sm" @click="recovery = false; batch = ''">
          返回
        </Button>
      </div>
      <UploadPanel
        :tasks="uploads.tasks.value" :busy="busy" :error="uploads.error.value"
        @files="recovery = false; chooseFiles()" @folder="recovery = false; chooseFolder()"
        @pause="id => act(() => uploads.pause(id))" @resume="id => act(() => uploads.resume(id))" @cancel="id => act(() => uploads.cancel(id))"
        @reselect="id => { batch = id; recovery = true }"
        @open="cid => { uploads.open.value = false; router.push(`/drive/${cid}`) }"
      />
      <input ref="files" type="file" multiple class="hidden" aria-label="选择上传文件" @change="changed">
      <input ref="directories" type="file" multiple webkitdirectory class="hidden" aria-label="选择上传文件夹" @change="changed">
    </div>
  </Dialog>
</template>

<script setup lang="ts">
import type { UploadEntry } from '@/uploads/queue'
import { Button, Dialog } from '@115master/ui'
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useUserAqStore } from '@/store/userAq'
import { dropped, folder } from '@/uploads/entries'
import { uploads } from '@/uploads/runtime'
import UploadPanel from './UploadPanel.vue'

const router = useRouter()
const user = useUserAqStore()
const uid = computed(() => String(user.state?.data?.uid ?? ''))
const files = ref<HTMLInputElement>()
const directories = ref<HTMLInputElement>()
const batch = ref('')
const working = ref(false)
const selecting = ref(false)
const destination = ref('0')
const recovery = ref(false)
const busy = computed(() => working.value || !uploads.ready.value)

watch(uid, (value) => {
  void uploads.connect(value).catch(fail)
}, { immediate: true })
watch(uploads.open, (value) => {
  if (value && !uploads.ready.value)
    void uploads.connect(uid.value).catch(fail)
})
function fail(error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError')
    return
  uploads.error.value = error instanceof Error ? error.message : String(error)
}
async function act(action: () => Promise<unknown>) {
  working.value = true
  try {
    await action()
  }
  catch (error) { fail(error) }
  finally { working.value = false }
}
async function accept(entries: UploadEntry[]) {
  if (!entries.length)
    return
  await act(() => batch.value ? uploads.reselect(batch.value, entries) : uploads.enqueue(entries, destination.value))
  batch.value = ''
  recovery.value = false
}
function chooseFiles() {
  if (!recovery.value)
    batch.value = ''
  destination.value = uploads.target.value
  files.value?.click()
}
async function chooseFolder() {
  if (!recovery.value)
    batch.value = ''
  destination.value = uploads.target.value
  try {
    const entries = await folder()
    if (!entries) {
      directories.value?.click()
      return
    }
    await accept(entries)
  }
  catch (error) { fail(error) }
}
function changed(event: Event) {
  const input = event.target as HTMLInputElement
  const entries = Array.from(input.files ?? []).map(file => ({ path: file.webkitRelativePath || file.name, file }))
  input.value = ''
  void accept(entries)
}
async function drop(event: DragEvent) {
  if (!event.dataTransfer?.types.includes('Files'))
    return
  event.preventDefault()
  selecting.value = false
  destination.value = uploads.target.value
  try {
    const entries = await dropped(event.dataTransfer)
    await accept(entries)
  }
  catch (error) { fail(error) }
}
</script>
