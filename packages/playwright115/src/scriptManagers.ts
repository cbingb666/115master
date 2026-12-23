import type { Buffer } from 'node:buffer'
import type { BrowserContext, Worker } from 'playwright'
import { randomUUID } from 'node:crypto'
import { access, chmod, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { MASTER_115_COOKIE_ENV } from './cookieEnv.ts'
import { closeStrayWelcomeTabs } from './liveInit.ts'

export const DEFAULT_SCRIPT_MANAGER = 'scriptcat'
export const MASTER_115_DEBUG_MANAGER_ENV = 'MASTER_115_DEBUG_MANAGER'
export const MANAGERS_DIR_NAME = 'managers'

const SAFE_MANAGER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const DEFAULT_INIT_PAGE_PATH = fileURLToPath(new URL('./initLiveCookies.cjs', import.meta.url))

export class InvalidScriptManagerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidScriptManagerError'
  }
}

export class ExtensionUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExtensionUnavailableError'
  }
}

export interface ScriptManagerPaths {
  name: string
  cacheDir: string
  managerDir: string
  extensionDir: string
  profileDir: string
  configPath: string
  initPagePath: string
}

export interface PlaywrightCliDebugConfig {
  browser: {
    browserName: 'chromium'
    isolated: false
    userDataDir: string
    launchOptions: {
      channel?: 'chromium'
      executablePath?: string
      headless: true
      args: string[]
    }
    initPage: string[]
  }
}

export interface ConfiguredScriptManager {
  name: string
  kind: 'builtin' | 'unpacked'
  configPath: string
  profileDir: string
  extensionDir: string
}

export interface ScriptManagerPrepareContext {
  paths: ScriptManagerPaths
  explicitExtensionDir: boolean
  signal: AbortSignal
}

export interface ScriptManagerInstallContext {
  context: BrowserContext
  extension: Worker
  devScript: Buffer
  installUrl: string
  headed: boolean
  signal: AbortSignal
}

export interface ScriptManagerAdapter {
  readonly name: string
  readonly kind: 'builtin' | 'unpacked'
  prepareExtension: (ctx: ScriptManagerPrepareContext) => Promise<void>
  installDevScript: (ctx: ScriptManagerInstallContext) => Promise<void>
}

export function isValidScriptManagerName(name: string): boolean {
  return SAFE_MANAGER_NAME_PATTERN.test(name)
}

export function resolveScriptManagerName(
  explicit?: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidate = explicit !== undefined
    ? explicit.trim()
    : (env[MASTER_115_DEBUG_MANAGER_ENV]?.trim() || DEFAULT_SCRIPT_MANAGER)
  if (!isValidScriptManagerName(candidate)) {
    throw new InvalidScriptManagerError(
      `Invalid script manager name "${candidate}". Expected [a-z0-9-]+ starting with an alphanumeric character.`,
    )
  }
  return candidate
}

export function defaultDebugCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const cacheHome = env.XDG_CACHE_HOME?.trim()
  const base = cacheHome && isAbsolute(cacheHome) ? cacheHome : join(homedir(), '.cache')
  return join(base, '115master-playwright', 'live-debug')
}

export function defaultInitPagePath(): string {
  return DEFAULT_INIT_PAGE_PATH
}

export function sanitizeChildEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const {
    DEBUG: _debug,
    DEBUG_FILE: _debugFile,
    PWDEBUG: _pwdebug,
    [MASTER_115_COOKIE_ENV]: _cookie,
    ...rest
  } = env
  return rest
}

export function resolveManagerPaths(options: {
  manager?: string
  cacheDir?: string
  extensionDir?: string
  initPagePath?: string
  env?: NodeJS.ProcessEnv
} = {}): ScriptManagerPaths {
  const name = resolveScriptManagerName(options.manager, options.env)
  const cacheDir = resolve(options.cacheDir ?? defaultDebugCacheDir(options.env))
  const managerDir = join(cacheDir, MANAGERS_DIR_NAME, name)
  const extensionDir = options.extensionDir ? resolve(options.extensionDir) : join(managerDir, 'extension')
  return {
    name,
    cacheDir,
    managerDir,
    extensionDir,
    profileDir: join(managerDir, 'profile'),
    configPath: join(managerDir, 'cli.config.json'),
    initPagePath: resolve(options.initPagePath ?? DEFAULT_INIT_PAGE_PATH),
  }
}

