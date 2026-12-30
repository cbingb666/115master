import type { IRequest } from '@115master/shared'
import type { UserAq } from '../user/req.ts'
import type { OfflineAddUrls, OfflineDownloadPath, OfflineTaskLists } from './req.ts'
import { URL_115 } from '../../share/constant.ts'

/** 站内与站外磁力直调共用的 Web 请求，不依赖 Pro API 或页面 UI。 */
export function userAccount(request: IRequest, data: UserAq = {}, signal?: AbortSignal) {
  return request.get(new URL('/', URL_115.MY).href, {
    params: { ct: 'ajax', ac: 'get_user_aq' },
    data,
    signal,
  })
}

export function offlineDirectory(request: IRequest, data: OfflineDownloadPath = {}) {
  return request.get(new URL('/offine/downpath', URL_115.WEB_API).href, {
    params: { limit: 1150, ...data },
  })
}

export function offlineFields(urls: string[], pid: string) {
  return {
    ...Object.fromEntries(urls.map((url, index) => [`url[${index}]`, url])),
    wp_path_id: pid,
  }
}

export function addOfflineUrls(request: IRequest, data: OfflineAddUrls) {
  return request.post(new URL('/web/', URL_115.CLOUD_DOWNLOAD).href, {
    data: { ...data, ac: 'add_task_urls' },
    credentials: 'include',
  })
}

export function listOfflineTasks(request: IRequest, data: Pick<OfflineTaskLists, 'page' | 'stat'>, signal?: AbortSignal) {
  return request.get(new URL('/web/', URL_115.CLOUD_DOWNLOAD).href, {
    params: { ac: 'task_lists', page: 1, ...data },
    credentials: 'include',
    ...(signal && { signal }),
  })
}
