import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import {
  buildPlaywrightCliConfig,
  DEFAULT_SCRIPT_MANAGER,
  ExtensionUnavailableError,
  getScriptManagerAdapter,
  InvalidScriptManagerError,
  isValidScriptManagerName,
  listConfiguredManagers,
  MASTER_115_DEBUG_MANAGER_ENV,
  resolveManagerPaths,
  resolveScriptManagerName,
  syncConfigInitPage,
  validateUnpackedExtensionDir,
  writeConfigAtomic,
} from './scriptManagers.ts'

async function makeTempDir() {
  const dir = await mkdtemp(join(tmpdir(), '115master-script-managers-'))
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

describe('scriptManagers', () => {
  it('validates safe manager names and resolves defaults', () => {
    expect(isValidScriptManagerName('scriptcat')).toBe(true)
    expect(isValidScriptManagerName('tampermonkey')).toBe(true)
    expect(isValidScriptManagerName('violentmonkey-mv3')).toBe(true)
    expect(isValidScriptManagerName('custom-1')).toBe(true)

    expect(isValidScriptManagerName('')).toBe(false)
    expect(isValidScriptManagerName('-leading')).toBe(false)
    expect(isValidScriptManagerName('UpperCase')).toBe(false)
    expect(isValidScriptManagerName('under_score')).toBe(false)
    expect(isValidScriptManagerName('../escape')).toBe(false)
    expect(isValidScriptManagerName('a/b')).toBe(false)
    expect(isValidScriptManagerName('has space')).toBe(false)

    expect(resolveScriptManagerName(undefined, {})).toBe(DEFAULT_SCRIPT_MANAGER)
    expect(resolveScriptManagerName(undefined, { [MASTER_115_DEBUG_MANAGER_ENV]: 'tampermonkey' })).toBe('tampermonkey')
    expect(resolveScriptManagerName('violentmonkey-mv3', { [MASTER_115_DEBUG_MANAGER_ENV]: 'tampermonkey' })).toBe('violentmonkey-mv3')
    expect(() => resolveScriptManagerName('../evil', {})).toThrow(InvalidScriptManagerError)
  })

  it('resolves isolated per-manager paths under managers/<name>/', () => {
    const defaultPaths = resolveManagerPaths({ cacheDir: '/tmp/live-debug-root' })
    expect(defaultPaths).toMatchObject({
      name: 'scriptcat',
      cacheDir: '/tmp/live-debug-root',
      managerDir: '/tmp/live-debug-root/managers/scriptcat',
      extensionDir: '/tmp/live-debug-root/managers/scriptcat/extension',
      profileDir: '/tmp/live-debug-root/managers/scriptcat/profile',
      configPath: '/tmp/live-debug-root/managers/scriptcat/cli.config.json',
    })

    const customPaths = resolveManagerPaths({
      manager: 'tampermonkey',
      cacheDir: '/tmp/live-debug-root',
      extensionDir: '/opt/extensions/tampermonkey',
    })
    expect(customPaths).toMatchObject({
      name: 'tampermonkey',
      managerDir: '/tmp/live-debug-root/managers/tampermonkey',
      extensionDir: '/opt/extensions/tampermonkey',
      profileDir: '/tmp/live-debug-root/managers/tampermonkey/profile',
      configPath: '/tmp/live-debug-root/managers/tampermonkey/cli.config.json',
    })
  })

  it('validates unpacked extension directories and rejects missing or corrupt manifest.json', async () => {
    const root = await makeTempDir()
    const validDir = join(root, 'valid-ext')
    await mkdir(validDir, { recursive: true })
    await writeFile(join(validDir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Test' }))
    await expect(validateUnpackedExtensionDir(validDir)).resolves.toBeUndefined()

    const missingDir = join(root, 'missing-ext')
    await mkdir(missingDir, { recursive: true })
    await expect(validateUnpackedExtensionDir(missingDir)).rejects.toThrow(ExtensionUnavailableError)

    const corruptDir = join(root, 'corrupt-ext')
    await mkdir(corruptDir, { recursive: true })
    await writeFile(join(corruptDir, 'manifest.json'), '{not-json')
    await expect(validateUnpackedExtensionDir(corruptDir)).rejects.toThrow(ExtensionUnavailableError)

    await expect(validateUnpackedExtensionDir(join(root, 'bad,comma'))).rejects.toThrow(ExtensionUnavailableError)

    const customAdapter = getScriptManagerAdapter('tampermonkey')
    expect(customAdapter.kind).toBe('unpacked')
    const customPaths = resolveManagerPaths({ manager: 'tampermonkey', cacheDir: root })
    await expect(customAdapter.prepareExtension({
      paths: customPaths,
      explicitExtensionDir: false,
      signal: new AbortController().signal,
    })).rejects.toThrow(InvalidScriptManagerError)

    const customWithDirPaths = resolveManagerPaths({
      manager: 'tampermonkey',
      cacheDir: root,
      extensionDir: validDir,
    })
    await expect(customAdapter.prepareExtension({
      paths: customWithDirPaths,
      explicitExtensionDir: true,
      signal: new AbortController().signal,
    })).resolves.toBeUndefined()
  })

  it('syncs browser.initPage atomically with 0600 permissions and skips writes when unchanged', async () => {
    const root = await makeTempDir()
    const paths = resolveManagerPaths({
      manager: 'scriptcat',
      cacheDir: root,
      initPagePath: '/deleted-worktree/packages/playwright115/src/initLiveCookies.cjs',
    })
    await writeConfigAtomic(paths.configPath, buildPlaywrightCliConfig(paths, '/opt/chrome'))

    const newInitPage = '/current-worktree/packages/playwright115/src/initLiveCookies.cjs'
    expect(await syncConfigInitPage(paths.configPath, newInitPage)).toBe(true)
    expect(await syncConfigInitPage(paths.configPath, newInitPage)).toBe(false)

    const updated = JSON.parse(await readFile(paths.configPath, 'utf8')) as {
      browser: { initPage: string[], launchOptions: { executablePath?: string } }
    }
    expect(updated.browser.initPage).toEqual([newInitPage])
    expect(updated.browser.launchOptions.executablePath).toBe('/opt/chrome')

    if (process.platform !== 'win32') {
      const mode = (await stat(paths.configPath)).mode & 0o777
      expect(mode).toBe(0o600)
    }
  })

  it('lists configured managers sorted by name and ignores invalid or incomplete entries', async () => {
    const root = await makeTempDir()
    expect(await listConfiguredManagers(root)).toEqual([])

    const scPaths = resolveManagerPaths({ manager: 'scriptcat', cacheDir: root })
    await writeConfigAtomic(scPaths.configPath, buildPlaywrightCliConfig(scPaths))

    const tmPaths = resolveManagerPaths({
      manager: 'tampermonkey',
      cacheDir: root,
      extensionDir: '/opt/tm',
    })
    await writeConfigAtomic(tmPaths.configPath, buildPlaywrightCliConfig(tmPaths))

    // Incomplete directory (no cli.config.json) and invalid name should be skipped.
    await mkdir(join(root, 'managers', 'incomplete'), { recursive: true })
    await mkdir(join(root, 'managers', 'Bad_Name'), { recursive: true })
    await writeFile(join(root, 'managers', 'Bad_Name', 'cli.config.json'), '{}')
    await chmod(scPaths.configPath, 0o600)

    const listed = await listConfiguredManagers(root)
    expect(listed).toEqual([
      {
        name: 'scriptcat',
        kind: 'builtin',
        configPath: scPaths.configPath,
        profileDir: scPaths.profileDir,
        extensionDir: scPaths.extensionDir,
      },
      {
        name: 'tampermonkey',
        kind: 'unpacked',
        configPath: tmPaths.configPath,
        profileDir: tmPaths.profileDir,
        extensionDir: '/opt/tm',
      },
    ])
  })
})
