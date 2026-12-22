import { computed, shallowRef } from 'vue'

/** 长廊前台活跃匹配计数（独立模块，避免干扰外部对 preferences store 的单测 mock）。 */
const activeGalleryMatchingRows = shallowRef(0)

export function setGalleryMatchingRowCount(count: number) {
  activeGalleryMatchingRows.value = Math.max(0, count)
}

export function useGalleryMatchingActive() {
  return computed(() => activeGalleryMatchingRows.value > 0)
}
