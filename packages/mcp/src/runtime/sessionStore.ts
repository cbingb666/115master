import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { CookieJar } from 'tough-cookie'
import { createEncryptedSessionCodec } from './encryptedSessionCodec.ts'

const lockWaitMs = 5000
export type SessionFormat = 'plain' | 'encrypted'

export class SessionWriteCancelledError extends Error {
  constructor() {
    super('Session write was cancelled')
  }
}

function assertWriteValid(valid?: () => boolean): void {
  if (valid && !valid())
    throw new SessionWriteCancelledError()
}

export function defaultDataDir(format: SessionFormat = 'plain'): string {
  /** Reuse the original encrypted data directory so existing session keys still match. */
  const subdir = format === 'encrypted' ? ['115master-mcp', 'playwright'] : ['115master-mcp']
  if (process.platform === 'win32')
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), ...subdir)
  if (process.platform === 'darwin')
    return join(homedir(), 'Library', 'Application Support', ...subdir)
  const dataHome = process.env.XDG_DATA_HOME
  return join(dataHome && isAbsolute(dataHome) ? dataHome : join(homedir(), '.local', 'share'), ...subdir)
}

export function sessionSnapshotFilename(format: SessionFormat): string {
  return format === 'encrypted' ? 'cookies.enc' : 'cookies.json'
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch (error) {
    return !hasCode(error, 'ESRCH')
  }
}

interface CookieSnapshot {
  version: 1
  revision: string
  loginEpoch?: string
  cookies: object[]
}

interface LoginAttempt {
  epoch: string | undefined
}

export interface SessionSnapshotCodec {
  encode: (plaintext: string) => Promise<string>
  decode: (ciphertext: string) => Promise<string>
}

function loginEpoch(snapshot?: CookieSnapshot): string | undefined {
  return snapshot?.loginEpoch ?? snapshot?.revision
}

function isCookieSnapshot(value: unknown): value is CookieSnapshot {
  return typeof value === 'object' && value !== null
    && 'version' in value && value.version === 1
    && 'revision' in value && typeof value.revision === 'string'
    && (!('loginEpoch' in value) || typeof value.loginEpoch === 'string')
    && 'cookies' in value && Array.isArray(value.cookies)
    && value.cookies.every(cookie => typeof cookie === 'object' && cookie !== null
      && typeof cookie.key === 'string' && (cookie.value === undefined || typeof cookie.value === 'string')
      && typeof cookie.domain === 'string' && typeof cookie.path === 'string')
}

export class SessionStore {
  private readonly revisions = new WeakMap<CookieJar, string>()
  private readonly dir: string
  private readonly cookiePath: string
  private readonly lockPath: string
  private readonly codec?: SessionSnapshotCodec

  constructor(dataDir: string, codec?: SessionSnapshotCodec) {
    this.dir = resolve(dataDir)
    this.cookiePath = join(this.dir, sessionSnapshotFilename(codec ? 'encrypted' : 'plain'))
    this.lockPath = join(this.dir, 'cookies.lock')
    this.codec = codec
  }

  async load(): Promise<CookieJar> {
    try {
      const snapshot = await this.readSnapshot()
      if (!snapshot)
        return new CookieJar()
      const jar = await CookieJar.deserialize({ cookies: snapshot.cookies, rejectPublicSuffixes: true })
      this.revisions.set(jar, snapshot.revision)
      return jar
    }
    catch {
      throw new Error('Cannot read the saved 115 session')
    }
  }

  async loginEpoch(): Promise<string | undefined> {
    try {
      return loginEpoch(await this.readSnapshot())
    }
    catch {
      throw new Error('Cannot read the saved 115 session')
    }
  }

  async save(jar: CookieJar, valid?: () => boolean, attempt?: LoginAttempt): Promise<string> {
    try {
      let epoch = ''
      await this.withWriteLock(async () => {
        if (attempt && loginEpoch(await this.readSnapshot()) !== attempt.epoch)
          throw new SessionWriteCancelledError()
        epoch = await this.writeSnapshot(jar, valid)
      }, valid)
      return epoch
    }
    catch (error) {
      if (error instanceof SessionWriteCancelledError)
        throw error
      throw new Error('Cannot save the 115 session')
    }
  }

  /** Run a local transition only while the accepted login still owns the saved session. */
  async withLoginEpoch(epoch: string | undefined, action: () => Promise<void>): Promise<void> {
    await this.withWriteLock(async () => {
      if (loginEpoch(await this.readSnapshot()) === epoch)
        await action()
    })
  }

