import type { Ref } from 'vue'
import { computed, ref } from 'vue'

export interface UploadDestination { cid: string, label: string }

export function splitDestinationPath(label: string) {
  const parts = label.split('/').map(part => part.trim()).filter(Boolean)
  return {
    current: parts[parts.length - 1] ?? '',
    parents: parts.slice(0, -1),
  }
}

/** 仅在单次上传表单会话内维护手动选择的目录覆盖；未覆盖时跟随当前目录。 */
export function createDestination(current: Ref<UploadDestination | null> = ref<UploadDestination | null>(null)) {
  const selected = ref<UploadDestination | null>(null)
  const value = computed(() => selected.value ?? current.value)
  const canFollowCurrent = computed(() => Boolean(selected.value && current.value && selected.value.cid !== current.value.cid))

  function choose(target: UploadDestination | null) {
    if (target && current.value?.cid === target.cid) {
      current.value = target
      selected.value = null
      return
    }
    selected.value = target
  }

  function reset() {
    selected.value = null
  }

  return { current, selected, value, canFollowCurrent, choose, reset }
}
