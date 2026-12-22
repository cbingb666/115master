import { offlineFields } from '@115master/drive115/offline-web'
import { drive115 } from '@/utils/drive115Instance'

export function submitOffline(urls: string[], pid: string) {
  return drive115.offline.postOfflineAddUrls(offlineFields(urls, pid))
}