  /** Persist cookie refreshes only while their originating snapshot is current. */
  async update(jar: CookieJar, valid?: () => boolean, attempt?: LoginAttempt): Promise<boolean> {
    if (!this.revisions.has(jar))
      return false
    let saved = false
    try {
      await this.withWriteLock(async () => {
        const current = await this.readSnapshot()
        if (current && current.revision === this.revisions.get(jar) && (!attempt || loginEpoch(current) === attempt.epoch)) {
          await this.writeSnapshot(jar, valid, loginEpoch(current))
          saved = true
        }
      }, valid)
    }
    catch (error) {
      if (error instanceof SessionWriteCancelledError)
        throw error
      throw new Error('Cannot save the 115 session')
    }
    return saved
  }

  async clear(): Promise<void> {
    try {
      // An empty snapshot retains the logout boundary for requests that started without credentials.
      await this.withWriteLock(async () => {
        await this.writeSnapshot(new CookieJar())
      })
    }
    catch {
      throw new Error('Cannot clear the saved 115 session')
    }
  }

  private async readSnapshot(): Promise<CookieSnapshot | undefined> {
    let saved: string
    try {
      await this.checkDirectory()
      const handle = await open(this.cookiePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = await handle.stat()
        if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
          throw new Error('Invalid cookie file permissions')

        saved = await handle.readFile('utf8')
      }
      finally {
        await handle.close()
      }
    }
    catch (error) {
      if (hasCode(error, 'ENOENT'))
        return
      throw error
    }
    const snapshot: unknown = JSON.parse(this.codec ? await this.codec.decode(saved) : saved)
    if (!isCookieSnapshot(snapshot))
      throw new Error('Invalid cookie snapshot')
    return snapshot
  }

  private async writeSnapshot(jar: CookieJar, valid?: () => boolean, epoch?: string): Promise<string> {
    const { cookies } = await jar.serialize()
    const revision = randomUUID()
    const snapshot: CookieSnapshot = { version: 1, revision, loginEpoch: epoch ?? revision, cookies }
    const plaintext = JSON.stringify(snapshot)
    const saved = this.codec ? await this.codec.encode(plaintext) : plaintext
    const tempPath = join(this.dir, `cookies-${revision}.tmp`)
    try {
      const handle = await open(tempPath, 'wx', 0o600)
      try {
        await handle.writeFile(saved, 'utf8')
        await handle.sync()
      }
      finally {
        await handle.close()
      }
      assertWriteValid(valid)
      await rename(tempPath, this.cookiePath)
      this.revisions.set(jar, revision)
      return snapshot.loginEpoch!
    }
    finally {
      await rm(tempPath, { force: true })
    }
  }

  private async checkDirectory(): Promise<void> {
    const stat = await lstat(this.dir)
    if (!stat.isDirectory() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
      throw new Error('Invalid session directory permissions')
  }

  private async withWriteLock(action: () => Promise<void>, valid?: () => boolean): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await this.checkDirectory()
    const owner = `${process.pid}-${randomUUID()}`
    const pendingLock = await mkdtemp(join(this.dir, '.lock-'))

    try {
      // Publish a populated directory atomically. A live lock cannot be replaced by rename.
      await writeFile(join(pendingLock, owner), '', { mode: 0o600 })
      const deadline = Date.now() + lockWaitMs
      while (true) {
        try {
          await rename(pendingLock, this.lockPath)
          break
        }
        catch (error) {
          if (!hasCode(error, 'EEXIST') && !hasCode(error, 'ENOTEMPTY'))
            throw error
          if (Date.now() >= deadline)
            throw new Error('Session lock timed out')
          await this.removeAbandonedLock()
          await setTimeout(25)
        }
      }

      try {
        assertWriteValid(valid)
        await action()
      }
      finally {
        await unlink(join(this.lockPath, owner))
        await this.removeEmptyLock()
      }
    }
    finally {
      await rm(pendingLock, { recursive: true, force: true })
    }
  }

  private async removeAbandonedLock(): Promise<void> {
    let owners: string[]
    try {
      owners = await readdir(this.lockPath)
    }
    catch (error) {
      if (hasCode(error, 'ENOENT'))
        return
      throw error
    }
    if (owners.length === 1) {
      const pid = /^([1-9]\d*)-[\da-f-]+$/.exec(owners[0])?.[1]
      if (!pid || isAlive(Number(pid)))
        return
      await rm(join(this.lockPath, owners[0]), { force: true })
    }
    await this.removeEmptyLock()
  }

  private async removeEmptyLock(): Promise<void> {
    try {
      await rmdir(this.lockPath)
    }
    catch (error) {
      if (!hasCode(error, 'ENOENT') && !hasCode(error, 'ENOTEMPTY') && !hasCode(error, 'EEXIST'))
        throw error
    }
  }
}

export function createSessionStore(dataDir: string, format: SessionFormat): SessionStore {
  return new SessionStore(dataDir, format === 'encrypted' ? createEncryptedSessionCodec(dataDir) : undefined)
}
