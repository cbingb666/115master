import { GM } from '$'
import { notifyOfflineTasksChanged } from '@/components/OfflineTasks/runtime'
import { masterPath, origin115, version } from './channel'

export function registerMagnetHost() {
  if (window !== window.top || location.origin !== origin115 || location.pathname !== masterPath)
    return
  // 仅声明 UI 兼容性。网页不能借此发起、确认或指定任务。
  document.documentElement.dataset.masterMagnet = String(version)
  document.addEventListener('115master:offline-changed', notifyOfflineTasksChanged)
  void GM.deleteValue('magnet.authorization.v1')
}
