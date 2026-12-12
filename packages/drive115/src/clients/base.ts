import type { IRequest, RequestOptions } from '@115master/shared'
import type { z } from 'zod'
import type { M115EncodeResult } from '../core/crypto.ts'
import type { Drive115CoreDeps } from '../core/deps.ts'
import type { Drive115Response } from '../core/response.ts'
import { toDrive115Error, toResult } from '../core/error.ts'
import { normalizeResponse, parseJsonResponse } from '../core/response.ts'

export interface HandleOptions {
  silentGlobalError?: boolean
}

/**
 * 领域 Client 基类
 */
export class BaseApiClient {
  protected deps: Drive115CoreDeps

  constructor(deps: Drive115CoreDeps) {
    this.deps = deps
  }

  protected get crypto115() {
    return this.deps.crypto115
  }

  protected get fetchRequest(): IRequest {
    return this.deps.fetchRequest
  }

  protected get proApiRequest(): IRequest {
    return this.deps.proApiRequest
  }

  protected async postDecoded<T>(
    url: string,
    options: RequestOptions,
    decode: (response: Response, observe: (payload: unknown) => void) => Promise<T>,
  ): Promise<T> {
    const request = this.deps.proApiRequest
    if (request.postDecoded)
      return request.postDecoded(url, options, decode)

    return decode(await request.post(url, options), () => {})
  }

  /** 统一响应处理：normalizeResponse + 边界归一化 + onError 拦截 */
  protected async handle<T>(
    request: Promise<Response>,
    schema?: z.ZodType<T>,
    options?: HandleOptions & { signal?: AbortSignal, transform?: (raw: unknown) => unknown },
  ): Promise<Drive115Response<T>> {
    return this.guard(request.then(async (response) => {
      const raw = await parseJsonResponse(response, options?.signal)
      return normalizeResponse<T>(options?.transform ? options.transform(raw) : raw, schema, response)
    }), options, options?.signal)
  }

  protected async guard<T>(payload: Promise<T> | (() => Promise<T>), options?: HandleOptions, signal?: AbortSignal): Promise<T> {
    try {
      return await (typeof payload === 'function' ? payload() : payload)
    }
    catch (e) {
      signal?.throwIfAborted()
      if (e instanceof DOMException && e.name === 'AbortError')
        throw e
      const err = toDrive115Error(e)
      if (!options?.silentGlobalError)
        await this.deps.onError?.(toResult(err))
      throw err
    }
  }

  /** Pro API 通用编码 */
  protected proApiEncodeData(data: object): { tm: string, encoded: M115EncodeResult, encodedData: string } {
    const tm = Math.floor(Date.now() / 1000).toString()
    const src = JSON.stringify(data)
    const encoded = this.crypto115.m115_encode(src, tm)
    const encodedData = `data=${encodeURIComponent(encoded.data)}`
    return {
      tm,
      encoded,
      encodedData,
    }
  }
}
