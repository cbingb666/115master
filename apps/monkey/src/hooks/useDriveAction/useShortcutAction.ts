import { Core } from '@115master/drive115'
import { useAppModal } from '@/app/modal'
import { useShortcutStore } from '@/store/shortcutList'

/** 快捷入口操作。 */
export function useShortcutAction() {
  const modal = useAppModal()
  const shortcuts = useShortcutStore()

  async function setShortcut(id: string, active: boolean) {
    try {
      await shortcuts.set(id, active)
      return true
    }
    catch (cause) {
      await modal.alert({
        title: '提示',
        content: Core.toDrive115Error(cause).message,
      })
      return false
    }
  }

  return { setShortcut }
}
