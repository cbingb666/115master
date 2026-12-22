import type { IRequest } from '@115master/shared'
import type { GetFiles } from './req.ts'
import { URL_115 } from '../../share/constant.ts'

export function listFiles(request: IRequest, params: GetFiles, signal?: AbortSignal) {
  return request.get(new URL('/files', URL_115.WEB_API).href, { params, signal })
}
