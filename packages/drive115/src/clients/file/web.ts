import type { IRequest } from '@115master/shared'
import type {
  GetFileInfo,
  GetFiles,
  GetFilesSearch,
  GetShortcuts,
  PostFilesAdd,
  PostFilesBatchRename,
  PostFilesOrder,
  PostRbDelete,
} from './req.ts'
import { URL_115 } from '../../share/constant.ts'

export function listFiles(request: IRequest, params: GetFiles, signal?: AbortSignal) {
  return request.get(new URL('/files', URL_115.WEB_API).href, { params, signal })
}

export function listNatsortFiles(request: IRequest, params: GetFiles, signal?: AbortSignal) {
  return request.get(new URL('/natsort/files.php', URL_115.APS).href, { params, signal })
}

export function searchFiles(request: IRequest, params: GetFilesSearch, signal?: AbortSignal) {
  return request.get(new URL('/files/search', URL_115.WEB_API).href, { params, signal })
}

export function listShortcuts(request: IRequest, params: GetShortcuts = {}, signal?: AbortSignal) {
  return request.get(new URL('/category/shortcut', URL_115.WEB_API).href, {
    params: {
      offset: params.offset ?? 0,
      limit: params.limit ?? 115,
    },
    signal,
  })
}

export function getFileInfo(request: IRequest, params: GetFileInfo, signal?: AbortSignal) {
  return request.get(new URL('/category/get', URL_115.WEB_API).href, {
    params: { aid: 1, ...params },
    signal,
  })
}

export function addFolder(request: IRequest, data: PostFilesAdd) {
  return request.post(new URL('/files/add', URL_115.WEB_API).href, { data })
}

export function setFilesOrder(request: IRequest, data: PostFilesOrder) {
  return request.post(new URL('/files/order', URL_115.WEB_API).href, { data })
}

export function batchRenameFiles(request: IRequest, data: PostFilesBatchRename) {
  return request.post(new URL('/files/batch_rename', URL_115.WEB_API).href, { data })
}

export function deleteFiles(request: IRequest, data: PostRbDelete) {
  return request.post(new URL('/rb/delete', URL_115.WEB_API).href, { data })
}
