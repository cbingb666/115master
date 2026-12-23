import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CookieParseError } from '@115master/node-runtime/credentials'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  defaultCredentialsFilePath,
  formatLiveCookieEnvLine,
  loadLiveCookies,
  loadLiveCookiesFromFile,
  MASTER_115_COOKIE_ENV,
  MASTER_115_CREDENTIALS_FILE_ENV,
  parseLiveCookies,
  resolveCredentialsFilePath,
} from './cookieEnv.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-cookie-env-'))
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

async function writeSecretFile(path: string, content: string, mode = 0o600) {
  await writeFile(path, content, { mode })
  if (process.platform !== 'win32')
    await chmod(path, mode)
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

  it('formats normalized whitelisted cookies cleanly into an env line', () => {
    const cookies = parseLiveCookies('foo=drop; SEID=s-val; UID=u-val')
    expect(formatLiveCookieEnvLine(cookies)).toBe('MASTER_115_COOKIE=\'UID=u-val; SEID=s-val\'\n')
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
    expect(caught).toBeInstanceOf(CookieParseError)
    expect((caught as CookieParseError).code).toBe('COOKIE_INVALID')
    expect((caught as Error).message).not.toContain(secret)

    let caughtForeign: unknown
    try {
      parseLiveCookies(JSON.stringify([{ name: 'UID', value: secret, domain: 'example.com' }]))
    }
    catch (error) {
      caughtForeign = error
    }
    expect(caughtForeign).toBeInstanceOf(CookieParseError)
    expect((caughtForeign as CookieParseError).code).toBe('COOKIE_INVALID')
    expect((caughtForeign as Error).message).not.toContain(secret)
  })
})

describe('loadLiveCookies & unified credentials.env resolution', () => {
  it('loads from the global XDG_CONFIG_HOME/115master/credentials.env path by default', async () => {
    const dir = await makeTempDir()
    const xdgConfig = join(dir, 'xdg')
    await mkdir(join(xdgConfig, '115master'), { recursive: true })
    const globalFile = join(xdgConfig, '115master', 'credentials.env')
    await writeSecretFile(globalFile, 'MASTER_115_COOKIE=\'UID=dummy-u; CID=dummy-c; SEID=dummy-s; KID=dummy-k\'\n')

    const result = await loadLiveCookies({ env: { XDG_CONFIG_HOME: xdgConfig } })
    expect(result).toEqual({
      ok: true,
      source: 'file',
      sourcePath: globalFile,
      cookies: [
        { name: 'UID', value: 'dummy-u', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'CID', value: 'dummy-c', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'SEID', value: 'dummy-s', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'KID', value: 'dummy-k', domain: '.115.com', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
      ],
    })
  })

  it('prefers process env MASTER_115_COOKIE over credentials.env', async () => {
    const dir = await makeTempDir()
    const xdgConfig = join(dir, 'xdg')
    await mkdir(join(xdgConfig, '115master'), { recursive: true })
    await writeSecretFile(join(xdgConfig, '115master', 'credentials.env'), 'MASTER_115_COOKIE=\'UID=file-uid\'\n')

    const fromEnv = await loadLiveCookies({
      env: { [MASTER_115_COOKIE_ENV]: 'UID=env-uid; CID=env-cid', XDG_CONFIG_HOME: xdgConfig },
    })
    expect(fromEnv).toMatchObject({
      ok: true,
      source: 'env',
      sourcePath: 'env',
      cookies: [
        { name: 'UID', value: 'env-uid' },
        { name: 'CID', value: 'env-cid' },
      ],
    })
  })

  it('prefers MASTER_115_CREDENTIALS_FILE override exclusively and ignores legacy files', async () => {
    const dir = await makeTempDir()
    const xdgConfig = join(dir, 'xdg')
    await mkdir(join(xdgConfig, '115master'), { recursive: true })
    await writeSecretFile(join(xdgConfig, '115master', 'credentials.env'), 'MASTER_115_COOKIE=\'UID=global-uid\'\n')

    const explicitFile = join(dir, 'custom.env')
    await writeSecretFile(explicitFile, 'MASTER_115_COOKIE=\'UID=custom-uid\'\n')

    const customOk = await loadLiveCookies({
      env: { [MASTER_115_CREDENTIALS_FILE_ENV]: explicitFile, XDG_CONFIG_HOME: xdgConfig },
    })
    expect(customOk).toMatchObject({
      ok: true,
      source: 'file',
      sourcePath: explicitFile,
      cookies: [{ name: 'UID', value: 'custom-uid' }],
    })

    const missingCustom = await loadLiveCookies({
      env: { [MASTER_115_CREDENTIALS_FILE_ENV]: join(dir, 'missing.env'), XDG_CONFIG_HOME: xdgConfig },
    })
    expect(missingCustom).toMatchObject({ ok: false, code: 'COOKIE_FILE_MISSING' })
  })

  it('rejects files with group/world readable permissions (non-0600) without echoing content', async () => {
    const dir = await makeTempDir()
    const envFile = join(dir, 'credentials.env')
    const secret = 'SECRET_SHOULD_NOT_LEAK_12345'
    await writeSecretFile(envFile, `MASTER_115_COOKIE="UID=${secret}"\n`, 0o644)

    const result = await loadLiveCookiesFromFile(envFile, { checkPermissions: true })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('COOKIE_FILE_INSECURE')
      expect(result.message).not.toContain(secret)
    }
  })

  it('returns COOKIE_FILE_MISSING with dev:setup hint when global file is absent and COOKIE_MISSING when empty', async () => {
    const dir = await makeTempDir()
    const missing = await loadLiveCookies({ env: { XDG_CONFIG_HOME: join(dir, 'absent-xdg') } })
    expect(missing.ok).toBe(false)
    if (!missing.ok) {
      expect(missing.code).toBe('COOKIE_FILE_MISSING')
      expect(missing.message).toContain('pnpm dev:setup cookie')
      expect(missing.message).toContain('~/.config/115master/credentials.env')
    }

    const emptyFile = join(dir, 'empty.env')
    await writeSecretFile(emptyFile, 'OTHER_VAR=1\n')
    const noKey = await loadLiveCookiesFromFile(emptyFile)
    expect(noKey).toMatchObject({ ok: false, code: 'COOKIE_MISSING' })
  })

  it('resolves explicit filePath > MASTER_115_CREDENTIALS_FILE > XDG_CONFIG_HOME/115master/credentials.env', () => {
    expect(resolveCredentialsFilePath({
      filePath: '/tmp/explicit.env',
      env: { [MASTER_115_CREDENTIALS_FILE_ENV]: '/tmp/from-env.env', XDG_CONFIG_HOME: '/tmp/xdg' },
    })).toBe('/tmp/explicit.env')

    expect(resolveCredentialsFilePath({
      env: { [MASTER_115_CREDENTIALS_FILE_ENV]: '/tmp/from-env.env', XDG_CONFIG_HOME: '/tmp/xdg' },
    })).toBe('/tmp/from-env.env')

    expect(resolveCredentialsFilePath({
      env: { XDG_CONFIG_HOME: '/tmp/xdg' },
    })).toBe('/tmp/xdg/115master/credentials.env')

    expect(defaultCredentialsFilePath({ XDG_CONFIG_HOME: '/custom/config' })).toBe('/custom/config/115master/credentials.env')
  })
})
