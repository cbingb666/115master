import type { PlaywrightCliDebugConfig, ScriptManagerPaths } from './scriptManagers.ts'
import { Buffer } from 'node:buffer'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadLiveCookies } from './cookieEnv.ts'
import { closeStrayWelcomeTabs } from './liveInit.ts'
import { installPlaywrightRequestGate } from './requestGate.ts'
import {
  buildPlaywrightCliConfig,
  DEFAULT_SCRIPT_MANAGER,
  defaultDebugCacheDir,
  ExtensionUnavailableError,
  getScriptManagerAdapter,
  InvalidScriptManagerError,
  isBuiltinScriptManager,
  resolveManagerPaths,
  sanitizeChildEnv,
  writeConfigAtomic,
} from './scriptManagers.ts'

export {
  buildPlaywrightCliConfig,
  defaultDebugCacheDir,
  resolveManagerPaths,
  sanitizeChildEnv,
}
export type { PlaywrightCliDebugConfig, ScriptManagerPaths }

class InvalidDevUserScriptError extends Error {}

export const DEFAULT_DEBUG_PORT = 5247

const help = `pnpm playwright:115-debug:setup [options]

前置步骤：请先运行 pnpm dev:setup cookie 配置 115 登录 Cookie（保存于 ~/.config/115master/credentials.env）。

  --manager NAME         脚本管理器名称（默认 ${DEFAULT_SCRIPT_MANAGER}，仅允许 [a-z0-9-]+）
  --extension-dir PATH   已解包的 MV3 扩展目录（自定义管理器必填，内置 scriptcat 可选覆盖）
  --scriptcat-dir PATH   --extension-dir 的脚本猫兼容别名（仅 --manager scriptcat 可用）
  --port PORT            Vite dev server 端口（默认 ${DEFAULT_DEBUG_PORT}，需先运行 BRANCH_PORT=<PORT> MONKEY_DEV_NAME=115M-live pnpm dev）
  --cache-dir PATH       调试缓存目录（默认 ~/.cache/115master-playwright/live-debug）
  --headed               以有头模式运行本次安装，用于 Tampermonkey 等需人工点按确认的脚本管理器
  --help                 显示帮助
`

export function resolveDebugPaths(options: {
  manager?: string
  cacheDir?: string
  extensionDir?: string
  scriptCatDir?: string
  initPagePath?: string
  env?: NodeJS.ProcessEnv
} = {}): ScriptManagerPaths {
  return resolveManagerPaths({
    manager: options.manager,
    cacheDir: options.cacheDir,
    extensionDir: options.extensionDir ?? options.scriptCatDir,
    initPagePath: options.initPagePath,
    env: options.env,
  })
}

function parsePort(raw?: string): number | undefined {
  if (raw === undefined)
    return DEFAULT_DEBUG_PORT
  if (!/^\d+$/.test(raw.trim()))
    return undefined
  const value = Number(raw.trim())
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : undefined
}

function devInstallScriptUrl(port: number): string {
  return `http://127.0.0.1:${port}/__vite-plugin-monkey.install.user.js`
}

