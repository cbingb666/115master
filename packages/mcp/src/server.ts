import type { ServerContext } from '@modelcontextprotocol/server'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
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
  uploadRoots: string[]
  readOnly: boolean
  bridgeHost?: string
  bridgePort?: string
}

export function createApplication(options: ServerOptions) {
  const session = new Session(options.dataDir)
  const local = new LocalServer(session, undefined, parseBridgeOptions(options.bridgeHost, options.bridgePort))
  const uploads = new Uploads(session, options.uploadRoots)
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
  }).optional() })
  let progress: ((completed: number, total: number) => void) | undefined
  const tools = createBusinessTools({
    get drive() { return session.drive },
    upload: (input, signal) => uploads.upload(input, signal, progress),
    download: result => local.download(result),
    authorize: operation => local.authorize(operation),
  })

  function createServer() {
    const server = new McpServer({ name: '115master-mcp', version: '0.1.0' }, {
      instructions: '115 网盘工具。先调用 auth_status 检查登录；需要登录时调用 auth_login 并让用户打开返回的浏览器链接。不要向用户索取 Cookie 或密码。上传前由用户通过 --upload-root 配置本地目录。遵守 retryAfterSeconds / resumeAt，冷却期间使用 request_status 查询本地状态，不要通过切换工具或重新登录绕过暂停。写操作失败时先核对结果，避免自动重复执行。分页按 pagination.next 按需继续，hasMore=null 或 truncated=true 不代表已获取全部数据。',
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
    server.registerTool('auth_login', {
      description: '发起登录；page 使用本机独立登录页，bridge 从已安装 115Master 的浏览器导入登录态，默认自动选择局域网地址和端口，可在同一局域网的另一台设备打开。无可用局域网地址时使用本机回环地址。请用户打开返回的链接。',
      inputSchema: z.object({ method: z.enum(['page', 'bridge']).default('page') }).strict(),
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
    }, async () => success(await local.login('page', true)))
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
  return { createServer, local, session }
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
