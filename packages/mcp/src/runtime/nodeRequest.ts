import type { IRequest, RequestOptions } from '@115master/shared'
import type { CookieJar } from 'tough-cookie'
import type { RequestControl, RequestOutcome } from './requestControl.ts'
import type { EndpointPolicy } from './requestPolicy.ts'
import { AsyncLocalStorage } from 'node:async_hooks'
import { InfraError } from '@115master/shared'
import { captureDownloadAuthorization, DOWNLOAD_USER_AGENT, isDownloadEndpoint, isWebDownloadCookie } from './downloadContext.ts'
import { RequestControlError, requestOutcomeError } from './requestControl.ts'
import { apiHosts, httpOutcome, ossBucketHost, payloadOutcome, requestPolicy, retryAfter, wafPage } from './requestPolicy.ts'

const requestSignal = new AsyncLocalStorage<AbortSignal | undefined>()
const downloadSuffixes = ['.115.com', '.115cdn.net', '.115vod.com', '.anxia.com']
const redirectStatuses = new Set([301, 302, 303, 307, 308])
const safeRedirectHeaders = new Set(['accept', 'accept-encoding', 'accept-language', 'range', 'user-agent'])
const formContentType = 'application/x-www-form-urlencoded'

export function runWithSignal<T>(signal: AbortSignal | undefined, fn: () => T): T {
  return requestSignal.run(signal, fn)
}

function requestUrl(input: string, base?: URL): URL {
  let url: URL
  try {
    url = new URL(input, base)
  }
  catch {
    throw new InfraError('Invalid 115 request URL', '')
  }

  const { hostname } = url
  if (url.protocol !== 'https:' || url.port || url.username || url.password
    || !(apiHosts.has(hostname) || downloadSuffixes.some(suffix => hostname.endsWith(suffix)) || ossBucketHost.test(hostname))) {
    throw new InfraError('Unsupported 115 request origin', '')
  }

  return url
}

function encodeBody(data: unknown, headers: Headers): BodyInit {
  const contentType = headers.get('content-type')?.toLowerCase() ?? formContentType
  if (contentType.includes('application/json'))
    return JSON.stringify(data)
  if (contentType.includes('multipart/form-data')) {
    const form = new FormData()
    for (const [key, value] of Object.entries(data as object)) {
      if (value instanceof Blob)
        form.append(key, value)
      else
        form.append(key, String(value))
    }
    headers.delete('content-type')
    return form
  }
  if (contentType.includes(formContentType))
    return new URLSearchParams(data as Record<string, string>)

  return String(data)
}

function combineSignals(...signals: Array<AbortSignal | null | undefined>): AbortSignal | undefined {
  const active = signals.filter(item => item != null)
  return active.length ? AbortSignal.any(active) : undefined
}

type ResponseDecoder<T> = (response: Response, observe: (payload: unknown) => void) => Promise<T>
type Complete = (outcome?: RequestOutcome) => Promise<void>

function withBody(response: Response, body: BodyInit): Response {
  const result = new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
  Object.defineProperties(result, {
    url: { value: response.url },
    redirected: { value: response.redirected },
    type: { value: response.type },
  })
  return result
}

async function readBoundedError(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body!.getReader()
  const limit = 64 * 1024
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (size < limit) {
      const { value, done } = await reader.read()
      if (done)
        break
      const chunk = value.subarray(0, limit - size)
      chunks.push(chunk)
      size += chunk.length
    }
  }
  finally {
    await reader.cancel().catch(() => {})
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes
}

function trackStream(response: Response, signal: AbortSignal | undefined, complete: Complete, outcome: RequestOutcome): Response {
  const reader = response.body!.getReader()
  let completed: Promise<void> | undefined
  let cancelled = false
  function finish(result: RequestOutcome): Promise<void> {
    signal?.removeEventListener('abort', abort)
    completed ??= complete(result)
    return completed
  }

  const failure = { kind: 'failure', statusCode: response.status } as const
  let controller: ReadableStreamDefaultController<Uint8Array>
  function abort() {
    cancelled = true
    void reader.cancel(signal?.reason).catch(() => {}).then(() => finish(failure)).then(
      () => controller.error(signal?.reason),
      error => controller.error(error),
    )
  }

  return withBody(response, new ReadableStream<Uint8Array>({
    start(value) {
      controller = value
      if (signal?.aborted)
        abort()
      else
        signal?.addEventListener('abort', abort, { once: true })
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read()
        if (cancelled)
          return
        if (done) {
          await finish(outcome)
          controller.close()
        }
        else {
          controller.enqueue(value)
        }
      }
      catch (error) {
        if (cancelled)
          return
        await finish(failure)
        throw error
      }
    },
    async cancel(reason) {
      cancelled = true
      try {
        await reader.cancel(reason)
      }
      finally {
        await finish(failure)
      }
    },
  }, { highWaterMark: 0 }))
}

function readPayload(source: string, allowJsonp: boolean): unknown {
  try {
    return JSON.parse(source)
  }
  catch {
    const wrapped = allowJsonp ? /^[\w.$]+\((.*)\)\s*;?$/s.exec(source.trim())?.[1] : undefined
    if (wrapped !== undefined)
      return JSON.parse(wrapped)
    throw new SyntaxError('Invalid 115 response')
  }
}

