import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { access, mkdir, open, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { MASTER_115_COOKIE_ENV } from './cookieEnv.ts'
import { extractScriptCat, installScriptCatUserScript, InvalidUserScriptError } from './scriptCat.ts'

export const DEFAULT_DEBUG_PORT = 5247
export const SCRIPTCAT_DIR_NAME = 'scriptcat-1.5.2'

export interface DebugPaths {
  cacheDir: string
  scriptCatDir: string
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

const help = `pnpm playwright:115-debug:setup [options]

  --port PORT            Vite dev server 端口（默认 ${DEFAULT_DEBUG_PORT}，需先运行 BRANCH_PORT=<PORT> MONKEY_DEV_NAME=115M-live pnpm dev）
  --cache-dir PATH       调试缓存目录（默认 ~/.cache/115master-playwright/live-debug）
  --scriptcat-dir PATH   已解包的脚本猫目录（默认自动解包固定版本 1.5.2 到缓存目录）
  --help                 显示帮助
`

const DEFAULT_INIT_PAGE_PATH = fileURLToPath(new URL('./initLiveCookies.cjs', import.meta.url))

export function defaultDebugCacheDir(env: NodeJS.ProcessEnv = process.env): string {
  const cacheHome = env.XDG_CACHE_HOME
  const base = cacheHome && isAbsolute(cacheHome) ? cacheHome : join(homedir(), '.cache')
  return join(base, '115master-playwright', 'live-debug')
}

export function resolveDebugPaths(options: {
  cacheDir?: string
  scriptCatDir?: string
  initPagePath?: string
  env?: NodeJS.ProcessEnv
} = {}): DebugPaths {
  const cacheDir = resolve(options.cacheDir ?? defaultDebugCacheDir(options.env))
  return {
    cacheDir,
    scriptCatDir: options.scriptCatDir ? resolve(options.scriptCatDir) : join(cacheDir, SCRIPTCAT_DIR_NAME),
    profileDir: join(cacheDir, 'profile'),
    configPath: join(cacheDir, 'cli.config.json'),
    initPagePath: resolve(options.initPagePath ?? DEFAULT_INIT_PAGE_PATH),
  }
}

/** Build the Playwright CLI config JSON (never includes cookies or launchOptions.env secrets). */
export function buildPlaywrightCliConfig(paths: DebugPaths, executablePath?: string): PlaywrightCliDebugConfig {
  return {
    browser: {
      browserName: 'chromium',
      isolated: false,
      userDataDir: paths.profileDir,
      launchOptions: {
        ...(executablePath ? { executablePath } : { channel: 'chromium' as const }),
        headless: true,
        args: [
          `--disable-extensions-except=${paths.scriptCatDir}`,
          `--load-extension=${paths.scriptCatDir}`,
        ],
      },
      initPage: [paths.initPagePath],
    },
  }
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

function parsePort(raw?: string): number | undefined {
  if (raw === undefined)
    return DEFAULT_DEBUG_PORT
  if (!/^\d+$/.test(raw.trim()))
    return undefined
  const value = Number(raw.trim())
  return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : undefined
}

async function fetchDevInstallScript(port: number, signal: AbortSignal): Promise<Buffer> {
  const url = `http://127.0.0.1:${port}/__vite-plugin-monkey.install.user.js`
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok)
    throw new Error(`Dev server returned HTTP ${response.status}`)
  const body = Buffer.from(await response.arrayBuffer())
  if (!body.includes('// ==UserScript==') || !body.includes('// ==/UserScript=='))
    throw new InvalidUserScriptError('Dev installer missing userscript metadata')
  return body
}

async function ensureExtractedScriptCat(scriptCatDir: string, explicit: boolean, signal: AbortSignal): Promise<void> {
  if (explicit) {
    await access(join(scriptCatDir, 'manifest.json'))
    return
  }
  const hasManifest = await access(join(scriptCatDir, 'manifest.json')).then(() => true, () => false)
  if (hasManifest)
    return

  const staging = `${scriptCatDir}.${randomUUID()}.tmp`
  try {
    await extractScriptCat(staging, signal)
    await access(join(staging, 'manifest.json'))
    await rm(scriptCatDir, { recursive: true, force: true })
    await rename(staging, scriptCatDir)
  }
  finally {
    await rm(staging, { recursive: true, force: true })
  }
}

async function writeConfigAtomic(configPath: string, config: PlaywrightCliDebugConfig): Promise<void> {
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 })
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
    await rename(staging, configPath)
  }
  finally {
    await rm(staging, { force: true })
  }
}

