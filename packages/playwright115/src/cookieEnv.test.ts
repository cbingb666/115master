import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  CookieEnvError,
  loadLiveCookiesFromFile,
  MASTER_115_COOKIE_FILE_ENV,
  parseLiveCookies,
  resolveCookieFilePath,
} from './cookieEnv.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-cookie-env-'))
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

describe('parseLiveCookies', () => {
  it('parses a standard Cookie header string and filters non-whitelisted names', () => {
    const cookies = parseLiveCookies('Cookie: foo=bar; SEID=fake-seid; UID=fake-uid; other=1; KID=fake-kid; CID=fake-cid')
    expect(cookies).toEqual([
      { name: 'UID', value: 'fake-uid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'CID', value: 'fake-cid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'SEID', value: 'fake-seid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      { name: 'KID', value: 'fake-kid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
    ])
  })

  it('parses Cookie-Editor JSON array, filters foreign domains and expired entries, and prefers apex 115.com', () => {
    const now = 1_700_000_000
    const raw = JSON.stringify([
      { name: 'UID', value: 'evil-uid', domain: '.evil.com', path: '/' },
      { name: 'UID', value: 'sub-uid', domain: 'my.115.com', path: '/', expirationDate: now + 3600 },
      { name: 'UID', value: 'apex-uid', domain: '.115.com', path: '/', expirationDate: now + 7200 },
      { name: 'CID', value: 'expired-cid', domain: '.115.com', path: '/', expirationDate: now - 10 },
      { name: 'SEID', value: 'valid-seid', domain: '115.com', path: '/web', httpOnly: false, secure: false },
      { name: 'PHPSESSID', value: 'ignored', domain: '.115.com', path: '/' },
    ])

    const cookies = parseLiveCookies(raw, now)
    expect(cookies).toEqual([
      { name: 'UID', value: 'apex-uid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: now + 7200 },
      { name: 'SEID', value: 'valid-seid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
    ])
  })

  it('supports storageState JSON objects with a cookies array', () => {
    const raw = JSON.stringify({
      cookies: [
        { name: 'KID', value: 'state-kid', domain: '.115.com', path: '/', expires: -1 },
      ],
      origins: [],
    })
    expect(parseLiveCookies(raw)).toEqual([
      { name: 'KID', value: 'state-kid', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
    ])
  })

  it('never leaks raw cookie secrets in thrown error messages', () => {
    const secret = 'SUPER_SECRET_DUMMY_TOKEN_987654'
    let caught: unknown
    try {
      parseLiveCookies(`[invalid json ${secret}`)
    }
    catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(CookieEnvError)
    expect((caught as CookieEnvError).code).toBe('COOKIE_INVALID')
    expect((caught as Error).message).not.toContain(secret)

    let caughtForeign: unknown
    try {
      parseLiveCookies(JSON.stringify([{ name: 'UID', value: secret, domain: 'example.com' }]))
    }
    catch (error) {
      caughtForeign = error
    }
    expect(caughtForeign).toBeInstanceOf(CookieEnvError)
    expect((caughtForeign as CookieEnvError).code).toBe('COOKIE_INVALID')
    expect((caughtForeign as Error).message).not.toContain(secret)
  })
})

describe('loadLiveCookiesFromFile', () => {
  it('loads MASTER_115_COOKIE from a 0600 .env.local file', async () => {
    const dir = await makeTempDir()
    const envFile = join(dir, '.env.local')
    await writeFile(envFile, 'STASHDB_API_KEY=ignored\nMASTER_115_COOKIE="UID=dummy-u; CID=dummy-c; SEID=dummy-s; KID=dummy-k"\n', { mode: 0o600 })
    await chmod(envFile, 0o600)

    const result = await loadLiveCookiesFromFile(envFile)
    expect(result).toEqual({
      ok: true,
      sourcePath: envFile,
      cookies: [
        { name: 'UID', value: 'dummy-u', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'CID', value: 'dummy-c', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'SEID', value: 'dummy-s', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'KID', value: 'dummy-k', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      ],
    })
  })

  it('rejects files with group/world readable permissions (non-0600) without echoing content', async () => {
    const dir = await makeTempDir()
    const envFile = join(dir, '.env.local')
    const secret = 'SECRET_SHOULD_NOT_LEAK_12345'
    await writeFile(envFile, `MASTER_115_COOKIE="UID=${secret}"\n`)
    await chmod(envFile, 0o644)

    const result = await loadLiveCookiesFromFile(envFile, { checkPermissions: true })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('COOKIE_FILE_INSECURE')
      expect(result.message).not.toContain(secret)
    }
  })

  it('returns COOKIE_FILE_MISSING when file does not exist and COOKIE_MISSING when key is absent', async () => {
    const dir = await makeTempDir()
    const missing = await loadLiveCookiesFromFile(join(dir, 'absent.env'))
    expect(missing).toMatchObject({ ok: false, code: 'COOKIE_FILE_MISSING' })

    const envFile = join(dir, '.env.local')
    await writeFile(envFile, 'THEPORNDB_API_KEY=dummy\n', { mode: 0o600 })
    await chmod(envFile, 0o600)
    const noKey = await loadLiveCookiesFromFile(envFile)
    expect(noKey).toMatchObject({ ok: false, code: 'COOKIE_MISSING' })
  })

  it('resolves explicit cookieFile > MASTER_115_COOKIE_FILE env > repoRoot/.env.local', () => {
    expect(resolveCookieFilePath({
      cookieFile: '/tmp/explicit.env',
      repoRoot: '/tmp/repo',
      env: { [MASTER_115_COOKIE_FILE_ENV]: '/tmp/from-env.env' },
    })).toBe('/tmp/explicit.env')

    expect(resolveCookieFilePath({
      repoRoot: '/tmp/repo',
      env: { [MASTER_115_COOKIE_FILE_ENV]: '/tmp/from-env.env' },
    })).toBe('/tmp/from-env.env')

    expect(resolveCookieFilePath({
      repoRoot: '/tmp/repo',
      env: {},
    })).toBe('/tmp/repo/.env.local')
  })
})
