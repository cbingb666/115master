import type { Session } from './session.ts'
import { join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { Core } from '@115master/drive115'

const singleLine = (value: string) => stripVTControlCharacters(value).replace(/[\r\n\t]/g, ' ')

export async function cliStatus(session: Pick<Session, 'status'>, options: { dataDir: string, json: boolean }) {
  const directory = resolve(options.dataDir)
  const location = [
    `  数据目录  ${singleLine(directory)}`,
    `  凭据文件  ${singleLine(join(directory, 'cookies.json'))}`,
  ]
  const loginHint = [
    '登录方式：',
    '  115master-mcp login --method page     打开独立登录页',
    '  115master-mcp login --method bridge   导入浏览器登录态',
    '如使用自定义目录，请为登录命令添加相同的 --data-dir。',
  ]
  try {
    const status = await session.status()
    if (options.json)
      return { output: `${JSON.stringify(status)}\n`, exitCode: 0 }
    const lines = [
      '115Master MCP',
      '',
      `  登录状态  ${status.authenticated ? '已登录' : '未登录或登录已失效'}`,
      ...(status.authenticated
        ? [
            `  账号 ID   ${singleLine(status.userId || '')}`,
            '  在线验证  通过，115 已确认当前会话有效',
          ]
        : []),
      ...location,
      '',
      ...(status.authenticated
        ? ['可在 MCP 客户端中调用工具；客户端需使用相同的数据目录。']
        : loginHint),
    ]
    return { output: `${lines.join('\n')}\n`, exitCode: 0 }
  }
  catch (cause) {
    const error = Core.toDrive115Error(cause)
    const expired = error.action === 'relogin'
    const verify = error.action === 'verify'
    const message = expired
      ? '登录已失效，请重新登录。'
      : verify
        ? '115 要求安全验证，请在 MCP 客户端调用 auth_verify 并完成页面验证。'
        : '无法确认登录状态，请检查网络及凭据目录权限后重试。'
    if (options.json) {
      return {
        output: `${JSON.stringify({ error: { code: error.code, message, action: error.action, retryable: error.retryable } })}\n`,
        exitCode: 1,
      }
    }
    return {
      output: [
        '115Master MCP',
        '',
        `  登录状态  ${expired ? '已失效' : verify ? '需要安全验证' : '无法确认'}`,
        ...location,
        '',
        message,
        '本次检查未清除本机凭据。',
        ...(expired ? ['', ...loginHint] : []),
        '',
      ].join('\n'),
      exitCode: 1,
    }
  }
}
