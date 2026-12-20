import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { CookieJar } from 'tough-cookie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSessionStore,
  defaultDataDir,
  sessionSnapshotFilename,
  SessionStore,
  SessionWriteCancelledError,
} from './sessionStore.ts'

const origin = 'https://115.com'

function codedError(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`errno:${code}`), { code })
}

describe('sessionStore', () => {
  let directory: string
  let savedXdgDataHome: string | undefined

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), '115-node-runtime-session-'))
    savedXdgDataHome = process.env.XDG_DATA_HOME
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    if (savedXdgDataHome === undefined)
      delete process.env.XDG_DATA_HOME
    else
      process.env.XDG_DATA_HOME = savedXdgDataHome
    await rm(directory, { recursive: true, force: true })
  })

  it('resolves defaultDataDir and sessionSnapshotFilename for plain and encrypted formats', () => {
    expect(sessionSnapshotFilename('plain')).toBe('cookies.json')
    expect(sessionSnapshotFilename('encrypted')).toBe('cookies.enc')

    if (process.platform === 'linux') {
      process.env.XDG_DATA_HOME = '/custom/xdg-data'
      expect(defaultDataDir('plain')).toBe(join('/custom/xdg-data', '115master-mcp'))
      expect(defaultDataDir('encrypted')).toBe(join('/custom/xdg-data', '115master-mcp', 'playwright'))

      process.env.XDG_DATA_HOME = 'relative/path'
      expect(defaultDataDir('plain')).toBe(join(homedir(), '.local', 'share', '115master-mcp'))
    }
  })

  it('creates private directory and atomic snapshot on save, supports update/clear/attempt/withLoginEpoch', async () => {
    const sessionDir = join(directory, 'nested', 'session')
    const store = createSessionStore(sessionDir, 'plain')

    expect(await store.loginEpoch()).toBeUndefined()
    expect(await (await store.load()).getCookieString(origin)).toBe('')

    const jar = new CookieJar()
    await jar.setCookie('UID=alpha; Domain=115.com; Secure; Path=/', origin)
    const epoch = await store.save(jar)

    expect(await readdir(sessionDir)).toEqual(['cookies.json'])
    if (process.platform !== 'win32') {
      expect((await stat(sessionDir)).mode & 0o777).toBe(0o700)
      expect((await stat(join(sessionDir, 'cookies.json'))).mode & 0o777).toBe(0o600)
    }

    const loaded = await store.load()
    expect(await loaded.getCookieString('https://webapi.115.com')).toBe('UID=alpha')
    expect(await store.loginEpoch()).toBe(epoch)

    expect(await store.update(new CookieJar())).toBe(false)

    await loaded.setCookie('UID=beta; Domain=115.com; Secure; Path=/', origin)
    expect(await store.update(loaded, undefined, { epoch })).toBe(true)
    expect(await store.loginEpoch()).toBe(epoch)
    expect(await (await store.load()).getCookieString(origin)).toBe('UID=beta')

    await expect(store.save(loaded, undefined, { epoch: 'stale-epoch' })).rejects.toThrow(SessionWriteCancelledError)

    let ran = 0
    await store.withLoginEpoch(epoch, async () => {
      ran++
    })
    expect(ran).toBe(1)

    await store.clear()
    const clearedEpoch = await store.loginEpoch()
    expect(clearedEpoch).toBeDefined()
    expect(clearedEpoch).not.toBe(epoch)
    expect(await (await store.load()).getCookieString(origin)).toBe('')
    expect(await store.update(loaded)).toBe(false)

    await store.withLoginEpoch(epoch, async () => {
      ran++
    })
    expect(ran).toBe(1)
  })

  it('rejects symlinks (O_NOFOLLOW), overly permissive file/directory modes, and invalid snapshots', async () => {
    if (process.platform === 'win32')
      return

    const symlinkDir = join(directory, 'symlink-case')
    await mkdir(symlinkDir, { mode: 0o700 })
    const target = join(directory, 'external.json')
    await writeFile(target, JSON.stringify({ version: 1, revision: 'r1', cookies: [] }), { mode: 0o600 })
    await symlink(target, join(symlinkDir, 'cookies.json'))
    await expect(new SessionStore(symlinkDir).load()).rejects.toThrow(/^Cannot read the saved 115 session$/)

    const openFileDir = join(directory, 'open-file-case')
    const openFileStore = new SessionStore(openFileDir)
    await openFileStore.save(new CookieJar())
    await chmod(join(openFileDir, 'cookies.json'), 0o644)
    await expect(openFileStore.load()).rejects.toThrow(/^Cannot read the saved 115 session$/)

    const openDir = join(directory, 'open-dir-case')
    await mkdir(openDir, { mode: 0o755 })
    await chmod(openDir, 0o755)
    await writeFile(join(openDir, 'cookies.json'), JSON.stringify({ version: 1, revision: 'r1', cookies: [] }), { mode: 0o600 })
    await expect(new SessionStore(openDir).load()).rejects.toThrow(/^Cannot read the saved 115 session$/)
    await expect(new SessionStore(openDir).save(new CookieJar())).rejects.toThrow(/^Cannot save the 115 session$/)

    const invalidDir = join(directory, 'invalid-snapshot-case')
    await mkdir(invalidDir, { mode: 0o700 })
    await writeFile(join(invalidDir, 'cookies.json'), JSON.stringify({ version: 2, revision: 'r1', cookies: [] }), { mode: 0o600 })
    await expect(new SessionStore(invalidDir).load()).rejects.toThrow(/^Cannot read the saved 115 session$/)
  })

  it('reclaims abandoned locks left by dead processes and saves cleanly', async () => {
    const sessionDir = join(directory, 'abandoned-lock')
    await mkdir(sessionDir, { mode: 0o700 })
    const lockDir = join(sessionDir, 'cookies.lock')
    await mkdir(lockDir, { mode: 0o700 })
    const deadPid = 987654
    await writeFile(join(lockDir, `${deadPid}-00000000-0000-4000-8000-000000000001`), '', { mode: 0o600 })

    const originalKill = process.kill.bind(process)
    vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
      if (pid === deadPid && signal === 0)
        throw codedError('ESRCH')
      return originalKill(pid, signal)
    })

    const store = new SessionStore(sessionDir)
    const jar = new CookieJar()
    await jar.setCookie('UID=recovered; Domain=115.com; Secure; Path=/', origin)
    await store.save(jar)

    expect(await readdir(sessionDir)).toEqual(['cookies.json'])
    expect(await (await store.load()).getCookieString(origin)).toBe('UID=recovered')
  })

  it('waits on a live lock, proceeds after release, and fails cleanly with cleanup on lock timeout', async () => {
    const sessionDir = join(directory, 'live-lock')
    await mkdir(sessionDir, { mode: 0o700 })
    const lockDir = join(sessionDir, 'cookies.lock')
    await mkdir(lockDir, { mode: 0o700 })
    await writeFile(join(lockDir, `${process.pid}-holder`), '', { mode: 0o600 })

    const store = new SessionStore(sessionDir)
    const jar = new CookieJar()
    await jar.setCookie('UID=after-release; Domain=115.com; Secure; Path=/', origin)

    const pendingSave = store.save(jar)
    await expect.poll(async () => (await readdir(sessionDir)).some(name => name.startsWith('.lock-'))).toBe(true)

    const released = join(sessionDir, 'released-lock')
    await rename(lockDir, released)
    await rm(released, { recursive: true, force: true })

    await pendingSave
    expect(await readdir(sessionDir)).toEqual(['cookies.json'])
    expect(await (await store.load()).getCookieString(origin)).toBe('UID=after-release')

    await mkdir(lockDir, { mode: 0o700 })
    await writeFile(join(lockDir, `${process.pid}-stuck`), '', { mode: 0o600 })
    const nowSpy = vi.spyOn(Date, 'now')
    nowSpy.mockReturnValueOnce(1_000).mockReturnValue(10_000)

    await expect(store.save(jar)).rejects.toThrow(/^Cannot save the 115 session$/)
    const entries = await readdir(sessionDir)
    expect(entries.some(name => name.startsWith('.lock-'))).toBe(false)
    expect(entries).toContain('cookies.lock')
    expect(JSON.parse(await readFile(join(sessionDir, 'cookies.json'), 'utf8'))).toMatchObject({ version: 1 })
  })
})
