import type { IRequest } from '@115master/shared'
import type { GetFiles, GetShortcuts } from './req.ts'
import { URL_115 } from '../../share/constant.ts'

export function listFiles(request: IRequest, params: GetFiles, signal?: AbortSignal) {
  return request.get(new URL('/files', URL_115.WEB_API).href, { params, signal })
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
