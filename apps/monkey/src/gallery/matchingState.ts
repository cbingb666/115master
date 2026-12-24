import { computed, shallowRef } from 'vue'

const activeGalleryMatchingRows = shallowRef(0)

export function setGalleryMatchingRowCount(count: number) {
  activeGalleryMatchingRows.value = Math.max(0, count)
}

export function useGalleryMatchingActive() {
  return computed(() => activeGalleryMatchingRows.value > 0)
}
