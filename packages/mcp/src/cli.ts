import { spawn } from 'node:child_process'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { defaultDataDir } from '@115master/node-runtime/sessionStore'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { version } from '../package.json'
import { CliConfigError, requestLimitCliOptions } from './cliArgs.ts'
import { cliStatus } from './cliStatus.ts'
import { BridgeConfigError } from './lanBridge.ts'
import { createApplication } from './server.ts'

const help = `115master-mcp [serve|login|status|logout]

  --method page|bridge    登录方式（默认 page）
  --data-dir PATH        凭据、上传恢复与下载任务记录目录
  --session-format plain|encrypted  会话快照格式（默认 plain）
  --upload-root PATH     可上传目录，可重复指定
  --download-root PATH   可下载保存目录，可重复指定
  --read-only            仅提供只读网盘业务工具
  --rate-per-second N    账号级请求速率 1 或 2（默认 1，也可用 MASTER_115_RATE_PER_SECOND）
  --daily-budget N       每日请求预算 1-15000（默认 10000，永 V 可配 15000，也可用 MASTER_115_DAILY_BUDGET）
  --no-open              登录时只显示链接，不自动打开浏览器
  --bridge-host HOST     bridge 地址：auto（默认）、loopback 或私网 IPv4
  --bridge-port PORT     可选的局域网固定端口（默认自动分配）
  --json                 status 以 JSON 输出，供脚本使用
  --help                 显示帮助
  --version              显示版本

默认执行 serve，通过 stdio 提供 MCP；日志写入 stderr。
bridge 登录默认自动选择局域网地址和空闲端口；未找到局域网地址时使用本机回环地址。
`

function openBrowser(url: string) {
  const [command, args] = process.platform === 'darwin'
    ? ['open', [url]]
    : process.platform === 'win32'
      ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
      : ['xdg-open', [url]]
  const child = spawn(command, args, { detached: true, stdio: 'ignore' })
  child.on('error', () => {
    process.stderr.write('无法自动打开浏览器，请手动打开上方链接。\n')
  })
  child.unref()
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    'method': { type: 'string', default: 'page' },
    'data-dir': { type: 'string' },
    'session-format': { type: 'string', default: 'plain' },
    'upload-root': { type: 'string', multiple: true, default: [] },
    'download-root': { type: 'string', multiple: true, default: [] },
    'read-only': { type: 'boolean', default: false },
    'rate-per-second': { type: 'string' },
    'daily-budget': { type: 'string' },
    'no-open': { type: 'boolean', default: false },
    'bridge-host': { type: 'string' },
    'bridge-port': { type: 'string' },
    'json': { type: 'boolean', default: false },
    'help': { type: 'boolean', short: 'h' },
    'version': { type: 'boolean', short: 'v' },
  } })
  if (values.help) {
    process.stdout.write(help)
    return
  }
  if (values.version) {
    process.stdout.write(`${version}\n`)
    return
  }
  const command = positionals[0] || 'serve'
  if (positionals.length > 1 || !['serve', 'login', 'status', 'logout'].includes(command))
    throw new Error('无效命令，请运行 115master-mcp --help')
  if (values.method !== 'page' && values.method !== 'bridge')
    throw new Error('--method 仅支持 page 或 bridge')
  if (values.json && command !== 'status')
    throw new Error('--json 仅用于 status')
  const sessionFormat = values['session-format']
  if (sessionFormat !== 'plain' && sessionFormat !== 'encrypted')
    throw new BridgeConfigError('--session-format 仅支持 plain 或 encrypted。')
  if (command === 'login' && values.method !== 'bridge' && (values['bridge-host'] !== undefined || values['bridge-port'] !== undefined))
    throw new BridgeConfigError('局域网登录仅支持 bridge，请使用 login --method bridge --bridge-host IPv4。')
  const { ratePerSecond, dailyBudget } = requestLimitCliOptions(values, process.env)
  const app = createApplication({
    dataDir: values['data-dir'] || defaultDataDir(sessionFormat),
    sessionFormat,
    uploadRoots: values['upload-root'],
    downloadRoots: values['download-root'],
    readOnly: values['read-only'],
    bridgeHost: values['bridge-host'],
    bridgePort: values['bridge-port'],
    ratePerSecond,
    dailyBudget,
  })
  if (command === 'serve') {
    const handle = serveStdio(app.createServer, { onerror: () => process.stderr.write('MCP 协议请求失败。\n') })
    let closing = false
    const close = () => {
      if (closing)
        return
      closing = true
      void app.downloads.close()
        .finally(() => Promise.all([handle.close(), app.local.close()]))
        .then(() => process.exit(0), () => process.exit(1))
    }
    process.once('SIGINT', close)
    process.once('SIGTERM', close)
    process.stdin.once('end', close)
    return
  }
  if (command === 'status') {
    const result = await cliStatus(app.session, { dataDir: app.session.dataDir, sessionFormat, json: values.json })
    process.stdout.write(result.output)
    process.exitCode = result.exitCode
    return
  }
  if (command === 'logout') {
    await app.session.logout()
    process.stdout.write('已清除 MCP 本机登录态。\n')
    return
  }
  const result = await app.local.login(values.method)
  const lan = values.method === 'bridge' && new URLSearchParams(new URL(result.url).hash.split('?')[1]).has('host')
  process.stderr.write(lan
    ? `已自动准备局域网配对。请在已登录 115 的浏览器打开下方链接，核对目标设备并确认授权（15 分钟内有效）：\n${result.url}\n`
    : `请在浏览器完成登录：\n${result.url}\n`)
  if (!values['no-open'] && !lan)
    openBrowser(result.url)
  const close = () => {
    void app.local.close().then(() => process.exit(130))
  }
  process.once('SIGINT', close)
  process.once('SIGTERM', close)
  const deadline = Date.now() + result.expiresInSeconds * 1000
  await new Promise<void>((done) => {
    const interval = setInterval(() => {
      if (app.local.hasCompletedLogin() || Date.now() > deadline) {
        clearInterval(interval)
        done()
      }
    }, 500)
  })
  const completed = app.local.hasCompletedLogin()
  await app.local.close()
  if (!completed)
    throw new Error('登录已超时，请重新执行登录命令')
  process.stderr.write('登录成功，已保存到本机。\n')
}

main().catch((error) => {
  process.stderr.write(error instanceof BridgeConfigError || error instanceof CliConfigError ? `${error.message}\n` : '115master-mcp 未能完成操作。请运行 --help 检查命令，并检查数据目录权限、网络及登录状态。\n')
  process.exitCode = 1
})
