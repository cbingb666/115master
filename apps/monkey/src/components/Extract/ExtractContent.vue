<template>
  <section ref="root" class="relative flex max-h-[calc(100dvh-1rem)] min-h-0 min-w-0 flex-col" :class="ready ? 'h-[calc(min(44rem,calc(100dvh-1rem))-2px)] sm:h-[min(50rem,calc(100dvh-11rem))]' : 'h-96'" aria-label="压缩包内容">
    <div ref="container" class="relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 sm:px-6" :class="[...scrollbar(), ready ? 'pb-36 sm:pb-28' : 'pb-24']" :aria-busy="state.loading" :tabindex="ready ? 0 : undefined" :aria-label="ready ? '压缩包文件浏览' : undefined">
      <DialogHeader class="-mx-4 sm:-mx-6">
        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 sm:px-6">
          <h2 class="col-span-2 flex h-15 min-w-0 items-center truncate text-lg font-semibold">
            解压缩
          </h2>
          <FilePath
            v-if="ready"
            class="col-start-1 row-start-2 min-w-0 pb-3"
            :path="path"
            :parent="state.path.length ? String(state.path.length - 1) : undefined"
            :icon="state.path.length ? I.FILE_FOLDER : I.FILE_ARCHIVE"
            @navigate="navigate"
          />
          <div v-if="ready" role="group" aria-label="压缩包工具" class="col-start-2 row-start-2 flex items-center gap-2 pb-3">
            <Button v-if="selection.active.value" aria-label="退出多选" title="取消选择" variant="glass-floating" class="rounded-full max-sm:w-10 max-sm:px-0" :disabled="busy" @click="selection.clear">
              <Icon :name="I.CLOSE" size="md" />
              <span class="tabular-nums max-sm:sr-only">{{ state.selected.size }} 项</span>
            </Button>
            <Button v-if="!selection.allSelected.value" aria-label="全选已加载项" variant="glass-floating" class="rounded-full max-sm:w-10 max-sm:px-0" :disabled="busy || !state.items.length" @click="selection.selectAll">
              <Icon :name="I.SELECT_ALL" size="md" />
              <span class="max-sm:sr-only">全选</span>
            </Button>
            <FileViewType :value="view" @update-value="view = $event" />
          </div>
        </div>
      </DialogHeader>

      <div v-if="!ready" class="flex min-w-0 items-center gap-3">
        <Icon :name="I.FILE_ARCHIVE" size="lg" class="text-primary shrink-0" />
        <p class="min-w-0 font-medium break-all">
          {{ name }}
        </p>
      </div>

      <div v-if="error || state.error" role="alert" class="bg-error/10 flex flex-wrap items-center gap-3 rounded-xl p-4">
        <p class="min-w-0 flex-1 break-words">
          {{ error || state.error }}
        </p>
        <Button v-if="!error && state.retryable" variant="soft" size="sm" :disabled="state.loading" @click="emit('retry')">
          重试
        </Button>
      </div>

      <form v-if="state.phase === 'password'" class="flex flex-col gap-3 py-4" @submit.prevent="unlock">
        <label class="flex flex-col gap-2">
          <span class="font-medium">解压密码</span>
          <input v-model="secret" type="password" autocomplete="off" class="input w-full" placeholder="请输入压缩包密码" required>
        </label>
        <Button type="submit" color="primary" :disabled="!secret" class="self-end">
          继续解压
        </Button>
      </form>

      <div v-if="processing" class="flex flex-col gap-3 py-8" role="status" aria-live="polite">
        <p class="text-center">
          {{ label }}<span v-if="state.phase !== 'idle' && state.phase !== 'checking'"> · {{ state.progress }}%</span>
        </p>
        <progress
          class="progress progress-primary w-full"
          :aria-label="label"
          :value="state.phase === 'checking' || state.phase === 'idle' ? undefined : state.progress"
          max="100"
        />
        <p class="text-base-content/70 text-center text-sm">
          隐藏窗口会停止进度查询，已提交的云端任务仍会继续。
        </p>
      </div>

      <p v-if="state.phase === 'done'" role="status" class="py-8 text-center font-medium">
        已保存到网盘
      </p>

      <FileListViewport
        v-if="ready" :items="state.items" :get-key="extractKey" :view-type="view"
        :columns="columns" :get-scroll-element="() => container"
        label="解压文件列表" :completion="false" class="min-h-0! shrink-0"
        :class="view === 'list' ? '-mx-4 w-auto! sm:-mx-6' : ''"
        :loading="state.loading && !state.items.length"
        :empty="!state.items.length" empty-description="此目录为空"
        :infinite="state.more || (state.loading && !!state.items.length)"
        :has-more="state.more && !picking" :loading-more="state.loading"
        :load-more-error="state.error || error || null" @load-more="emit('more')"
      >
        <template #item="{ item, index }">
          <div
            role="listitem" :aria-posinset="index + 1" :aria-setsize="state.items.length"
            :data-file-list-index="index"
            v-bind="selection.itemProps(item)"
            class="select-none [--main-content-gutter:0.75rem]"
            :data-view-type="view"
            :data-checked="state.selected.has(extractKey(item))"
            :data-stripe="index % 2 ? 'even' : 'odd'"
            :data-select-mode="selection.active.value"
            :class="[
              appearance,
              view === 'card' ? '' : 'px-4 sm:px-6',
            ]"
            :inert="busy"
          >
            <Transition enter-active-class="transition duration-300 motion-reduce:transition-none" leave-active-class="transition duration-300 motion-reduce:transition-none" :enter-from-class="view === 'list' ? '-translate-x-9 opacity-0' : 'opacity-0'" :leave-to-class="view === 'list' ? '-translate-x-9 opacity-0' : 'opacity-0'">
              <input
                v-if="selection.active.value"
                type="checkbox"
                class="checkbox checkbox-sm checkbox-primary shrink-0"
                :class="view === 'card' ? 'absolute top-3 left-3 ui-z-cover' : 'absolute left-4 top-1/2 sm:left-6 -translate-y-1/2 ui-z-cover'"
                :aria-label="`选择 ${item.file_name}`"
                :checked="state.selected.has(extractKey(item))"
                :disabled="busy"
                @change="selection.set(item, !state.selected.has(extractKey(item)))"
              >
            </Transition>
            <a
              href="#"
              :draggable="false"
              class="focus-visible:outline-primary flex min-w-0 flex-1 cursor-pointer rounded-lg text-left outline-offset-2 focus:outline-none focus-visible:outline-2 focus-visible:outline-solid"
              :class="[view === 'card' ? 'flex-col' : 'min-h-16 items-center gap-3 transition-[padding-left] duration-300 motion-reduce:transition-none', selection.active.value && view === 'list' ? 'pl-9' : '']"
              :aria-label="`${item.file_category === 0 ? '打开文件夹' : '选择文件'} ${item.file_name}`"
              :title="item.file_name"
              @click.prevent
              @keydown.space.prevent="selection.set(item, !state.selected.has(extractKey(item)))"
            >
              <span class="relative flex shrink-0 items-center justify-center" :class="view === 'card' ? 'bg-base-content/3 aspect-video w-full rounded-lg' : 'size-14'">
                <img v-if="String(icon(item)).startsWith('https://')" :src="String(icon(item))" :draggable="false" alt="" class="object-contain drop-shadow-md" :class="view === 'card' ? 'absolute h-3/5 w-3/5' : 'size-12'">
                <Icon v-else :name="item.file_category === 0 ? I.FILE_FOLDER : I.FILE_IMAGE" size="custom" class="text-primary/80 drop-shadow-md" :class="view === 'card' ? 'absolute h-3/5 w-3/5' : 'size-12'" />
              </span>
              <span class="flex min-w-0 flex-1 gap-2" :class="view === 'card' ? 'w-full flex-col p-3' : 'flex-col justify-center gap-0.5 sm:flex-row sm:items-center sm:gap-4'">
                <span class="min-w-0 flex-1 text-sm" :class="view === 'card' ? 'line-clamp-4 font-medium wrap-anywhere' : 'truncate'">{{ item.file_name }}</span>
                <span class="text-base-content/70 shrink-0 text-xs" :class="view === 'list' ? 'sm:w-20 sm:text-right' : ''">{{ item.file_category === 0 ? '文件夹' : format.fileSize(item.size) }}</span>
              </span>
            </a>
            <Button v-if="item.file_category === 0" variant="ghost" shape="circle" :class="view === 'card' ? 'absolute top-2 right-2 ui-z-cover' : 'ml-3 w-10 shrink-0 self-center'" :aria-label="`进入文件夹 ${item.file_name}`" :disabled="busy" @click.stop="emit('navigate', [...state.path, item.file_name])">
              <Icon :name="I.RIGHT" />
            </Button>
            <span v-else-if="view === 'list'" aria-hidden="true" class="ml-3 w-10 shrink-0" />
          </div>
        </template>
      </FileListViewport>
    </div>
    <ActionMenu v-if="ready" aria-label="解压文件操作" :open="!!selection.menu.value" :to="dialog ?? root" :position="selection.menu.value ?? { x: 0, y: 0 }" :groups="actions" @update:open="!$event && selection.closeMenu()" />
  </section>
