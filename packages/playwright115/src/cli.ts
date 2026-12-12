import type { Page } from 'playwright'
import { mkdtemp, open, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createSessionStore, defaultDataDir } from '@115master/node-runtime/sessionStore'
import { PlaywrightBrowser } from './playwrightBrowser.ts'
import { extractScriptCat, installScriptCatUserScript, InvalidUserScriptError, prepareUserScript } from './scriptCat.ts'

const help = `pnpm playwright:115-live [options]

  --case open-space                 在真实 115 页面验证 115Master 文件区（默认）
  --data-dir PATH                    现有 MCP 的会话数据目录
  --session-format plain|encrypted   MCP 快照格式（默认 plain）
  --script PATH                      115Master 用户脚本（默认 apps/monkey/dist/115master.user.js）
  --scriptcat-dir PATH               已解包的脚本猫目录（默认使用固定版本的官方发布包）
  --screenshot PATH                  成功时保存截图，路径须不存在
  --help                             显示帮助
`

async function saveScreenshot(page: Page, path: string): Promise<void> {
  const png = await page.screenshot({ fullPage: true, timeout: 10_000 })
  const file = await open(path, 'wx', 0o600)
  try {
    await file.writeFile(png)
  }
  finally {
    await file.close()
  }
}

async function run(signal: AbortSignal) {
  const { values } = parseArgs({
    options: {
      'case': { type: 'string', default: 'open-space' },
      'data-dir': { type: 'string' },
      'session-format': { type: 'string', default: 'plain' },
      'script': { type: 'string' },
      'scriptcat-dir': { type: 'string' },
      'screenshot': { type: 'string' },
      'help': { type: 'boolean' },
    },
  })
  if (values.help) {
    process.stdout.write(help)
    return
  }

  const format = values['session-format']
  if (values.case !== 'open-space' || (format !== 'plain' && format !== 'encrypted')
    || Object.values(values).some(value => typeof value === 'string' && !value.trim())) {
    return 'invalid_arguments'
  }

  const dataDir = values['data-dir'] ?? defaultDataDir(format)
  const store = createSessionStore(dataDir, format)
  const source = values.script ?? fileURLToPath(new URL('../../../apps/monkey/dist/115master.user.js', import.meta.url))
  const screenshot = values.screenshot
  let temp: string | undefined
  let browser: PlaywrightBrowser | undefined
  let failure = 'session_unavailable'
  try {
    const jar = await store.load()
    signal.throwIfAborted()
    if (!await PlaywrightBrowser.canImport(jar))
      return 'login_required'

    failure = 'userscript_unavailable'
    const build = await readFile(source)
    failure = 'dependency_not_ready'
    const script = await prepareUserScript(build, signal)
    failure = 'profile_unavailable'
    temp = await mkdtemp(join(tmpdir(), '115master-playwright-'))
    failure = 'scriptcat_unavailable'
    const extension = values['scriptcat-dir'] ? resolve(values['scriptcat-dir']) : join(temp, 'scriptcat')
    if (extension.includes(','))
      return 'invalid_arguments'
    if (!values['scriptcat-dir'])
      await extractScriptCat(extension, signal)
    await readFile(join(extension, 'manifest.json'))

    failure = 'browser_unavailable'
    browser = new PlaywrightBrowser({
      profileDir: join(temp, 'profile'),
      extensionDirs: [extension],
      async prepareProfile(profile, worker) {
        failure = 'scriptcat_setup_failed'
        const closeProfile = () => {
          void profile.close().catch(() => undefined)
        }
        signal.addEventListener('abort', closeProfile, { once: true })
        try {
          signal.throwIfAborted()
          await installScriptCatUserScript(profile, worker, script, signal)
          failure = 'browser_unavailable'
        }
        finally {
          signal.removeEventListener('abort', closeProfile)
        }
      },
    })
    await browser.accept(jar, () => !signal.aborted)
    let screenshotFailed = false
    const onLoaded = screenshot
      ? (page: Page) => saveScreenshot(page, screenshot).catch(() => { screenshotFailed = true })
      : undefined
    const checkOptions = { inspectDependencies: true, onLoaded }
    let result = await browser.openSpace(signal, checkOptions)
    if ((result.status === 'extension_not_ready' || result.status === 'dependency_not_ready') && !signal.aborted) {
      /** ScriptCat can finish bringing up its incognito worker during the first navigation. */
      await browser.accept(jar, () => !signal.aborted)
      result = await browser.openSpace(signal, checkOptions)
    }
    if (signal.aborted)
      return 'cancelled'
    return screenshotFailed ? 'screenshot_failed' : result.status
  }
  catch (error) {
    if (signal.aborted)
      return 'cancelled'
    return error instanceof InvalidUserScriptError ? 'userscript_unavailable' : failure
  }
  finally {
    await browser?.close()
    if (temp)
      await rm(temp, { recursive: true, force: true })
  }
}

async function main() {
  /** Playwright 在加载时读取调试配置，禁止在验证会话期间输出协议和 Cookie。 */
  const debugKeys = ['DEBUG', 'DEBUG_FILE', 'PWDEBUG']
  const previous = debugKeys.map(key => [key, process.env[key]] as const)
  for (const key of debugKeys)
    delete process.env[key]
  const controller = new AbortController()
  const abort = () => controller.abort()
  process.once('SIGINT', abort)
  process.once('SIGTERM', abort)
  try {
    const status = await run(controller.signal)
    if (status === undefined)
      return
    process.stdout.write(`${JSON.stringify({ status })}\n`)
    process.exitCode = status === 'loaded' ? 0 : status === 'cancelled' ? 130 : 1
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

main().catch((error: unknown) => {
  const status = error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS_')
    ? 'invalid_arguments'
    : 'unavailable'
  process.stdout.write(`${JSON.stringify({ status })}\n`)
  process.exitCode = 1
})
