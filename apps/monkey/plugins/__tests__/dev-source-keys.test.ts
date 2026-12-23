import type { ResolvedConfig } from 'vite'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { DEV_SOURCE_CORS_ORIGINS, devSourceKeysPlugin, resolveDevSourceKeys } from '../dev-source-keys.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-dev-source-keys-'))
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

describe('devSourceKeysPlugin & resolveDevSourceKeys', () => {
  it('reads StashDB, ThePornDB, and TMDB keys from unified credentials.env without exposing MASTER_115_COOKIE', async () => {
    const dir = await makeTempDir()
    const xdg = join(dir, 'xdg')
    await mkdir(join(xdg, '115master'), { recursive: true })
    const file = join(xdg, '115master', 'credentials.env')
    await writeSecretFile(
      file,
      [
        'MASTER_115_COOKIE=\'UID=secret-cookie\'',
        'STASHDB_ENDPOINT=\'https://stash.example.test/graphql\'',
        'STASHDB_API_KEY=\'fake-stash-key\'',
        'THEPORNDB_API_KEY=\'fake-tpdb-key\'',
        'TMDB_API_KEY=\'fake-tmdb-key\'',
      ].join('\n'),
    )

    const plugin = devSourceKeysPlugin({ env: { XDG_CONFIG_HOME: xdg } })
    expect(plugin.apply).toBe('serve')

    const server: { host?: string, cors?: unknown } = { host: '0.0.0.0' }
    const clientEnv: Record<string, string | undefined> = {}
    const hook = plugin.configResolved as (config: ResolvedConfig) => void
    hook({ server, env: clientEnv } as unknown as ResolvedConfig)

    expect(server.host).toBe('127.0.0.1')
    expect(server.cors).toEqual({ origin: DEV_SOURCE_CORS_ORIGINS })
    expect(clientEnv).toEqual({
      STASHDB_ENDPOINT: 'https://stash.example.test/graphql',
      STASHDB_API_KEY: 'fake-stash-key',
      THEPORNDB_API_KEY: 'fake-tpdb-key',
      TMDB_API_KEY: 'fake-tmdb-key',
    })
    expect('MASTER_115_COOKIE' in clientEnv).toBe(false)
  })

  it('prefers process env over file and enforces StashDB same-origin override constraint', async () => {
    const dir = await makeTempDir()
    const file = join(dir, 'credentials.env')
    await writeSecretFile(
      file,
      'STASHDB_API_KEY=\'file-stash\'\nTHEPORNDB_API_KEY=\'file-tpdb\'\nTMDB_API_KEY=\'file-tmdb\'\n',
    )

    const resolved = resolveDevSourceKeys({
      filePath: file,
      env: {
        STASHDB_ENDPOINT: 'https://other.example.test/graphql',
        TMDB_API_KEY: 'env-tmdb',
      },
    })
    expect(resolved).toEqual({
      STASHDB_ENDPOINT: 'https://other.example.test/graphql',
      STASHDB_API_KEY: undefined,
      THEPORNDB_API_KEY: 'file-tpdb',
      TMDB_API_KEY: 'env-tmdb',
    })
  })

  it('keeps server config untouched when no source keys are configured', async () => {
    const dir = await makeTempDir()
    const plugin = devSourceKeysPlugin({ env: { XDG_CONFIG_HOME: join(dir, 'missing') } })
    const server: { host?: string, cors?: unknown } = { host: '0.0.0.0' }
    const clientEnv: Record<string, string | undefined> = {}
    const hook = plugin.configResolved as (config: ResolvedConfig) => void
    hook({ server, env: clientEnv } as unknown as ResolvedConfig)

    expect(server.host).toBe('0.0.0.0')
    expect(server.cors).toBeUndefined()
    expect(clientEnv).toEqual({})
  })

  it('ignores insecure credentials file with a redacted warning and falls back to process env only', async () => {
    if (process.platform === 'win32')
      return
    const dir = await makeTempDir()
    const file = join(dir, 'credentials.env')
    const secret = 'NEVER_LEAK_FILE_SECRET'
    await writeSecretFile(file, `TMDB_API_KEY='${secret}'\nTHEPORNDB_API_KEY='${secret}'\n`, 0o644)

    const onWarning = vi.fn()
    const resolved = resolveDevSourceKeys({
      filePath: file,
      env: { TMDB_API_KEY: 'env-only-tmdb' },
      checkPermissions: true,
      onWarning,
    })

    expect(onWarning).toHaveBeenCalledOnce()
    expect(onWarning.mock.calls[0]![0]).toContain('CREDENTIALS_FILE_INSECURE')
    expect(onWarning.mock.calls[0]![0]).not.toContain(secret)
    expect(resolved).toEqual({
      STASHDB_ENDPOINT: undefined,
      STASHDB_API_KEY: undefined,
      THEPORNDB_API_KEY: undefined,
      TMDB_API_KEY: 'env-only-tmdb',
    })
  })
})
