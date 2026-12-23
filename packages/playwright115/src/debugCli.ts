import type { Writable } from 'node:stream'
import type { ScriptManagerPaths } from './scriptManagers.ts'
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_SCRIPT_MANAGER,
  defaultDebugCacheDir,
  InvalidScriptManagerError,
  listConfiguredManagers,
  MASTER_115_DEBUG_MANAGER_ENV,
  resolveManagerPaths,
  resolveScriptManagerName,
  sanitizeChildEnv,
  syncConfigInitPage,
} from './scriptManagers.ts'

export const BLOCKED_LIVE_DEBUG_COMMANDS = new Set([
  'cookie-set',
  'cookie-list',
  'cookie-get',
  'state-save',
  'request-headers',
  'request',
  'tracing-start',
])

const PLAYWRIGHT_CLI_VALUE_FLAGS = new Set([
  '-s',
  '--session',
  '--config',
  '--browser',
  '--device',
  '--idle-timeout',
  '--profile',
  '--endpoint',
  '--cdp',
  '--extension',
])

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const help = `pnpm playwright:115-debug [wrapper options] <playwright-cli command> [args...]

Wrapper options:
  --manager NAME         脚本管理器名称（默认 ${MASTER_115_DEBUG_MANAGER_ENV} 或 ${DEFAULT_SCRIPT_MANAGER}）
  --cache-dir PATH       调试缓存目录（默认 ~/.cache/115master-playwright/live-debug）
  --list-managers        列出已配置的脚本管理器（JSON 输出）
  --help, -h             显示帮助

Examples:
  pnpm playwright:115-debug --list-managers
  pnpm playwright:115-debug open 'https://115.com/web/lixian/master/#/drive'
  pnpm playwright:115-debug --manager tampermonkey open 'https://115.com/web/lixian/master/#/drive'
  pnpm playwright:115-debug snapshot
  pnpm playwright:115-debug console warning
  pnpm playwright:115-debug requests
  pnpm playwright:115-debug close

安全限制：禁止执行 cookie-set、cookie-list、cookie-get、state-save、request-headers、request 与 tracing-start。
`

export interface ParsedDebugCliArgs {
  mode: 'help' | 'list-managers' | 'command'
  manager: string
  cacheDir?: string
  forwardedArgs: string[]
  subcommand?: string
  hasExplicitSession: boolean
  hasExplicitConfig: boolean
  hasHelpFlag: boolean
}

export interface DebugCliInvocation {
  binaryPath: string
  args: string[]
  env: NodeJS.ProcessEnv
  paths: ScriptManagerPaths
  shouldSyncConfig: boolean
  subcommand?: string
}

export class DebugCliError extends Error {
  readonly code: 'INVALID_ARGUMENTS' | 'BLOCKED_COMMAND' | 'CONFIG_MISSING' | 'BINARY_MISSING'

  constructor(code: DebugCliError['code'], message: string) {
    super(message)
    this.name = 'DebugCliError'
    this.code = code
  }
}

export function defaultSessionName(manager: string): string {
  return `115-live-${manager}`
}

export function resolvePlaywrightCliBinary(packageRoot = PACKAGE_ROOT, platform = process.platform): string {
  const binName = platform === 'win32' ? 'playwright-cli.cmd' : 'playwright-cli'
  return join(packageRoot, 'node_modules', '.bin', binName)
}

function inspectForwardedArgs(args: readonly string[], env: NodeJS.ProcessEnv): {
  subcommand?: string
  hasExplicitSession: boolean
  hasExplicitConfig: boolean
  hasHelpFlag: boolean
} {
  let hasExplicitSession = Boolean(env.PLAYWRIGHT_CLI_SESSION?.trim())
  let hasExplicitConfig = false
  let hasHelpFlag = false
  let subcommand: string | undefined
  let afterDoubleDash = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (!afterDoubleDash && arg === '--') {
      afterDoubleDash = true
      continue
    }

    if (!afterDoubleDash && arg.startsWith('-')) {
      if (arg === '--help' || arg === '-h') {
        hasHelpFlag = true
        continue
      }
      if (arg === '-s' || arg === '--session') {
        hasExplicitSession = true
        i++
        continue
      }
      if (arg.startsWith('-s=') || arg.startsWith('--session=')) {
        hasExplicitSession = true
        continue
      }
      if (arg === '--config') {
        hasExplicitConfig = true
        i++
        continue
      }
      if (arg.startsWith('--config=')) {
        hasExplicitConfig = true
        continue
      }
      if (PLAYWRIGHT_CLI_VALUE_FLAGS.has(arg)) {
        i++
        continue
      }
      continue
    }

    if (subcommand === undefined)
      subcommand = arg.toLowerCase()
  }

  return { subcommand, hasExplicitSession, hasExplicitConfig, hasHelpFlag }
}

