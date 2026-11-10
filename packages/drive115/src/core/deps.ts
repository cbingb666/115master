import type { ILogger, IRequest, RequestOptions } from '@115master/shared'
import type { Crypto115 } from './crypto.ts'
import type { ErrorResult } from './error.ts'
import type { Drive115Response } from './response.ts'

type ResponseDecoder<T> = (response: Response, observe: (payload: unknown) => void) => Promise<T>
type ProApiRequest = IRequest & {
  postDecoded?: <T>(url: string, options: RequestOptions, decode: ResponseDecoder<T>) => Promise<T>
}

/**
 * Drive115Core 依赖配置
 */
export interface Drive115CoreDeps {
  /** Fetch 请求实例 */
  fetchRequest: IRequest
  /** Pro API 请求实例（用于 115 浏览器环境下的下载请求） */
  proApiRequest: ProApiRequest
  allowFileFallback?: (primary: Drive115Response<unknown>) => boolean
  allowDownloadFallback?: (error: unknown) => boolean
  strictPagination?: boolean
  shouldRetryTransfer?: (error: unknown) => boolean
  /** 日志实例 */
  logger?: ILogger
  /** 加密实例 */
  crypto115: Crypto115
  /** 统一错误拦截回调，收到结构化 ErrorResult 投影 */
  onError?: (result: ErrorResult) => void | Promise<void>
}