/** Validate that an unpacked extension directory contains a readable manifest.json. */
export async function validateUnpackedExtensionDir(extensionDir: string): Promise<void> {
  if (!extensionDir || extensionDir.includes(','))
    throw new ExtensionUnavailableError('Extension directory path must be non-empty and must not contain commas')
  const manifestPath = join(extensionDir, 'manifest.json')
  try {
    await access(manifestPath)
    const raw = await readFile(manifestPath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      throw new Error('Manifest is not a JSON object')
  }
  catch {
    throw new ExtensionUnavailableError(`Extension manifest.json not found or invalid in ${extensionDir}`)
  }
}

/** Build the Playwright CLI config JSON (never includes cookies or launchOptions.env secrets). */
export function buildPlaywrightCliConfig(
  paths: Pick<ScriptManagerPaths, 'profileDir' | 'extensionDir' | 'initPagePath'>,
  executablePath?: string,
): PlaywrightCliDebugConfig {
  return {
    browser: {
      browserName: 'chromium',
      isolated: false,
      userDataDir: paths.profileDir,
      launchOptions: {
        ...(executablePath ? { executablePath } : { channel: 'chromium' as const }),
        headless: true,
        args: [
          `--disable-extensions-except=${paths.extensionDir}`,
          `--load-extension=${paths.extensionDir}`,
        ],
      },
      initPage: [paths.initPagePath],
    },
  }
}

export async function writeConfigAtomic(configPath: string, config: PlaywrightCliDebugConfig): Promise<void> {
  const dir = dirname(configPath)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32')
    await chmod(dir, 0o700).catch(() => undefined)
  const staging = `${configPath}.${randomUUID()}.tmp`
  try {
    const file = await open(staging, 'wx', 0o600)
    try {
      await file.writeFile(`${JSON.stringify(config, null, 2)}\n`, 'utf8')
      await file.sync()
    }
    finally {
      await file.close()
    }
    if (process.platform !== 'win32')
      await chmod(staging, 0o600).catch(() => undefined)
    await rename(staging, configPath)
  }
  finally {
    await rm(staging, { force: true })
  }
}

/**
 * Sync `browser.initPage` inside an existing `cli.config.json` to the current repo/worktree's
 * `initLiveCookies.cjs` path so cached profiles survive worktree creation and deletion.
 */
export async function syncConfigInitPage(configPath: string, initPagePath: string): Promise<boolean> {
  const raw = await readFile(configPath, 'utf8')
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error(`Invalid Playwright CLI config in ${configPath}`)
  const config = parsed as PlaywrightCliDebugConfig
  if (!config.browser || typeof config.browser !== 'object')
    throw new Error(`Missing browser section in ${configPath}`)

  const expected = resolve(initPagePath)
  const current = config.browser.initPage
  if (Array.isArray(current) && current.length === 1 && current[0] === expected)
    return false

  config.browser.initPage = [expected]
  await writeConfigAtomic(configPath, config)
  return true
}

function extractExtensionDirFromConfig(config: PlaywrightCliDebugConfig, fallback: string): string {
  const args = config.browser?.launchOptions?.args
  if (Array.isArray(args)) {
    const loadArg = args.find(arg => typeof arg === 'string' && arg.startsWith('--load-extension='))
    if (loadArg)
      return loadArg.slice('--load-extension='.length)
  }
  return fallback
}

/** List all configured script managers under `<cacheDir>/managers/`. */
export async function listConfiguredManagers(
  cacheDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ConfiguredScriptManager[]> {
  const root = resolve(cacheDir ?? defaultDebugCacheDir(env))
  const managersRoot = join(root, MANAGERS_DIR_NAME)
  const entries = await readdir(managersRoot, { withFileTypes: true }).catch(() => undefined)
  if (!entries)
    return []

  const result: ConfiguredScriptManager[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidScriptManagerName(entry.name))
      continue
    const managerDir = join(managersRoot, entry.name)
    const configPath = join(managerDir, 'cli.config.json')
    try {
      const raw = await readFile(configPath, 'utf8')
      const parsed = JSON.parse(raw) as PlaywrightCliDebugConfig
      if (!parsed?.browser?.userDataDir)
        continue
      result.push({
        name: entry.name,
        kind: isBuiltinScriptManager(entry.name) ? 'builtin' : 'unpacked',
        configPath,
        profileDir: parsed.browser.userDataDir,
        extensionDir: extractExtensionDirFromConfig(parsed, join(managerDir, 'extension')),
      })
    }
    catch {
      // Skip incomplete or corrupt manager directories.
    }
  }

  return result.sort((a, b) => a.name.localeCompare(b.name))
}

async function enableExtensionUserScripts(context: BrowserContext, extensionId: string): Promise<void> {
  const settings = await context.newPage()
  try {
    await settings.goto('chrome://extensions/', { timeout: 12_000 })
    const developerMode = settings.getByRole('button', { name: 'Developer mode', exact: true })
    await developerMode.waitFor({ timeout: 9_000 })
    if (await developerMode.getAttribute('aria-pressed') !== 'true')
      await developerMode.press('Space', { timeout: 5_000 })

    await settings.goto(`chrome://extensions/?id=${extensionId}`, { timeout: 12_000 })
    const allowUserScripts = settings.getByRole('button', { name: /^Allow User Scripts/i })
    await allowUserScripts.waitFor({ timeout: 9_000 })
    if (await allowUserScripts.getAttribute('aria-pressed') !== 'true')
      await allowUserScripts.press('Space', { timeout: 5_000 })
    if (await allowUserScripts.getAttribute('aria-pressed') !== 'true')
      throw new Error('Could not enable Allow User Scripts permission')

    const allowIncognito = settings.getByRole('button', { name: /^Allow in Incognito/i })
    if (await allowIncognito.isVisible().catch(() => false)) {
      if (await allowIncognito.getAttribute('aria-pressed') !== 'true')
        await allowIncognito.press('Space', { timeout: 5_000 }).catch(() => undefined)
    }
  }
  finally {
    await settings.close().catch(() => undefined)
  }
}

async function listWorkerUserScriptIds(context: BrowserContext, extensionOrigin: string): Promise<string[] | undefined> {
  const worker = context.serviceWorkers().find(item => item.url().startsWith(extensionOrigin))
  if (!worker)
    return undefined
  return worker.evaluate(async () => {
    const ext = (globalThis as {
      chrome?: { userScripts?: { getScripts?: () => Promise<{ id?: string }[]> } }
    }).chrome
    if (!ext?.userScripts || typeof ext.userScripts.getScripts !== 'function')
      return []
    const scripts = await ext.userScripts.getScripts()
    return Array.isArray(scripts) ? scripts.map((item, idx) => item?.id ?? String(idx)) : []
  }).catch(() => undefined)
}

async function ensureExtractedScriptCat(
  extensionDir: string,
  explicit: boolean,
  signal: AbortSignal,
): Promise<void> {
  if (explicit) {
    await validateUnpackedExtensionDir(extensionDir)
    return
  }

  const hasManifest = await validateUnpackedExtensionDir(extensionDir).then(() => true, () => false)
  if (hasManifest)
    return

  await mkdir(dirname(extensionDir), { recursive: true, mode: 0o700 })
  const staging = `${extensionDir}.${randomUUID()}.tmp`
  try {
    const { extractScriptCat } = await import('./scriptCat.ts')
    await extractScriptCat(staging, signal)
    await validateUnpackedExtensionDir(staging)
    await rm(extensionDir, { recursive: true, force: true })
    await rename(staging, extensionDir)
  }
  finally {
    await rm(staging, { recursive: true, force: true })
  }
}

const scriptCatAdapter: ScriptManagerAdapter = {
  name: DEFAULT_SCRIPT_MANAGER,
  kind: 'builtin',
  async prepareExtension({ paths, explicitExtensionDir, signal }) {
    await ensureExtractedScriptCat(paths.extensionDir, explicitExtensionDir, signal)
  },
  async installDevScript({ context, extension, devScript, signal }) {
    const { installScriptCatUserScript } = await import('./scriptCat.ts')
    await installScriptCatUserScript(context, extension, devScript, signal)
    await closeStrayWelcomeTabs(context)
  },
}

/** Create a generic adapter for any MV3 unpacked userscript manager (Tampermonkey, Violentmonkey MV3, custom). */
export function createUnpackedExtensionAdapter(name: string): ScriptManagerAdapter {
  if (!isValidScriptManagerName(name)) {
    throw new InvalidScriptManagerError(
      `Invalid script manager name "${name}". Expected [a-z0-9-]+ starting with an alphanumeric character.`,
    )
  }

  return {
    name,
    kind: 'unpacked',
    async prepareExtension({ paths, explicitExtensionDir }) {
      if (!explicitExtensionDir) {
        const exists = await validateUnpackedExtensionDir(paths.extensionDir).then(() => true, () => false)
        if (!exists) {
          throw new InvalidScriptManagerError(
            `Custom script manager "${name}" requires --extension-dir <path> pointing to an unpacked MV3 extension.`,
          )
        }
        return
      }
      await validateUnpackedExtensionDir(paths.extensionDir)
    },
    async installDevScript({ context, extension, installUrl, headed, signal }) {
      const extensionId = new URL(extension.url()).hostname
      const extensionOrigin = `chrome-extension://${extensionId}/`
      await enableExtensionUserScripts(context, extensionId)

      const beforeIds = new Set((await listWorkerUserScriptIds(context, extensionOrigin)) ?? [])
      const installPage = await context.newPage()
      try {
        await installPage.bringToFront()
        await installPage.goto(installUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 }).catch(() => undefined)

        const timeoutMs = headed ? 120_000 : 20_000
        if (headed) {
          process.stderr.write(
            `[115master-live-debug] 已在浏览器中打开 ${installUrl}，请在 ${name} 扩展界面确认安装（最多等待 ${Math.round(timeoutMs / 1000)}s）...\n`,
          )
        }

        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          signal.throwIfAborted()
          const currentIds = await listWorkerUserScriptIds(context, extensionOrigin)
          if (currentIds && (currentIds.some(id => !beforeIds.has(id)) || (beforeIds.size === 0 && currentIds.length >= 1)))
            return
          await setTimeout(250, undefined, { signal })
        }

        throw new Error(
          `Timed out waiting for "${name}" to register a userscript via chrome.userScripts.getScripts(). Re-run with --headed to confirm installation manually.`,
        )
      }
      finally {
        await installPage.close().catch(() => undefined)
        await closeStrayWelcomeTabs(context)
      }
    },
  }
}

const builtinAdapters = new Map<string, ScriptManagerAdapter>([
  [scriptCatAdapter.name, scriptCatAdapter],
])

export function isBuiltinScriptManager(name: string): boolean {
  return builtinAdapters.has(name)
}

export function registerScriptManagerAdapter(adapter: ScriptManagerAdapter): void {
  if (!isValidScriptManagerName(adapter.name)) {
    throw new InvalidScriptManagerError(`Invalid script manager name "${adapter.name}"`)
  }
  builtinAdapters.set(adapter.name, adapter)
}

export function getScriptManagerAdapter(name: string): ScriptManagerAdapter {
  if (!isValidScriptManagerName(name)) {
    throw new InvalidScriptManagerError(
      `Invalid script manager name "${name}". Expected [a-z0-9-]+ starting with an alphanumeric character.`,
    )
  }
  return builtinAdapters.get(name) ?? createUnpackedExtensionAdapter(name)
}
