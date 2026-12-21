import { drive115 } from '@/utils/drive115Instance'

export function submitOffline(urls: string[], pid: string) {
  return drive115.offline.postOfflineAddUrls({
    ...Object.fromEntries(urls.map((url, index) => [`url[${index}]`, url])),
    wp_path_id: pid,
  })
}