async function fetchDevInstallScript(port: number, signal: AbortSignal): Promise<Buffer> {
  const response = await fetch(devInstallScriptUrl(port), {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok)
    throw new Error(`Dev server returned HTTP ${response.status}`)
  const body = Buffer.from(await response.arrayBuffer())
  if (!body.includes('// ==UserScript==') || !body.includes('// ==/UserScript=='))
    throw new InvalidDevUserScriptError('Dev installer missing userscript metadata')
  return body
}

async function warmPersistentProfile(options: {
  paths: ScriptManagerPaths
  devScript: Buffer
  installUrl: string
  headed: boolean
  signal: AbortSignal
}): Promise<string> {
  const { paths, devScript, installUrl, headed, signal } = options
  const adapter = getScriptManagerAdapter(paths.name)
  const { chromium } = await import('playwright')
  const executablePath = chromium.executablePath()
  await rm(paths.profileDir, { recursive: true, force: true })
  await mkdir(paths.profileDir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32')
    await chmod(paths.profileDir, 0o700).catch(() => undefined)

  const env = sanitizeChildEnv(process.env)
  const profile = await chromium.launchPersistentContext(paths.profileDir, {
    env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    channel: 'chromium',
    headless: !headed,
    acceptDownloads: false,
    args: [
      '--lang=en-US',
      `--disable-extensions-except=${paths.extensionDir}`,
      `--load-extension=${paths.extensionDir}`,
    ],
  })
  const closeProfile = () => {
    void profile.close().catch(() => undefined)
  }
  signal.addEventListener('abort', closeProfile, { once: true })
  try {
    signal.throwIfAborted()
    await installPlaywrightRequestGate(profile)
    const worker = profile.serviceWorkers().find(item => item.url().startsWith('chrome-extension://'))
      ?? await profile.waitForEvent('serviceworker', {
        predicate: item => item.url().startsWith('chrome-extension://'),
        timeout: 15_000,
      })
    await worker.evaluate(() => true)
    await adapter.installDevScript({
      context: profile,
      extension: worker,
      devScript,
      installUrl,
      headed,
      signal,
    })
    await closeStrayWelcomeTabs(profile)
    return executablePath
  }
  finally {
    signal.removeEventListener('abort', closeProfile)
    await profile.close().catch(() => undefined)
  }
}

async function run(signal: AbortSignal) {
  const { values } = parseArgs({
    options: {
      'manager': { type: 'string' },
      'extension-dir': { type: 'string' },
      'scriptcat-dir': { type: 'string' },
      'port': { type: 'string' },
      'cache-dir': { type: 'string' },
      'headed': { type: 'boolean' },
      'help': { type: 'boolean' },
    },
  })
  if (values.help) {
    process.stdout.write(help)
    return undefined
  }

  const port = parsePort(values.port)
  const rawExtensionDir = values['extension-dir']?.trim()
  const rawScriptCatDir = values['scriptcat-dir']?.trim()
  if (
    !port
    || (values['cache-dir'] !== undefined && !values['cache-dir'].trim())
    || (values['extension-dir'] !== undefined && !rawExtensionDir)
    || (values['scriptcat-dir'] !== undefined && !rawScriptCatDir)
    || (rawExtensionDir && rawScriptCatDir)
  ) {
    return { status: 'invalid_arguments' as const }
  }

  let paths: ScriptManagerPaths
  try {
    paths = resolveManagerPaths({
      manager: values.manager ?? DEFAULT_SCRIPT_MANAGER,
      cacheDir: values['cache-dir']?.trim(),
      extensionDir: rawExtensionDir ?? rawScriptCatDir,
    })
  }
  catch (error) {
    if (error instanceof InvalidScriptManagerError)
      return { status: 'invalid_arguments' as const, error: error.message }
    throw error
  }

  if (rawScriptCatDir && paths.name !== DEFAULT_SCRIPT_MANAGER)
    return { status: 'invalid_arguments' as const, error: '--scriptcat-dir is only valid with --manager scriptcat' }

  if (paths.extensionDir.includes(','))
    return { status: 'invalid_arguments' as const, error: 'Extension directory path must not contain commas' }

  const adapter = getScriptManagerAdapter(paths.name)
  const explicitExtensionDir = Boolean(rawExtensionDir ?? rawScriptCatDir)

  let failure = 'extension_unavailable'
  try {
    failure = 'cache_unavailable'
    await mkdir(paths.cacheDir, { recursive: true, mode: 0o700 })
    await mkdir(paths.managerDir, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') {
      await chmod(paths.cacheDir, 0o700).catch(() => undefined)
      await chmod(paths.managerDir, 0o700).catch(() => undefined)
    }

    failure = isBuiltinScriptManager(paths.name) ? 'scriptcat_unavailable' : 'extension_unavailable'
    await adapter.prepareExtension({ paths, explicitExtensionDir, signal })
    signal.throwIfAborted()

    failure = 'dev_server_unavailable'
    const installUrl = devInstallScriptUrl(port)
    const devScript = await fetchDevInstallScript(port, signal)
    signal.throwIfAborted()

    failure = 'manager_setup_failed'
    const executablePath = await warmPersistentProfile({
      paths,
      devScript,
      installUrl,
      headed: Boolean(values.headed),
      signal,
    })
    signal.throwIfAborted()

    failure = 'config_unavailable'
    const config = buildPlaywrightCliConfig(paths, executablePath)
    await writeConfigAtomic(paths.configPath, config)

    const cookieCheck = await loadLiveCookies()
    if (!cookieCheck.ok) {
      process.stderr.write(
        '[115master-live-debug] 提示：尚未检测到有效的 115 登录 Cookie，请先运行 `pnpm dev:setup cookie` 后再启动调试会话。\n',
      )
    }

    return {
      status: 'ready' as const,
      manager: paths.name,
      kind: adapter.kind,
      port,
      configPath: paths.configPath,
      profileDir: paths.profileDir,
      extensionDir: paths.extensionDir,
    }
  }
  catch (error) {
    if (signal.aborted)
      return { status: 'cancelled' as const }
    if (error instanceof InvalidScriptManagerError)
      return { status: 'invalid_arguments' as const, error: error.message }
    if (error instanceof ExtensionUnavailableError)
      return { status: 'extension_unavailable' as const, error: error.message }
    if (error instanceof InvalidDevUserScriptError)
      return { status: 'userscript_unavailable' as const }
    return {
      status: failure,
      ...(error instanceof Error && error.message ? { error: error.message } : {}),
    }
  }
}

async function main() {
  const debugKeys = ['DEBUG', 'DEBUG_FILE', 'PWDEBUG']
  const previous = debugKeys.map(key => [key, process.env[key]] as const)
  for (const key of debugKeys)
    delete process.env[key]
  const controller = new AbortController()
  const abort = () => controller.abort()
  process.once('SIGINT', abort)
  process.once('SIGTERM', abort)
  try {
    const result = await run(controller.signal)
    if (result === undefined)
      return
    process.stdout.write(`${JSON.stringify(result)}\n`)
    process.exitCode = result.status === 'ready' ? 0 : result.status === 'cancelled' ? 130 : 1
  }
  finally {
    process.off('SIGINT', abort)
    process.off('SIGTERM', abort)
    for (const [key, value] of previous) {
      if (value !== undefined)
        process.env[key] = value
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    const status = error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS_')
      ? 'invalid_arguments'
      : 'unavailable'
    process.stdout.write(`${JSON.stringify({ status })}\n`)
    process.exitCode = 1
  })
}
