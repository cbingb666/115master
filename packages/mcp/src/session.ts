import type { SessionFormat, SessionStore } from '@115master/node-runtime/sessionStore'
import type { RequestClock, RequestControlOptions } from './runtime/requestControl.ts'
import { Crypto115, Drive115 } from '@115master/drive115'
import { createSessionStore, SessionWriteCancelledError } from '@115master/node-runtime/sessionStore'
import { CookieJar } from 'tough-cookie'
import { findRequestControlError } from './results.ts'
import { NodeRequest } from './runtime/nodeRequest.ts'
import { RequestControl, runWithBusinessRevision } from './runtime/requestControl.ts'
import { SerialQueue } from './runtime/serialQueue.ts'

export interface SessionStatus {
  authenticated: boolean | null
  userId?: string
  verification?: 'deferred'
  requestControl?: Awaited<ReturnType<RequestControl['status']>>
}

export function createDrive(jar: CookieJar, onCookiesChanged?: () => Promise<void>, control?: RequestControl, authentication = false) {
  const request = new NodeRequest(jar, { onCookiesChanged, control, authentication })
  return { request, drive: new Drive115({
    fetchRequest: request,
    proApiRequest: request,
    crypto115: new Crypto115(),
    allowFileFallback: () => false,
    allowDownloadFallback: () => false,
    strictPagination: true,
    shouldRetryTransfer: (error) => {
      const failure = findRequestControlError(error)
      return !failure || (failure.code === 'REQUEST_FAILED' && failure.retryable)
    },
  }) }
}

/** Serialize local session transitions and reload credentials saved by a separate login command. */
export class Session {
  readonly store: SessionStore
  readonly control: RequestControl
  jar = new CookieJar()
  drive: Drive115
  private readonly queue = new SerialQueue()

  constructor(readonly dataDir: string, format: SessionFormat = 'plain', clock?: RequestClock, controlOptions?: RequestControlOptions) {
    this.store = createSessionStore(dataDir, format)
    this.control = new RequestControl(dataDir, clock, controlOptions)
    this.drive = createDrive(this.jar, undefined, this.control).drive
  }

  async reload() {
    this.jar = await this.store.load()
    const jar = this.jar
    this.drive = createDrive(jar, async () => {
      await this.store.update(jar)
    }, this.control).drive
  }

  exclusive<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.queue.run(fn, signal)
  }

  async business<T>(fn: () => Promise<T>, write: boolean, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    const revision = await this.control.checkBusiness(write)
    return this.exclusive(async () => {
      await this.control.checkBusiness(write, revision)
      return runWithBusinessRevision(revision, fn)
    }, signal)
  }

  async accept(jar: CookieJar, epoch: string | undefined, valid: () => boolean = () => true, refresh = false) {
    const authenticationRevision = await this.control.authenticationRevision()
    const { drive } = createDrive(jar, undefined, this.control, true)
    const user = await drive.user.getUserAq()
    if (!user.state || !user.data?.uid)
      throw new Error('无法验证登录状态，请重新登录')
    await this.exclusive(async () => {
      if (!valid())
        throw new Error('登录请求已失效')
      let acceptedEpoch = epoch
      try {
        if (refresh) {
          if (!await this.store.update(jar, valid, { epoch }))
            throw new Error('登录会话已改变，请重新发起验证')
        }
        else {
          acceptedEpoch = await this.store.save(jar, valid, { epoch })
        }
      }
      catch (error) {
        if (error instanceof SessionWriteCancelledError) {
          // oxlint-disable-next-line unicorn/prefer-type-error -- 将取消异常转译为登录失效业务错误，非类型错误
          throw new Error('登录请求已失效')
        }
        throw error
      }
      await this.reload()
      await this.store.withLoginEpoch(acceptedEpoch, () => this.control.clearAuthentication(authenticationRevision))
    })
    return { authenticated: true, userId: String(user.data.uid) }
  }

  async status(signal?: AbortSignal): Promise<SessionStatus> {
    return this.exclusive(async () => {
      await this.reload()
      const requestControl = await this.control.status()
      if (!(await this.jar.getCookies('https://my.115.com')).length)
        return { authenticated: false, requestControl }
      if (['rate', 'waf', 'probing', 'verify', 'relogin'].includes(requestControl.business.phase))
        return { authenticated: null, verification: 'deferred' as const, requestControl }
      let user
      try {
        user = await this.drive.user.getUserAq()
      }
      catch (error) {
        const action = findRequestControlError(error)?.action
        if (action === 'wait' || action === 'verify' || action === 'relogin')
          return { authenticated: null, verification: 'deferred', requestControl: await this.control.status() }
        throw error
      }
      return { authenticated: Boolean(user.state && user.data?.uid), ...(user.state && user.data?.uid ? { userId: String(user.data.uid) } : {}), requestControl: await this.control.status() }
    }, signal)
  }

  async logout() {
    return this.exclusive(async () => {
      await this.store.clear()
      this.jar = new CookieJar()
      this.drive = createDrive(this.jar, undefined, this.control).drive
      return { authenticated: false }
    })
  }
}
