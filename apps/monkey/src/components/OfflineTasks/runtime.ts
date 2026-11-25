import { ref } from 'vue'

export const offlineTasksOpen = ref(false)
export const offlineActiveCount = ref(0)
export const offlineTasksRevision = ref(0)

export function openOfflineTasks() {
  offlineTasksOpen.value = true
}

export function notifyOfflineTasksChanged() {
  offlineTasksRevision.value++
}
