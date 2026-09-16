import { computed, ref } from 'vue'

export interface UploadDestination { cid: string, label: string }

/** 所有新增上传入口共享一个位置；任务入队时另行捕获快照。 */
export function createDestination() {
  const current = ref<UploadDestination | null>(null)
  const selected = ref<UploadDestination | null>(null)
  const value = computed(() => selected.value ?? current.value)
  return { current, selected, value }
}