</template>

<script setup lang="ts">
import type { Api } from '@115master/drive115'
import type { ActionMenuGroup } from '@115master/ui'
import type { ExtractionState } from '@/hooks/useExtraction'
import { ActionMenu, Button, DialogHeader, scrollbar, useCollectionSelection, useModalMonitor } from '@115master/ui'
import { format } from '@115master/utils'
import { useElementSize, useEventListener } from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import { appearance } from '@/components/FileItem/appearance'
import FileListViewport from '@/components/FileList/FileListViewport.vue'
import FilePath from '@/components/FilePath/FilePath'
import FileViewType from '@/components/FileViewType/FileViewType'
import { extractKey } from '@/hooks/useExtraction'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { Utils115 } from '@/utils/utils115'

const props = withDefaults(defineProps<{
  name: string
  state: ExtractionState
  picking?: boolean
  error?: string
}>(), { picking: false })

const emit = defineEmits<{
  toggle: [item: Api.ExtractApi.Res.ExtractFileItem]
  navigate: [path: string[]]
  more: []
  unlock: [secret: string]
  retry: []
  quick: []
}>()

const modal = useModalMonitor()
const secret = ref('')
const ready = computed(() => props.state.phase === 'ready')
const busy = computed(() => props.state.loading || props.picking)
const processing = computed(() => ['idle', 'checking', 'extracting', 'saving'].includes(props.state.phase))
const label = computed(() => props.state.phase === 'saving' ? '正在保存到网盘' : props.state.phase === 'extracting' ? '正在解压' : '正在读取压缩包')
const root = ref<HTMLElement>()
const dialog = computed(() => root.value?.closest('dialog'))
const container = ref<HTMLElement>()
const dimensions = useElementSize(container)
const columns = computed(() => dimensions.width.value >= 640 ? 4 : dimensions.width.value >= 480 ? 3 : 2)
const view = ref<'list' | 'card'>('list')
const path = computed(() => [props.name, ...props.state.path].map((name, index) => ({
  name,
  cid: String(index),
  pid: String(Math.max(0, index - 1)),
  aid: '1',
  p_cid: String(Math.max(0, index - 1)),
  isp: '',
  iss: '',
  fv: '',
  fvs: '',
})))

