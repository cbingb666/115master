import { Buffer } from 'node:buffer'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { SessionStore, SessionWriteCancelledError } from '@115master/node-runtime/sessionStore'
import { CookieJar } from 'tough-cookie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const origin = 'https://115.com'

describe('session store', () => {
  let directory: string

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), '115-session-test-'))
  })
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('serializes concurrent saves in private, complete snapshots', async () => {
    const sessionDir = join(directory, 'session')
    const values = ['alpha', 'beta', 'gamma']
    await Promise.all(values.map(async (value) => {
      const jar = new CookieJar()
      await jar.setCookie(`session=${value}; Domain=115.com; Secure; Path=/`, origin)
      await new SessionStore(sessionDir).save(jar)
    }))

    expect(await readdir(sessionDir)).toEqual(['cookies.json'])
    expect((await stat(sessionDir)).mode & 0o777).toBe(0o700)
    expect((await stat(join(sessionDir, 'cookies.json'))).mode & 0o777).toBe(0o600)
    const jar = await new SessionStore(sessionDir).load()
    expect(values.map(value => `session=${value}`)).toContain(await jar.getCookieString('https://webapi.115.com'))
  })

  it('encodes each snapshot before staging it and decodes it on restart', async () => {
    const fixtureCodec = {
      encode: async (plaintext: string) => Buffer.from(plaintext).toString('base64'),
      decode: async (ciphertext: string) => Buffer.from(ciphertext, 'base64').toString('utf8'),
    }
    const writer = new SessionStore(directory, fixtureCodec)
    const jar = new CookieJar()
    await jar.setCookie('session=fixture-cookie; Secure; Path=/', origin)
    const epoch = await writer.save(jar)

    expect(await readFile(join(directory, 'cookies.enc'), 'utf8')).not.toContain('fixture-cookie')
    const reader = new SessionStore(directory, fixtureCodec)
    expect(await reader.loginEpoch()).toBe(epoch)
    expect(await (await reader.load()).getCookieString(origin)).toBe('session=fixture-cookie')

    await jar.setCookie('session=fixture-replacement; Secure; Path=/', origin)
    let staged = ''
    await expect(writer.save(jar, () => {
      const temp = readdirSync(directory).find(name => name.endsWith('.tmp'))
      if (!temp)
        return true
      staged = readFileSync(join(directory, temp), 'utf8')
      return false
    })).rejects.toThrow(SessionWriteCancelledError)
    expect(staged).not.toBe('')
    expect(staged).not.toContain('fixture-replacement')
    expect(await (await reader.load()).getCookieString(origin)).toBe('session=fixture-cookie')
    expect(await readdir(directory)).toEqual(['cookies.enc'])
  })

  it('persists refreshes without resurrecting sessions cleared by another process', async () => {
    const writer = new SessionStore(directory)
    const reader = new SessionStore(directory)
    const jar = new CookieJar()
    await jar.setCookie('session=alpha; Secure; Path=/', origin)
    await writer.save(jar)

    const active = await reader.load()
    const epoch = await reader.loginEpoch()
    await active.setCookie('session=beta; Secure; Path=/', origin)
    await active.setCookie('expired=; Max-Age=0; Secure; Path=/', origin)
    await reader.update(active)
    expect(await (await writer.load()).getCookieString(origin)).toBe('session=beta')
    expect(await writer.loginEpoch()).toBe(epoch)

    await writer.clear()
    expect(await writer.loginEpoch()).not.toBe(epoch)
    expect(await reader.update(active)).toBe(false)
    expect(await (await writer.load()).getCookieString(origin)).toBe('')
  })

  it.each(['save', 'update'] as const)('cancels %s when revoked while waiting for the write lock', async (operation) => {
    const store = new SessionStore(directory)
    const jar = new CookieJar()
    await jar.setCookie('session=alpha; Secure; Path=/', origin)
    await store.save(jar)
    await jar.setCookie('session=beta; Secure; Path=/', origin)

    const lock = join(directory, 'cookies.lock')
    await mkdir(lock, { mode: 0o700 })
    await writeFile(join(lock, `${process.pid}-a`), '', { mode: 0o600 })
    let valid = true
    const result = store[operation](jar, () => valid).catch((error: unknown) => error)
    try {
      await expect.poll(async () => (await readdir(directory)).some(name => name.startsWith('.lock-')))
        .toBe(true)
      valid = false
    }
    finally {
      const releasedLock = join(directory, 'released-lock')
      await rename(lock, releasedLock)
      await rm(releasedLock, { recursive: true, force: true })
    }

    expect(await result).toBeInstanceOf(SessionWriteCancelledError)
    expect(await (await store.load()).getCookieString(origin)).toBe('session=alpha')
    expect(await readdir(directory)).toEqual(['cookies.json'])
  })

  it.each(['save', 'update'] as const)('cleans up a staged %s revoked before commit', async (operation) => {
    const store = new SessionStore(directory)
    const jar = new CookieJar()
    await jar.setCookie('session=alpha; Secure; Path=/', origin)
    await store.save(jar)
    await jar.setCookie('session=beta; Secure; Path=/', origin)

    const valid = () => !readdirSync(directory).some(name => name.endsWith('.tmp'))
    await expect(store[operation](jar, valid)).rejects.toThrow(SessionWriteCancelledError)
    expect(await (await store.load()).getCookieString(origin)).toBe('session=alpha')
    expect(await readdir(directory)).toEqual(['cookies.json'])
  })

  it('only clears a local gate while the accepted login still owns the session', async () => {
    const store = new SessionStore(directory)
    const epoch = await store.save(new CookieJar())
    let cleared = 0
    await store.withLoginEpoch(epoch, async () => {
      cleared++
    })
    expect(cleared).toBe(1)
    await new SessionStore(directory).clear()
    await store.withLoginEpoch(epoch, async () => {
      cleared++
    })
    expect(cleared).toBe(1)
  })

  it('reports corrupted session data without disclosing its contents', async () => {
    await writeFile(join(directory, 'cookies.json'), 'corrupted-secret', { mode: 0o600 })
    await expect(new SessionStore(directory).load()).rejects.toThrow(/^Cannot read the saved 115 session$/)
  })
})
