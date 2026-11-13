import { ref } from 'vue'

export const offlineTasksOpen = ref(false)

export function openOfflineTasks() {
  offlineTasksOpen.value = true
}
