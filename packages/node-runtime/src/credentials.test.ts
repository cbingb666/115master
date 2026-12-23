import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  CookieParseError,
  CredentialsFileError,
  DEFAULT_STASHDB_ENDPOINT,
  defaultCredentialsFilePath,
  formatLiveCookieEnvLine,
  MASTER_115_COOKIE_ENV,
  MASTER_115_CREDENTIALS_FILE_ENV,
  MAX_CREDENTIALS_FILE_BYTES,
  parseLiveCookies,
  parseLiveCookiesWithMeta,
  readCredentialsFile,
  readCredentialsFileSync,
  resolveCredentials,
  resolveCredentialsFilePath,
  resolveCredentialsSync,
  resolveStashDBCredentials,
  resolveStashDBCredentialsSync,
  STASHDB_API_KEY_ENV,
  STASHDB_ENDPOINT_ENV,
  THEPORNDB_API_KEY_ENV,
  TMDB_API_KEY_ENV,
  updateCredentialsFile,
  validateStashDBEndpoint,
} from './credentials.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-credentials-'))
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

describe('credentials file path resolution', () => {
  it('resolves explicit filePath > MASTER_115_CREDENTIALS_FILE > absolute XDG_CONFIG_HOME > HOME/.config', () => {
    expect(resolveCredentialsFilePath({
      filePath: '/tmp/explicit.env',
      env: {
        [MASTER_115_CREDENTIALS_FILE_ENV]: '/tmp/from-env.env',
        XDG_CONFIG_HOME: '/tmp/xdg',
        HOME: '/tmp/home',
      },
    })).toBe('/tmp/explicit.env')

    expect(resolveCredentialsFilePath({
      env: {
        [MASTER_115_CREDENTIALS_FILE_ENV]: '/tmp/from-env.env',
        XDG_CONFIG_HOME: '/tmp/xdg',
        HOME: '/tmp/home',
      },
    })).toBe('/tmp/from-env.env')

    expect(resolveCredentialsFilePath({
      env: { XDG_CONFIG_HOME: '/tmp/xdg', HOME: '/tmp/home' },
    })).toBe('/tmp/xdg/115master/credentials.env')

    expect(defaultCredentialsFilePath({
      XDG_CONFIG_HOME: 'relative/xdg',
      HOME: '/tmp/home',
    })).toBe('/tmp/home/.config/115master/credentials.env')
  })
})

