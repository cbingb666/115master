import type { IRequest, RequestOptions, ResponseType } from './types.ts'
import { InfraError } from '../error/InfraError.ts'
import { buildRequestUrl, preparePost } from './prepare.ts'

/** 默认请求选项 */
const DEFAULT_OPTIONS: RequestOptions = {
  /** 缓存策略 */
  cache: 'no-cache',
  /** 凭证 */
  credentials: 'include',
}

/**
 * Fetch 实现的请求类
 */
export class FetchRequest implements IRequest {
  /** 请求选项 */
  options: RequestOptions = {}

  /**
   * 构造函数
   * @param options 请求选项
   */
  constructor(options: RequestOptions = {}) {
    this.options = {
      ...DEFAULT_OPTIONS,
      ...options,
    }
  }

  /**
   * 发起请求
   */
  async request(
    url: string,
    _options: RequestOptions = {},
  ): Promise<ResponseType> {
    const { params, timeout, ...options } = { ...this.options, ..._options }
    const callerSignal = options.signal
    const requestUrl = buildRequestUrl(url, params)
    if (timeout && timeout > 0) {
      const deadline = AbortSignal.timeout(timeout)
      options.signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline
    }

    try {
      return await fetch(requestUrl, options)
    }
    catch (error) {
      if (callerSignal?.aborted)
        throw error
      throw new InfraError(
        `请求失败: ${error instanceof Error ? error.message : String(error)}`,
        requestUrl,
        undefined,
        true,
        error instanceof Error ? error : undefined,
      )
    }
  }

  /**
   * GET 请求
   * @param url 请求 URL
   * @param options 请求选项
   * @returns Promise<Response>
   */
  get(url: string, options?: RequestOptions): Promise<ResponseType> {
    return this.request(url, { ...options, method: 'GET' })
  }

  /**
   * POST 请求
   * @param url 请求 URL
   * @param options 请求选项
   * @returns Promise<Response>
   */
  post(url: string, options?: RequestOptions): Promise<ResponseType> {
    return this.request(url, preparePost({ ...this.options, ...options }))
  }
}
