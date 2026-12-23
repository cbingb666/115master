import type { Readable, Writable } from 'node:stream'
import type { LiveCookieName } from './cookieEnv.ts'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, open, rename, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { createInterface } from 'node:readline'
import { Writable as NodeWritable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  CookieEnvError,
  formatLiveCookieEnvLine,
  parseLiveCookies,
  resolveCookieFilePath,
} from './cookieEnv.ts'

const MAX_INPUT_BYTES = 256 * 1024

const help = `pnpm playwright:115-debug:cookie [options]

  --file PATH   保存目标路径（默认 ~/.config/115master/live-cookie.env，支持 XDG_CONFIG_HOME）
  --help        显示帮助

支持交互粘贴（不回显明文）或通过管道传入 stdin，自动识别 DevTools Cookie 请求头与 Cookie-Editor JSON 数组。
仅保存白名单键（UID/CID/SEID/KID），文件权限自动设为 0600。
`

export interface SaveCookieResult {
  filePath: string
  names: LiveCookieName[]
}

export interface RunCookieSetupOptions {
  args?: string[]
  env?: NodeJS.ProcessEnv
  input?: Readable & { isTTY?: boolean }
  output?: Writable
  errorOutput?: Writable
  nowSeconds?: number
}

async function writeCookieFileAtomic(filePath: string, content: string): Promise<void> {
  const target = resolve(filePath)
  const dir = dirname(target)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32')
    await chmod(dir, 0o700).catch(() => undefined)

  const staging = `${target}.${randomUUID()}.tmp`
  try {
    const file = await open(staging, 'wx', 0o600)
    try {
      await file.writeFile(content, 'utf8')
      await file.sync()
    }
    finally {
      await file.close()
    }
    if (process.platform !== 'win32')
      await chmod(staging, 0o600)
    await rename(staging, target)
  }
  finally {
    await rm(staging, { force: true })
  }
}

/** Validate raw input and save only whitelisted 115 auth cookies (UID/CID/SEID/KID) with 0700/0600 permissions. */
export async function saveLiveCookieInput(
  raw: string,
  filePath: string,
  nowSeconds?: number,
): Promise<SaveCookieResult> {
  const cookies = parseLiveCookies(raw, nowSeconds)
  const serialized = formatLiveCookieEnvLine(cookies)
  const target = resolve(filePath)
  await writeCookieFileAtomic(target, serialized)
  return {
    filePath: target,
    names: cookies.map(cookie => cookie.name),
  }
}

async function readStreamAll(input: Readable): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of input) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
    size += buf.length
    if (size > MAX_INPUT_BYTES)
      throw new CookieEnvError('COOKIE_INVALID', 'Input exceeds maximum allowed size')
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function readInteractiveCookie(input: Readable, promptOut: Writable): Promise<string> {
  promptOut.write('请粘贴 115 Cookie（支持 DevTools Cookie 请求头或 Cookie-Editor JSON，输入不回显）。\n')
  promptOut.write('单行粘贴后按 Enter 提交；多行 JSON 粘贴完闭合后自动提交，或按空行 / Ctrl+D 提交：\n')

  const muted = new NodeWritable({
    write(_chunk, _encoding, callback) {
      callback()
    },
  })

  return new Promise<string>((resolveInput, rejectInput) => {
    const rl = createInterface({ input, output: muted, terminal: true })
    const lines: string[] = []
    let bytes = 0
    let jsonMode = false
    let settled = false

    const finish = (value?: string, error?: unknown) => {
      if (settled)
        return
      settled = true
      rl.close()
      if (error)
        rejectInput(error)
      else
        resolveInput(value ?? lines.join('\n'))
    }

    rl.on('line', (line) => {
      bytes += Buffer.byteLength(line, 'utf8') + 1
      if (bytes > MAX_INPUT_BYTES) {
        finish(undefined, new CookieEnvError('COOKIE_INVALID', 'Input exceeds maximum allowed size'))
        return
      }

      const trimmed = line.trim()
      if (!lines.length && !trimmed)
        return

      if (!lines.length) {
        lines.push(line)
        if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
          jsonMode = true
          try {
            JSON.parse(trimmed)
            finish(trimmed)
          }
          catch {
            // Wait for remaining multi-line JSON input.
          }
          return
        }
        finish(line)
        return
      }

      if (jsonMode && !trimmed) {
        finish()
        return
      }

      lines.push(line)
      if (jsonMode) {
        const joined = lines.join('\n')
        try {
          JSON.parse(joined)
          finish(joined)
        }
        catch {
          // Continue collecting until JSON closes or blank line/EOF arrives.
        }
      }
    })

    rl.on('close', () => {
      finish()
    })

    rl.on('SIGINT', () => {
      finish(undefined, new Error('Cancelled'))
    })
  })
}

export async function runCookieSetup(options: RunCookieSetupOptions = {}): Promise<number> {
  const args = options.args ?? process.argv.slice(2)
  const env = options.env ?? process.env
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  const errorOutput = options.errorOutput ?? process.stderr

  let values: { file?: string, help?: boolean }
  try {
    ({ values } = parseArgs({
      args,
      options: {
        file: { type: 'string' },
        help: { type: 'boolean' },
      },
    }))
  }
  catch {
    errorOutput.write('参数无效，请运行 pnpm playwright:115-debug:cookie --help 查看用法。\n')
    return 1
  }

  if (values.help) {
    output.write(help)
    return 0
  }

  if (values.file !== undefined && !values.file.trim()) {
    errorOutput.write('--file 路径不能为空。\n')
    return 1
  }

  const targetPath = resolveCookieFilePath({ cookieFile: values.file, env })

  try {
    const raw = input.isTTY
      ? await readInteractiveCookie(input, errorOutput)
      : await readStreamAll(input)
    const saved = await saveLiveCookieInput(raw, targetPath, options.nowSeconds)
    output.write(`已保存 115 调试 Cookie（键：${saved.names.join(', ')}）至 ${saved.filePath}（权限 0600）。\n`)
    output.write('下一步：运行 BRANCH_PORT=5247 MONKEY_DEV_NAME=115M-live pnpm dev，然后执行 pnpm playwright:115-debug:setup --port 5247。\n')
    return 0
  }
  catch (error) {
    if (error instanceof CookieEnvError) {
      errorOutput.write(`保存失败（${error.code}）：${error.message}\n`)
      return 1
    }
    if (error instanceof Error && error.message === 'Cancelled') {
      errorOutput.write('已取消。\n')
      return 130
    }
    errorOutput.write('保存失败：无法写入 115 Cookie 文件。\n')
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCookieSetup().then((code) => {
    process.exitCode = code
  }).catch(() => {
    process.stderr.write('保存失败：发生未预期错误。\n')
    process.exitCode = 1
  })
}
