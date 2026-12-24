import type { SessionFormat } from '@115master/node-runtime/sessionStore'
import type { ServerContext } from '@modelcontextprotocol/server'
import type { RequestControlOptions } from './runtime/requestControl.ts'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { version } from '../package.json'
import { Downloads, publicDownloadError } from './downloads.ts'
import { prepareDownload } from './downloadSource.ts'
import { parseBridgeOptions } from './lanBridge.ts'
import { LocalServer } from './localServer.ts'
import { paginationFor } from './pagination.ts'
import { failure, success } from './results.ts'
import { runWithSignal } from './runtime/nodeRequest.ts'
import { Session } from './session.ts'
import { createBusinessTools } from './tools/index.ts'
import { Uploads } from './uploads.ts'

export interface ServerOptions {
  dataDir: string
  sessionFormat?: SessionFormat
  uploadRoots: string[]
  downloadRoots?: string[]
  readOnly: boolean
  bridgeHost?: string
  bridgePort?: string
  ratePerSecond?: number
  dailyBudget?: number
}

export function createApplication(options: ServerOptions) {
  const session = new Session(options.dataDir, options.sessionFormat, undefined, {
    ratePerSecond: options.ratePerSecond,
    dailyBudget: options.dailyBudget,
  } satisfies RequestControlOptions)
  const local = new LocalServer(session, undefined, parseBridgeOptions(options.bridgeHost, options.bridgePort))
  const uploads = new Uploads(session, options.uploadRoots)
  const downloads = new Downloads(options.dataDir, options.downloadRoots ?? [], (pickcode, signal) => prepareDownload(session, pickcode, signal))
  const outputSchema = z.object({ result: z.unknown().optional(), pagination: z.object({
    mode: z.enum(['offset', 'page', 'cursor']),
    next: z.record(z.string(), z.union([z.string(), z.number()])).nullable(),
    hasMore: z.boolean().nullable(),
    truncated: z.boolean(),
    reason: z.string().optional(),
  }).optional(), error: z.object({
    code: z.union([z.string(), z.number()]),
    message: z.string(),
    action: z.string(),
    retryable: z.boolean(),
    statusCode: z.number().optional(),
    retryAfterSeconds: z.number().optional(),
    resumeAt: z.string().optional(),
    requestSent: z.boolean().optional(),
    ossCode: z.string().optional(),
    ossEc: z.string().optional(),
  }).optional() })
  let progress: ((completed: number, total: number) => void) | undefined
  const tools = createBusinessTools({
    get drive() { return session.drive },
    upload: (input, signal) => uploads.upload(input, signal, progress),
    download: result => local.download(result),
    authorize: operation => local.authorize(operation),
  })

  function createServer() {
    const server = new McpServer({ name: '115master-mcp', version }, {
      instructions: '115 网盘工具。先调用 auth_status 检查登录。每次发起登录（包括登录失效后重新登录）前，必须先询问用户本次选择独立登录页（page）还是从已安装 115Master 的浏览器导入登录态（bridge），等待用户明确选择后才调用 auth_login，并让用户打开返回的浏览器链接。不得自行选择或沿用上次的登录方式。不要向用户索取 Cookie 或密码。上传前由用户通过 --upload-root 配置本地目录。保存到 MCP 主机使用 files_download_to，须配置 --download-root；用 downloads_status 等待 completed 且 verified=true 后才报告完成。下载链接仅限 MCP 主机访问。遵守 retryAfterSeconds / resumeAt，冷却期间使用 request_status 查询本地状态，不要通过切换工具或重新登录绕过暂停。写操作失败时先核对结果，避免自动重复执行。分页按 pagination.next 按需继续，hasMore=null 或 truncated=true 不代表已获取全部数据。',
    })
    for (const tool of tools) {
      if (options.readOnly && !tool.readOnly)
        continue
      server.registerTool(tool.name, {
        description: tool.description,
        inputSchema: tool.inputSchema,
        outputSchema,
        annotations: { readOnlyHint: tool.readOnly, destructiveHint: tool.destructive, idempotentHint: tool.idempotent, openWorldHint: true },
      }, async (input, context) => {
        try {
          return await session.business(async () => {
            const signal = context.mcpReq.signal
            signal.throwIfAborted()
            await session.reload()
            progress = progressReporter(context)
            try {
              const result = await runWithSignal(signal, () => tool.run(input, signal))
              return success(result, paginationFor(tool.name, input, result))
            }
            finally {
              progress = undefined
            }
          }, !tool.readOnly, context.mcpReq.signal)
        }
        catch (error) {
          return failure(error)
        }
      })
    }
    server.registerTool('request_status', {
      description: '读取 MCP 本地请求频控状态，包括队列类别、当前间隔、在途数量、冷却截止时间和恢复阶段；不访问 115。',
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      try {
        return success(await session.control.status())
      }
      catch (error) { return failure(error) }
    })
    if (!options.readOnly) {
      server.registerTool('files_download_to', {
        description: '将网盘文件下载到 MCP 主机的授权目录，立即返回 downloadId。使用 downloads_status 查询进度与大小、SHA-1 校验结果。目标文件不能已存在。',
        inputSchema: z.object({ pickcode: z.string().min(1), path: z.string().min(1) }).strict(),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      }, async (input) => {
        try {
          return success(await downloads.start(input))
        }
        catch (error) { return success({ state: false, ...publicDownloadError(error) }) }
      })
    }
    server.registerTool('downloads_status', {
      description: '查询本机下载任务的阶段、进度、校验结果或失败原因；不会重新发起下载。',
      inputSchema: z.object({ downloadId: z.string().uuid() }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async ({ downloadId }) => {
      try {
        return success(await downloads.status(downloadId))
      }
      catch (error) { return success({ state: false, ...publicDownloadError(error) }) }
    })
    if (!options.readOnly) {
      server.registerTool('downloads_cancel', {
        description: '取消当前 MCP 进程的下载任务并清理未完成的临时文件，不删除已完成文件。',
        inputSchema: z.object({ downloadId: z.string().uuid() }).strict(),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }, async ({ downloadId }) => {
        try {
          return success(await downloads.cancel(downloadId))
        }
        catch (error) { return success({ state: false, ...publicDownloadError(error) }) }
      })
    }
    server.registerTool('auth_login', {
      description: '发起登录。每次调用前（包括重新登录）必须询问并等待用户明确选择本次登录方式，不得自行选择或沿用上次选择。page 使用本机独立登录页；bridge 从已安装 115Master 的浏览器导入登录态，默认自动选择局域网地址和端口，可在同一局域网的另一台设备打开。无可用局域网地址时使用本机回环地址。请用户打开返回的链接。',
      inputSchema: z.object({ method: z.enum(['page', 'bridge']).describe('用户本次明确选择的登录方式；每次登录前均须询问，无默认值。') }).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async ({ method }) => {
      try {
        return success(await local.login(method))
      }
      catch (error) { return failure(error) }
    })
    server.registerTool('auth_verify', {
      description: '打开本地安全验证页面，处理 115 接口要求的点选验证码；完成后重试原操作。',
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    }, async () => {
      try {
        return success(await local.login('page', true))
      }
      catch (error) { return failure(error) }
    })
    server.registerTool('auth_status', {
      description: '检查本机保存的 115 登录态是否有效，不返回 Cookie。',
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    }, async (_input, context) => {
      try {
        return success(await runWithSignal(context.mcpReq.signal, () => session.status(context.mcpReq.signal)))
      }
      catch (error) { return failure(error) }
    })
    server.registerTool('auth_logout', {
      description: '清除 MCP 本机登录态及待处理登录授权，不退出浏览器账号。',
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      local.clear()
      try {
        await downloads.cancelAll()
        const result = await session.logout()
        local.clear()
        return success(result)
      }
      catch (error) { return failure(error) }
    })
    server.registerTool('operation_status', {
      description: '查询本地密码确认操作的结果。pending 表示尚未执行，complete 的 response 表示最终成功或失败。',
      inputSchema: z.object({ operationId: z.string().uuid() }).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async ({ operationId }) => success(local.operations.status(operationId)))
    server.registerTool('uploads_list', {
      description: '列出本机未完成上传的恢复标识；使用 files_upload 的 resumeId 和原文件继续上传。',
      inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async () => {
      try {
        return success(await uploads.list())
      }
      catch (error) { return failure(error) }
    })
    return server
  }
  return { createServer, local, session, downloads }
}

function progressReporter(context: ServerContext) {
  const progressToken = context.mcpReq._meta?.progressToken
  let last = 0
  return (completed: number, total: number) => {
    if (progressToken === undefined || (completed !== total && Date.now() - last < 250))
      return
    last = Date.now()
    void context.mcpReq.notify({ method: 'notifications/progress', params: { progressToken, progress: completed, total } }).catch(() => undefined)
  }
}