/** Parse wrapper flags (`--manager`, `--cache-dir`, `--list-managers`) before the subcommand and validate forwarded playwright-cli args. */
export function parseDebugCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): ParsedDebugCliArgs {
  let explicitManager: string | undefined
  let cacheDir: string | undefined
  let listManagers = false
  const forwardedArgs: string[] = []
  let stopWrapperFlags = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!stopWrapperFlags && arg === '--') {
      stopWrapperFlags = true
      continue
    }

    if (!stopWrapperFlags) {
      if (arg === '--list-managers') {
        listManagers = true
        continue
      }
      if (arg === '--manager') {
        const value = argv[++i]
        if (!value?.trim())
          throw new DebugCliError('INVALID_ARGUMENTS', '--manager requires a script manager name')
        explicitManager = value.trim()
        continue
      }
      if (arg.startsWith('--manager=')) {
        const value = arg.slice('--manager='.length).trim()
        if (!value)
          throw new DebugCliError('INVALID_ARGUMENTS', '--manager requires a script manager name')
        explicitManager = value
        continue
      }
      if (arg === '--cache-dir') {
        const value = argv[++i]
        if (!value?.trim())
          throw new DebugCliError('INVALID_ARGUMENTS', '--cache-dir requires a directory path')
        cacheDir = value.trim()
        continue
      }
      if (arg.startsWith('--cache-dir=')) {
        const value = arg.slice('--cache-dir='.length).trim()
        if (!value)
          throw new DebugCliError('INVALID_ARGUMENTS', '--cache-dir requires a directory path')
        cacheDir = value
        continue
      }
      if (arg === '--help' || arg === '-h') {
        if (i === argv.length - 1 && !listManagers) {
          return {
            mode: 'help',
            manager: DEFAULT_SCRIPT_MANAGER,
            cacheDir,
            forwardedArgs: [],
            hasExplicitSession: false,
            hasExplicitConfig: false,
            hasHelpFlag: true,
          }
        }
        stopWrapperFlags = true
        forwardedArgs.push(arg)
        continue
      }
      stopWrapperFlags = true
    }

    forwardedArgs.push(arg)
  }

  if (listManagers) {
    if (forwardedArgs.length > 0)
      throw new DebugCliError('INVALID_ARGUMENTS', '--list-managers cannot be combined with playwright-cli commands')
    return {
      mode: 'list-managers',
      manager: DEFAULT_SCRIPT_MANAGER,
      cacheDir,
      forwardedArgs: [],
      hasExplicitSession: false,
      hasExplicitConfig: false,
      hasHelpFlag: false,
    }
  }

  let manager: string
  try {
    manager = resolveScriptManagerName(explicitManager, env)
  }
  catch (error) {
    if (error instanceof InvalidScriptManagerError)
      throw new DebugCliError('INVALID_ARGUMENTS', error.message)
    throw error
  }

  if (forwardedArgs.length === 0) {
    return {
      mode: 'help',
      manager,
      cacheDir,
      forwardedArgs: [],
      hasExplicitSession: false,
      hasExplicitConfig: false,
      hasHelpFlag: false,
    }
  }

  const { subcommand, hasExplicitSession, hasExplicitConfig, hasHelpFlag } = inspectForwardedArgs(forwardedArgs, env)
  if (subcommand && BLOCKED_LIVE_DEBUG_COMMANDS.has(subcommand)) {
    throw new DebugCliError(
      'BLOCKED_COMMAND',
      `Command "${subcommand}" is blocked in 115master live debug mode to prevent leaking real account cookies or traces.`,
    )
  }

  return {
    mode: 'command',
    manager,
    cacheDir,
    forwardedArgs,
    subcommand,
    hasExplicitSession,
    hasExplicitConfig,
    hasHelpFlag,
  }
}