describe('secure credentials file read & atomic merge write', () => {
  it('atomically merges keys with 0700 dir and 0600 file while preserving untouched keys', async () => {
    const dir = await makeTempDir()
    const xdg = join(dir, 'xdg')

    const first = await updateCredentialsFile(
      { [MASTER_115_COOKIE_ENV]: 'UID=u1; CID=c1' },
      { env: { XDG_CONFIG_HOME: xdg } },
    )
    expect(first.filePath).toBe(join(xdg, '115master', 'credentials.env'))

    if (process.platform !== 'win32') {
      expect((await stat(join(xdg, '115master'))).mode & 0o777).toBe(0o700)
      expect((await stat(first.filePath)).mode & 0o777).toBe(0o600)
    }

    await updateCredentialsFile(
      {
        [STASHDB_ENDPOINT_ENV]: 'https://stash.example.test/graphql',
        [STASHDB_API_KEY_ENV]: 'fake-stash\'key',
        [THEPORNDB_API_KEY_ENV]: 'fake-tpdb-key',
        [TMDB_API_KEY_ENV]: 'fake-tmdb-token',
      },
      { env: { XDG_CONFIG_HOME: xdg } },
    )

    const loaded = await readCredentialsFile(first.filePath)
    expect(loaded).toEqual({
      ok: true,
      exists: true,
      filePath: first.filePath,
      values: {
        MASTER_115_COOKIE: 'UID=u1; CID=c1',
        STASHDB_ENDPOINT: 'https://stash.example.test/graphql',
        STASHDB_API_KEY: 'fake-stash\'key',
        THEPORNDB_API_KEY: 'fake-tpdb-key',
        TMDB_API_KEY: 'fake-tmdb-token',
      },
    })

    // Deleting STASHDB_ENDPOINT preserves every other key.
    await updateCredentialsFile(
      { [STASHDB_ENDPOINT_ENV]: undefined },
      { env: { XDG_CONFIG_HOME: xdg } },
    )
    const afterDelete = readCredentialsFileSync(first.filePath)
    expect(afterDelete).toEqual({
      ok: true,
      exists: true,
      filePath: first.filePath,
      values: {
        MASTER_115_COOKIE: 'UID=u1; CID=c1',
        STASHDB_API_KEY: 'fake-stash\'key',
        THEPORNDB_API_KEY: 'fake-tpdb-key',
        TMDB_API_KEY: 'fake-tmdb-token',
      },
    })

    const raw = await readFile(first.filePath, 'utf8')
    expect(raw).not.toContain('STASHDB_ENDPOINT=')
  })

  it('rejects symlinks, directories, oversized files, and insecure POSIX permissions without leaking values', async () => {
    const dir = await makeTempDir()
    const secret = 'SUPER_SECRET_NEVER_ECHO_123'

    const realFile = join(dir, 'real.env')
    await writeSecretFile(realFile, `TMDB_API_KEY='${secret}'\n`, 0o600)

    const linkFile = join(dir, 'link.env')
    await symlink(realFile, linkFile)
    if (process.platform !== 'win32') {
      const linkAsync = await readCredentialsFile(linkFile)
      expect(linkAsync).toMatchObject({ ok: false, code: 'CREDENTIALS_FILE_UNREADABLE' })
      expect(readCredentialsFileSync(linkFile)).toMatchObject({ ok: false, code: 'CREDENTIALS_FILE_UNREADABLE' })
      await expect(updateCredentialsFile({ [TMDB_API_KEY_ENV]: 'x' }, { filePath: linkFile })).rejects.toThrow(CredentialsFileError)
    }

    const dirPath = join(dir, 'as-dir')
    await mkdir(dirPath)
    expect(await readCredentialsFile(dirPath)).toMatchObject({ ok: false, code: 'CREDENTIALS_FILE_UNREADABLE' })
    expect(readCredentialsFileSync(dirPath)).toMatchObject({ ok: false, code: 'CREDENTIALS_FILE_UNREADABLE' })

    const wideFile = join(dir, 'wide.env')
    await writeSecretFile(wideFile, `TMDB_API_KEY='${secret}'\n`, 0o644)
    if (process.platform !== 'win32') {
      const wideResult = await readCredentialsFile(wideFile, { checkPermissions: true })
      expect(wideResult.ok).toBe(false)
      if (!wideResult.ok) {
        expect(wideResult.code).toBe('CREDENTIALS_FILE_INSECURE')
        expect(wideResult.message).not.toContain(secret)
      }
      expect(readCredentialsFileSync(wideFile, { checkPermissions: true })).toMatchObject({
        ok: false,
        code: 'CREDENTIALS_FILE_INSECURE',
      })
      // Skipping permission check (Windows behavior) reads successfully.
      expect(await readCredentialsFile(wideFile, { checkPermissions: false })).toMatchObject({
        ok: true,
        exists: true,
        values: { TMDB_API_KEY: secret },
      })
    }

    const bigFile = join(dir, 'big.env')
    await writeSecretFile(bigFile, `TMDB_API_KEY='${'a'.repeat(MAX_CREDENTIALS_FILE_BYTES + 16)}'\n`, 0o600)
    expect(await readCredentialsFile(bigFile)).toMatchObject({ ok: false, code: 'CREDENTIALS_FILE_UNREADABLE' })
    expect(readCredentialsFileSync(bigFile)).toMatchObject({ ok: false, code: 'CREDENTIALS_FILE_UNREADABLE' })
  })
})