async function warmPersistentProfile(paths: DebugPaths, script: Buffer, signal: AbortSignal): Promise<string> {
  const { chromium } = await import('playwright')
  const executablePath = chromium.executablePath()
  await rm(paths.profileDir, { recursive: true, force: true })
  await mkdir(paths.profileDir, { recursive: true, mode: 0o700 })

  const env = sanitizeChildEnv(process.env)
  const profile = await chromium.launchPersistentContext(paths.profileDir, {
    env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    channel: 'chromium',
    headless: true,
    acceptDownloads: false,
    args: [
      '--lang=en-US',
      `--disable-extensions-except=${paths.scriptCatDir}`,
      `--load-extension=${paths.scriptCatDir}`,
    ],
  })
  const closeProfile = () => {
    void profile.close().catch(() => undefined)
  }
  signal.addEventListener('abort', closeProfile, { once: true })
  try {
    signal.throwIfAborted()
    const worker = profile.serviceWorkers().find(item => item.url().startsWith('chrome-extension://'))
      ?? await profile.waitForEvent('serviceworker', {
        predicate: item => item.url().startsWith('chrome-extension://'),
        timeout: 15_000,
      })
    await worker.evaluate(() => true)
    await installScriptCatUserScript(profile, worker, script, signal)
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
      'port': { type: 'string' },
      'cache-dir': { type: 'string' },
      'scriptcat-dir': { type: 'string' },
      'help': { type: 'boolean' },
    },
  })
  if (values.help) {
    process.stdout.write(help)
    return undefined
  }

  const port = parsePort(values.port)
  if (!port || (values['cache-dir'] !== undefined && !values['cache-dir'].trim())
    || (values['scriptcat-dir'] !== undefined && !values['scriptcat-dir'].trim())) {
    return { status: 'invalid_arguments' as const }
  }

  const paths = resolveDebugPaths({
    cacheDir: values['cache-dir']?.trim(),
    scriptCatDir: values['scriptcat-dir']?.trim(),
  })
  if (paths.scriptCatDir.includes(','))
    return { status: 'invalid_arguments' as const }

  let failure = 'dev_server_unavailable'
  try {
    const devScript = await fetchDevInstallScript(port, signal)
    signal.throwIfAborted()

    failure = 'cache_unavailable'
    await mkdir(paths.cacheDir, { recursive: true, mode: 0o700 })

    failure = 'scriptcat_unavailable'
    await ensureExtractedScriptCat(paths.scriptCatDir, Boolean(values['scriptcat-dir']), signal)
    signal.throwIfAborted()

    failure = 'scriptcat_setup_failed'
    const executablePath = await warmPersistentProfile(paths, devScript, signal)
    signal.throwIfAborted()

    failure = 'config_unavailable'
    const config = buildPlaywrightCliConfig(paths, executablePath)
    await writeConfigAtomic(paths.configPath, config)

    return {
      status: 'ready' as const,
      port,
      configPath: paths.configPath,
      profileDir: paths.profileDir,
      scriptCatDir: paths.scriptCatDir,
    }
  }
  catch (error) {
    if (signal.aborted)
      return { status: 'cancelled' as const }
    if (error instanceof InvalidUserScriptError)
      return { status: 'userscript_unavailable' as const }
    return { status: failure }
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
