import type { SessionFormat } from '@115master/node-runtime/sessionStore'
import type { Session } from './session.ts'
import { join, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { Core } from '@115master/drive115'
import { sessionSnapshotFilename } from '@115master/node-runtime/sessionStore'
import { findRequestControlError, publicError } from './results.ts'

const singleLine = (value: string) => stripVTControlCharacters(value).replace(/[\r\n\t]/g, ' ')

export async function cliStatus(session: Pick<Session, 'status'>, options: { dataDir: string, sessionFormat?: SessionFormat, json: boolean }) {
  const directory = resolve(options.dataDir)
  const format = options.sessionFormat ?? 'plain'
  const formatArg = format === 'encrypted' ? ' --session-format encrypted' : ''
  const location = [
    `  数据目录  ${singleLine(directory)}`,
    `  凭据文件  ${singleLine(join(directory, sessionSnapshotFilename(format)))}`,
  ]
  const loginHint = [
    '登录方式：',
    `  115master-mcp login --method page${formatArg}     打开独立登录页`,
    `  115master-mcp login --method bridge${formatArg}   导入浏览器登录态`,
    '如使用自定义目录，请为登录命令添加相同的 --data-dir。',
  ]
  try {
    const status = await session.status()
    if (options.json)
      return { output: `${JSON.stringify(status)}\n`, exitCode: 0 }
    const control = status.requestControl?.business
    const deferred = status.verification === 'deferred'
    const phases: Record<string, string> = { normal: '正常', recovering: '恢复中，已降速', rate: '限流冷却中', waf: '疑似拦截，已暂停', probing: '正在确认恢复', probe_required: '等待只读请求确认恢复', verify: '需要安全验证', relogin: '需要重新登录' }
    const lines = [
      '115Master MCP',
      '',
      `  登录状态  ${deferred ? '本机有凭据，在线状态暂未确认' : status.authenticated ? '已登录' : '未登录或登录已失效'}`,
      ...(deferred ? ['  在线验证  暂缓，避免继续触发受限请求'] : []),
      ...(status.authenticated
        ? [
            `  账号 ID   ${singleLine(status.userId || '')}`,
            '  在线验证  通过，115 已确认当前会话有效',
          ]
        : []),
      ...(control
        ? [
            `  请求控制  ${phases[control.phase]}`,
            `  请求间隔  ${control.intervalMs}ms（全部通道共享）`,
            `  在途请求  ${control.active}/${control.maxConcurrent}`,
            ...(status.requestControl?.dailyBudget
              ? [`  每日预算  ${status.requestControl.dailyBudget.used}/${status.requestControl.dailyBudget.limit}（UTC 日重置）`]
              : []),
            ...(control.resumeAt ? [`  冷却结束  ${control.resumeAt}（剩余 ${control.retryAfterSeconds} 秒）`] : []),
          ]
        : []),
      ...location,
      '',
      ...(deferred
        ? [control?.phase === 'verify' ? '请在 MCP 客户端调用 auth_verify 完成安全验证。' : control?.phase === 'relogin' ? '请重新登录以恢复会话。' : '请等待冷却结束；可使用 request_status 查询本地状态。']
        : status.authenticated
          ? ['可在 MCP 客户端中调用工具。客户端需使用相同的数据目录和快照格式。']
          : loginHint),
    ]
    return { output: `${lines.join('\n')}\n`, exitCode: 0 }
  }
  catch (cause) {
    if (findRequestControlError(cause)) {
      const error = publicError(cause)
      return {
        output: options.json ? `${JSON.stringify({ error })}\n` : ['115Master MCP', '', '  在线验证  暂未完成', ...location, '', error.message, '本次检查未清除本机凭据。', ''].join('\n'),
        exitCode: 1,
      }
    }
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