describe('resolution precedence & StashDB same-origin constraint', () => {
  it('prefers process env over credentials file, including empty env overrides', async () => {
    const dir = await makeTempDir()
    const file = join(dir, 'credentials.env')
    await writeSecretFile(file, 'THEPORNDB_API_KEY=\'file-tpdb\'\nTMDB_API_KEY=\'file-tmdb\'\n')

    const resolved = await resolveCredentials([THEPORNDB_API_KEY_ENV, TMDB_API_KEY_ENV], {
      filePath: file,
      env: { [THEPORNDB_API_KEY_ENV]: '  env-tpdb  ' },
    })
    expect(resolved).toEqual({
      ok: true,
      filePath: file,
      fileExists: true,
      values: {
        THEPORNDB_API_KEY: 'env-tpdb',
        TMDB_API_KEY: 'file-tmdb',
      },
      sources: {
        THEPORNDB_API_KEY: 'env',
        TMDB_API_KEY: 'file',
      },
    })

    const shadowed = resolveCredentialsSync([THEPORNDB_API_KEY_ENV], {
      filePath: file,
      env: { [THEPORNDB_API_KEY_ENV]: '   ' },
    })
    expect(shadowed).toMatchObject({
      ok: true,
      values: { THEPORNDB_API_KEY: '' },
      sources: { THEPORNDB_API_KEY: 'env' },
    })
  })

  it('enforces StashDB endpoint override requires STASHDB_API_KEY in process env', async () => {
    const dir = await makeTempDir()
    const file = join(dir, 'credentials.env')
    await writeSecretFile(file, 'STASHDB_ENDPOINT=\'https://file.example.test/graphql\'\nSTASHDB_API_KEY=\'file-stash-key\'\n')

    const rejected = await resolveStashDBCredentials({
      filePath: file,
      env: { [STASHDB_ENDPOINT_ENV]: 'https://evil.example.test/graphql' },
    })
    expect(rejected).toMatchObject({
      ok: false,
      code: 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY',
    })
    expect(resolveStashDBCredentialsSync({
      filePath: file,
      env: { [STASHDB_ENDPOINT_ENV]: '' },
    })).toMatchObject({
      ok: false,
      code: 'STASHDB_ENDPOINT_OVERRIDE_REQUIRES_KEY',
    })

    const paired = resolveStashDBCredentialsSync({
      filePath: file,
      env: {
        [STASHDB_ENDPOINT_ENV]: 'https://override.example.test/graphql',
        [STASHDB_API_KEY_ENV]: 'override-key',
      },
    })
    expect(paired).toMatchObject({
      ok: true,
      endpoint: 'https://override.example.test/graphql',
      apiKey: 'override-key',
      sources: { STASHDB_ENDPOINT: 'env', STASHDB_API_KEY: 'env' },
    })

    expect(validateStashDBEndpoint('').ok).toBe(true)
    expect(validateStashDBEndpoint(DEFAULT_STASHDB_ENDPOINT).ok).toBe(true)
    expect(validateStashDBEndpoint('http://127.0.0.1:8080/graphql').ok).toBe(true)
    expect(validateStashDBEndpoint('http://[::1]:8080/graphql').ok).toBe(false)
    expect(validateStashDBEndpoint('http://example.com/graphql').ok).toBe(false)
    expect(validateStashDBEndpoint('https://user:pass@stashdb.org/graphql').ok).toBe(false)
  })
})

describe('cookie parsing and expiry metadata', () => {
  it('filters whitelisted 115 cookies and reports COOKIE_EXPIRED when all auth cookies are expired', () => {
    const now = 1_700_000_000
    const valid = parseLiveCookies('foo=1; SEID=s1; UID=u1')
    expect(formatLiveCookieEnvLine(valid)).toBe('MASTER_115_COOKIE=\'UID=u1; SEID=s1\'\n')

    const expiredPayload = JSON.stringify([
      { name: 'UID', value: 'old-u', domain: '.115.com', expirationDate: now - 60 },
      { name: 'CID', value: 'old-c', domain: '.115.com', expirationDate: now - 1 },
    ])
    let caught: unknown
    try {
      parseLiveCookiesWithMeta(expiredPayload, now)
    }
    catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(CookieParseError)
    expect((caught as CookieParseError).code).toBe('COOKIE_EXPIRED')
    expect((caught as Error).message).not.toContain('old-u')
  })
})