export function buildPlaywrightCliInvocation(
  parsed: ParsedDebugCliArgs,
  options: {
    env?: NodeJS.ProcessEnv
    initPagePath?: string
    binaryPath?: string
  } = {},
): DebugCliInvocation {
  const env = options.env ?? process.env
  const paths = resolveManagerPaths({
    manager: parsed.manager,
    cacheDir: parsed.cacheDir,
    initPagePath: options.initPagePath,
    env,
  })

  const args: string[] = []
  if (!parsed.hasExplicitSession)
    args.push(`-s=${defaultSessionName(parsed.manager)}`)
  args.push(...parsed.forwardedArgs)

  const shouldSyncConfig = parsed.subcommand === 'open' && !parsed.hasExplicitConfig && !parsed.hasHelpFlag
  if (shouldSyncConfig)
    args.push('--config', paths.configPath)

  const childEnv: NodeJS.ProcessEnv = {
    ...sanitizeChildEnv(env),
    NO_UPDATE_NOTIFIER: '1',
  }

  return {
    binaryPath: options.binaryPath ?? resolvePlaywrightCliBinary(),
    args,
    env: childEnv,
    paths,
    shouldSyncConfig,
    subcommand: parsed.subcommand,
  }
}

export interface RunDebugCliOptions {
  argv?: readonly string[]
  env?: NodeJS.ProcessEnv
  initPagePath?: string
  binaryPath?: string
  output?: Writable
  errorOutput?: Writable
  spawnCommand?: (binaryPath: string, args: string[], env: NodeJS.ProcessEnv) => Promise<number>
}

async function defaultSpawnCommand(
  binaryPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<number> {
  return new Promise<number>((resolveExit, rejectExit) => {
    const child = spawn(binaryPath, args, {
      env,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    child.on('error', rejectExit)
    child.on('close', (code, signal) => {
      if (signal)
        resolveExit(128)
      else
        resolveExit(code ?? 1)
    })
  })
}

export async function runDebugCli(options: RunDebugCliOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2)
  const env = options.env ?? process.env
  const output = options.output ?? process.stdout
  const errorOutput = options.errorOutput ?? process.stderr

  let parsed: ParsedDebugCliArgs
  try {
    parsed = parseDebugCliArgs(argv, env)
  }
  catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid arguments'
    errorOutput.write(`[115master-live-debug] ${message}\n`)
    return 1
  }

  if (parsed.mode === 'help') {
    output.write(help)
    return 0
  }

  if (parsed.mode === 'list-managers') {
    const cacheDir = resolve(parsed.cacheDir ?? defaultDebugCacheDir(env))
    const managers = await listConfiguredManagers(cacheDir, env)
    output.write(`${JSON.stringify({
      cacheDir,
      defaultManager: DEFAULT_SCRIPT_MANAGER,
      managers,
    }, null, 2)}\n`)
    return 0
  }

  const invocation = buildPlaywrightCliInvocation(parsed, {
    env,
    initPagePath: options.initPagePath,
    binaryPath: options.binaryPath,
  })

  if (invocation.shouldSyncConfig) {
    const exists = await access(invocation.paths.configPath).then(() => true, () => false)
    if (!exists) {
      const setupHint = parsed.manager === DEFAULT_SCRIPT_MANAGER
        ? 'pnpm playwright:115-debug:setup --port 5247'
        : `pnpm playwright:115-debug:setup --manager ${parsed.manager} --extension-dir <path> --port 5247`
      errorOutput.write(
        `[115master-live-debug] Script manager "${parsed.manager}" is not configured (${invocation.paths.configPath} not found). Run \`${setupHint}\` first.\n`,
      )
      return 1
    }
    await syncConfigInitPage(invocation.paths.configPath, invocation.paths.initPagePath)
  }

  const hasBinary = await access(invocation.binaryPath).then(() => true, () => false)
  if (!hasBinary) {
    errorOutput.write(
      `[115master-live-debug] Local playwright-cli binary not found at ${invocation.binaryPath}. Run \`pnpm install\` first.\n`,
    )
    return 1
  }

  const runner = options.spawnCommand ?? defaultSpawnCommand
  return runner(invocation.binaryPath, invocation.args, invocation.env)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDebugCli().then((code) => {
    process.exitCode = code
  }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unexpected error'
    process.stderr.write(`[115master-live-debug] ${message}\n`)
    process.exitCode = 1
  })
}