function icon(item: Api.ExtractApi.Res.ExtractFileItem) {
  if (item.file_category === 0)
    return I.FILE_FOLDER
  const extension = item.file_name.split('.').pop()?.toLowerCase() ?? ''
  if (Utils115.isImage(extension))
    return I.FILE_IMAGE
  if (['mp4', 'mkv', 'avi', 'mov', 'wmv', 'webm', 'ts', 'm4v'].includes(extension))
    return Utils115.getVideoIcon(0)
  return Utils115.getFileExtensionIcon(extension)
}

function navigate(depth: string) {
  if (!props.picking)
    emit('navigate', props.state.path.slice(0, Number(depth)))
}
const selection = useCollectionSelection({
  items: () => props.state.items,
  key: extractKey,
  container: () => ready.value && !busy.value ? container.value : undefined,
  selection: {
    has: item => props.state.selected.has(extractKey(item)),
    size: () => props.state.selected.size,
    set: (item, checked) => {
      if (!busy.value && checked !== props.state.selected.has(extractKey(item)))
        emit('toggle', item)
    },
    clear: () => {
      if (!busy.value)
        props.state.items.filter(item => props.state.selected.has(extractKey(item))).forEach(item => emit('toggle', item))
    },
  },
  onActivate: (item) => {
    if (busy.value)
      return
    if (item.file_category === 0) {
      emit('navigate', [...props.state.path, item.file_name])
      return
    }
    selection.set(item, true)
  },
})
const actions = computed<ActionMenuGroup[]>(() => [[{
  id: 'quick',
  label: '解压到当前',
  leading: actionIcon(I.DOWNLOAD),
  disabled: busy.value || !props.state.selected.size,
  onSelect: () => emit('quick'),
}]])

/** 在弹窗内消费选择快捷键，避免同时改变底层 Drive 的选择或关闭弹窗。 */
function shortcut(event: KeyboardEvent) {
  if (event.defaultPrevented)
    return
  if (event.key === 'Escape') {
    if (selection.menu.value)
      return
    if (ready.value && selection.active.value) {
      event.preventDefault()
      event.stopPropagation()
      selection.clear()
      return
    }
    if (!dialog.value)
      event.stopPropagation()
    return
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && !(event.target as HTMLElement).closest('input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable]')) {
    event.preventDefault()
    event.stopPropagation()
    if (ready.value && !busy.value)
      selection.selectAll()
  }
}

useEventListener(document, 'keydown', (event) => {
  if (root.value && modal.element.value?.contains(root.value))
    shortcut(event)
}, { capture: true })
useEventListener(root, 'keydown', (event) => {
  if (!modal.active.value)
    shortcut(event)
}, { capture: true })
watch(() => props.state.path, () => {
  if (container.value)
    container.value.scrollTop = 0
})

function unlock() {
  if (!secret.value)
    return
  const value = secret.value
  secret.value = ''
  emit('unlock', value)
}
</script>