function requestFailure(requestSent: boolean, statusCode?: number, message = '115 request failed'): RequestControlError {
  const retryable = statusCode === undefined || statusCode >= 500
  return new RequestControlError('REQUEST_FAILED', message, {
    requestSent,
    statusCode,
    retryable,
    action: retryable ? 'retry' : 'none',
  })
}

function coordinationFailure(requestSent: boolean, statusCode?: number): RequestControlError {
  return new RequestControlError('REQUEST_CONTROL_UNAVAILABLE', 'Cannot update local 115 request control state', {
    requestSent,
    statusCode,
  })
}

export class NodeRequest implements IRequest {
  constructor(
    readonly jar: CookieJar,
    private readonly options: {
      onCookiesChanged?: () => Promise<void>
      control?: RequestControl
      authentication?: boolean
      media?: boolean
    } = {},
  ) {}

  get(url: string, options?: RequestOptions): Promise<Response> {
    return this.request(url, { ...options, method: 'GET' })
  }

  post(url: string, options?: RequestOptions): Promise<Response> {
    return this.request(url, { ...options, method: 'POST' })
  }

  request(input: string, options: RequestOptions = {}): Promise<Response> {
    return this.send(input, options)
  }

  postDecoded<T>(url: string, options: RequestOptions, decode: ResponseDecoder<T>): Promise<T> {
    return this.send(url, { ...options, method: 'POST' }, decode)
  }

