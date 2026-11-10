import { Crypto115, Drive115 } from '@115master/drive115'
import { CookieJar } from 'tough-cookie'
import { NodeRequest } from './runtime/nodeRequest.ts'
import { SessionStore, SessionWriteCancelledError } from './runtime/sessionStore.ts'

export function createDrive(jar: CookieJar, onCookiesChanged?: () => Promise<void>) {
  const request = new NodeRequest(jar, { onCookiesChanged })
  return { request, drive: new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() }) }
}

/** Serialize local session transitions and reload credentials saved by a separate login command. */
export class Session {
  readonly store: SessionStore
  jar = new CookieJar()
  drive: Drive115
  private queue: Promise<unknown> = Promise.resolve()

  constructor(readonly dataDir: string) {
    this.store = new SessionStore(dataDir)
    this.drive = createDrive(this.jar).drive
  }

  async reload() {
    this.jar = await this.store.load()
    const jar = this.jar
    this.drive = createDrive(jar, async () => {
      await this.store.update(jar)
    }).drive
  }

  async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn, fn)
    this.queue = result.catch(() => undefined)
    return result
  }

  async accept(jar: CookieJar, epoch: string | undefined, valid: () => boolean = () => true, refresh = false) {
    const { drive } = createDrive(jar)
    const user = await drive.user.getUserAq()
    if (!user.state || !user.data?.uid)
      throw new Error('无法验证登录状态，请重新登录')
    await this.exclusive(async () => {
      if (!valid())
        throw new Error('登录请求已失效')
      try {
        if (refresh) {
          if (!await this.store.update(jar, valid, { epoch }))
            throw new Error('登录会话已改变，请重新发起验证')
        }
        else {
          await this.store.save(jar, valid, { epoch })
        }
      }
      catch (error) {
        if (error instanceof SessionWriteCancelledError)
          throw new Error('登录请求已失效')
        throw error
      }
      await this.reload()
    })
    return { authenticated: true, userId: String(user.data.uid) }
  }

  async status() {
    return this.exclusive(async () => {
      await this.reload()
      if (!(await this.jar.getCookies('https://my.115.com')).length)
        return { authenticated: false }
      const user = await this.drive.user.getUserAq()
      return { authenticated: Boolean(user.state && user.data?.uid), ...(user.state && user.data?.uid ? { userId: String(user.data.uid) } : {}) }
    })
  }

  async logout() {
    return this.exclusive(async () => {
      await this.store.clear()
      this.jar = new CookieJar()
      this.drive = createDrive(this.jar).drive
      return { authenticated: false }
    })
  }
}