  private send(input: string, options: RequestOptions): Promise<Response>
  private send<T>(input: string, options: RequestOptions, decode: ResponseDecoder<T>): Promise<T>
  private async send<T>(
    input: string,
    options: RequestOptions,
    decode?: ResponseDecoder<T>,
  ): Promise<T | Response> {
    let url = requestUrl(input)
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value != null)
          url.searchParams.append(key, String(value))
      }
    }

    let method = options.method?.toUpperCase() ?? 'GET'
    let headers = new Headers(options.headers)
    headers.delete('cookie')
    headers.delete('host')
    headers.delete('proxy-authorization')
    if (isDownloadEndpoint(url))
      headers.set('user-agent', DOWNLOAD_USER_AGENT)

    let body = options.body
    if (method !== 'GET' && method !== 'HEAD' && body == null && options.data != null)
      body = encodeBody(options.data, headers)
    if (method === 'POST' && typeof body === 'string' && !headers.has('content-type'))
      headers.set('content-type', `${formContentType}; charset=UTF-8`)

    const operation = combineSignals(requestSignal.getStore(), options.signal)
    const redirects = options.redirect ?? 'follow'
    const allowCookies = options.credentials !== 'omit'
    let requestSent = false
    for (let hop = 0; ; hop++) {
      operation?.throwIfAborted()
      const useCookies = allowCookies && !ossBucketHost.test(url.hostname)
      const requestHeaders = new Headers(headers)
      const policy = requestPolicy(url, method, this.options, body)
      const permit = await this.options.control?.acquire(policy, operation).catch((error: unknown) => {
        if (requestSent && error instanceof RequestControlError)
          throw new RequestControlError(error.code, error.message, { ...error, requestSent })
        throw error
      })
      let signal = operation
      let response: Response | undefined
      const complete: Complete = async (outcome) => {
        try {
          await permit?.complete(outcome)
        }
        catch {
          throw coordinationFailure(requestSent, response?.status)
        }
      }
      try {
        if (useCookies) {
          const cookies = await this.jar.getCookieString(url.href)
          if (cookies)
            requestHeaders.set('cookie', cookies)
        }
        signal = combineSignals(operation, options.timeout === undefined ? undefined : AbortSignal.timeout(options.timeout))
        signal?.throwIfAborted()
        const init: RequestInit & { duplex?: 'half' } = {
          method,
          headers: requestHeaders,
          body,
          signal,
          redirect: 'manual',
        }
        if (body instanceof ReadableStream)
          init.duplex = 'half'
        requestSent = true
        response = await fetch(url, init)
      }
      catch {
        await complete({ kind: 'failure' })
        operation?.throwIfAborted()
        if (permit)
          throw requestFailure(requestSent)
        signal?.throwIfAborted()
        throw new InfraError('115 request failed', url.origin, undefined, true)
      }

      try {
        if (isDownloadEndpoint(url))
          await captureDownloadAuthorization(this.jar, url, response)
        if (useCookies) {
          let changed = false
          for (const value of response.headers.getSetCookie()) {
            if (isWebDownloadCookie(url, value))
              continue
            const cookie = await this.jar.setCookie(value, url.href, { ignoreError: true })
            changed ||= cookie !== undefined
          }
          if (changed)
            await this.options.onCookiesChanged?.()
        }
      }
      catch (error) {
        await response.body?.cancel().catch(() => {})
        await complete({ kind: 'failure', statusCode: response.status })
        if (permit)
          throw coordinationFailure(true, response.status)
        throw error
      }

      const location = response.headers.get('location')
      if (!redirectStatuses.has(response.status) || !location || redirects === 'manual') {
        if (!permit)
          return decode ? decode(response, () => {}) : response
        return this.finishResponse(response, policy, signal, complete, decode)
      }

      await response.body?.cancel().catch(() => {})
      await complete()
      const statusCode = response.status
      const rejectRedirect = (message: string) => permit
        ? new RequestControlError('REQUEST_FAILED', message, { requestSent: true, statusCode })
        : new InfraError(message, url.origin)
      if (hop === 10 || redirects === 'error')
        throw rejectRedirect('115 request redirect rejected')

      let nextUrl: URL
      try {
        nextUrl = requestUrl(location, url)
      }
      catch (error) {
        if (permit)
          throw rejectRedirect('115 request redirect rejected')
        throw error
      }
      if (((response.status === 301 || response.status === 302) && method === 'POST')
        || (response.status === 303 && method !== 'GET' && method !== 'HEAD')) {
        method = 'GET'
        body = undefined
        for (const header of ['content-type', 'content-length', 'content-encoding', 'content-language', 'content-location'])
          headers.delete(header)
      }

      if (nextUrl.origin !== url.origin) {
        if (method !== 'GET' && method !== 'HEAD')
          throw rejectRedirect('Cross-origin 115 request redirect rejected')
        headers = new Headers([...headers].filter(([name]) => safeRedirectHeaders.has(name)))
      }
      if (body instanceof ReadableStream)
        throw rejectRedirect('Streaming 115 request cannot be redirected')

      url = nextUrl
    }
  }

  private async finishResponse<T>(
    response: Response,
    policy: EndpointPolicy,
    signal: AbortSignal | undefined,
    complete: Complete,
    decode?: ResponseDecoder<T>,
  ): Promise<Response | T> {
    let outcome = httpOutcome(response, policy)
    let streaming = false
    const observe = (payload: unknown) => {
      outcome = payloadOutcome(payload, policy, outcome, response)
      const error = requestOutcomeError(outcome)
      if (error)
        throw error
    }

    try {
      signal?.throwIfAborted()
      const error = requestOutcomeError(outcome)
      if (error)
        throw error

      const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
      const html = contentType.includes('text/html')
      const json = contentType.includes('json')
      if (response.body) {
        if (policy.response === 'stream' && ((!html && !json) || (this.options.media && response.ok)) && !decode
          && (policy.lane !== 'auth' || contentType.startsWith('image/'))) {
          const result = trackStream(response, signal, complete, outcome)
          streaming = true
          return result
        }

        if (policy.response === 'empty' && !html && !json) {
          await response.body.cancel()
        }
        else {
          const bytes = (policy.lane === 'oss' || this.options.media) && !response.ok
            ? await readBoundedError(response)
            : await response.arrayBuffer()
          const source = new TextDecoder().decode(bytes)
          if (wafPage(source)) {
            outcome = { kind: 'waf', statusCode: response.status, retryAfterMs: retryAfter(response.headers.get('retry-after')) }
            throw requestOutcomeError(outcome)
          }
          if (policy.response === 'json' || json || /^\s*[[{]/.test(source)) {
            let payload: unknown
            try {
              payload = readPayload(source, policy.lane === 'auth')
            }
            catch {
              if (policy.response === 'json' && response.ok)
                throw requestFailure(true, response.status, 'Invalid 115 response')
            }
            observe(payload)
          }
          response = withBody(response, bytes)
          if ((policy.lane === 'oss' || this.options.media) && !response.ok)
            response.headers.delete('content-length')
          if (policy.response === 'stream' && !decode) {
            const result = trackStream(response, signal, complete, outcome)
            streaming = true
            return result
          }
        }
      }

      if (policy.response === 'json' && !response.body)
        outcome = { kind: 'failure', statusCode: response.status }
      if (policy.lane === 'business' && response.status >= 400)
        throw requestFailure(true, response.status)

      if (decode) {
        const value = await decode(response, observe)
        signal?.throwIfAborted()
        observe(value)
        return value
      }
      return response
    }
    catch (error) {
      if (!response.bodyUsed)
        await response.body?.cancel().catch(() => {})
      if (outcome.kind === 'success')
        outcome = { kind: 'failure', statusCode: response.status }
      if (outcome.kind === 'rate' || outcome.kind === 'waf') {
        await complete(outcome)
        const status = (await this.options.control?.status().catch(() => {
          throw coordinationFailure(true, response.status)
        }))?.[policy.lane]
        const blocked = requestOutcomeError(outcome)!
        throw new RequestControlError(blocked.code, blocked.message, {
          ...blocked,
          retryAfterSeconds: status?.retryAfterSeconds ?? blocked.retryAfterSeconds,
          resumeAt: status?.resumeAt ?? blocked.resumeAt,
        })
      }
      signal?.throwIfAborted()
      if (error instanceof SyntaxError)
        throw requestFailure(true, response.status, 'Invalid 115 response')
      if (error instanceof TypeError)
        throw requestFailure(true, response.status)
      throw error
    }
    finally {
      if (!streaming)
        await complete(outcome)
    }
  }
}
