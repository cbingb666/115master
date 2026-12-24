import type { PaginationMetadata } from './pagination.ts'
import { Core } from '@115master/drive115'
import { ZodError } from 'zod'
import { RequestControlError } from './runtime/requestControl.ts'

const privateKey = /^(?:raw|cookies?|authcookie|setcookie|authorization|password|secret|accesskeyid|accesskeysecret|securitytoken|userkey|signature|policy|sign|token|accesstoken|refreshtoken|closetoken|codeid|callback|callbackvar)$/i

/** Last boundary before JSON enters a model conversation. */
export function publicResult(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(publicResult)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([key]) => !privateKey.test(key.replace(/[-_]/g, ''))).map(([key, item]) => [key, publicResult(item)]))
  return value
}

export function success(value: unknown, pagination?: PaginationMetadata) {
  const clean = publicResult(value) ?? null
  const structuredContent = { result: clean, ...(pagination ? { pagination } : {}) }
  const failed = !!clean && typeof clean === 'object' && 'state' in clean && clean.state === false
  return { content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent, ...(failed ? { isError: true } : {}) }
}

export function publicError(cause: unknown) {
  if (cause instanceof ZodError) {
    const searchBoundary = cause.issues.some(issue => issue.message.includes('Narrow your search'))
    return { code: 'INVALID_ARGUMENT', message: searchBoundary ? '搜索 offset + limit 不得超过 10000，请缩小目录或筛选范围。' : '参数不符合工具约束，请检查工具参数说明。', action: 'none', retryable: false, requestSent: false }
  }
  const control = findRequestControlError(cause)
  if (control) {
    const messages: Record<string, string> = {
      RATE_LIMITED: '115 已限制请求，请等待冷却结束后再尝试。',
      WAF_BLOCKED: '115 疑似拦截请求或接口不兼容，请等待后检查接口状态。',
      VERIFICATION_REQUIRED: '需要安全验证，请调用 auth_verify 并在浏览器完成验证。',
      RELOGIN_REQUIRED: '登录已失效，请调用 auth_login 重新登录。',
      RECOVERY_PENDING: '等待一个只读请求确认恢复；写操作暂不执行。',
      DAILY_BUDGET_EXCEEDED: '今日请求预算已用尽，请在 UTC 次日重置后再试。',
      REQUEST_QUEUE_TIMEOUT: '请求排队已超时，请稍后再试。',
      REQUEST_INTERRUPTED: '排队期间发生请求暂停，本次操作已取消，请核对状态后重新发起。',
      TOOL_QUEUE_TIMEOUT: '工具排队已超时，请稍后再试。',
      TOOL_QUEUE_FULL: '工具等待队列已满，请等待当前任务结束。',
      REQUEST_CONTROL_UNAVAILABLE: '无法协调本地请求，请检查数据目录权限或其他 MCP 进程。',
    }
    return {
      code: control.code,
      message: `${messages[control.code] ?? '请求未完成，请检查网络和请求状态。'}${control.requestSent ? ' 请求已发出；写操作请先核对结果，避免重复执行。' : ''}`,
      action: control.action,
      retryable: control.retryable,
      requestSent: control.requestSent,
      ...(control.statusCode !== undefined ? { statusCode: control.statusCode } : {}),
      ...(control.retryAfterSeconds !== undefined ? { retryAfterSeconds: control.retryAfterSeconds } : {}),
      ...(control.resumeAt !== undefined ? { resumeAt: control.resumeAt } : {}),
    }
  }
  const error = Core.toDrive115Error(cause)
  const ossCodes = new Set(['AccessDenied', 'SecurityTokenExpired', 'ExpiredToken', 'InvalidSecurityToken', 'InvalidAccessKeyId', 'SignatureDoesNotMatch', 'NoSuchUpload', 'RequestTimeTooSkewed', 'RequestTimeout', 'InternalError', 'ServiceUnavailable'])
  const ossCode = error.ossCode && ossCodes.has(error.ossCode) ? error.ossCode : undefined
  const ossEc = error.ossEc && /^\d{4}-\d{8}$/.test(error.ossEc) ? error.ossEc : undefined
  const message = ossCode === 'AccessDenied'
    ? '上传被存储服务的权限策略拒绝，请检查上传请求兼容性；自动重试无法解决。'
    : error.code === Core.Drive115ErrorCode.UploadRejected ? '存储服务拒绝了上传请求，请检查上传协议与凭据；不会自动重试。' : error.action === 'relogin' ? '登录已失效，请调用 auth_login 重新登录' : error.action === 'verify' ? '需要安全验证，请调用 auth_verify 并在浏览器完成验证后重试' : '操作未完成，请检查参数、登录状态和网络后重试'
  return {
    code: error.code,
    message,
    action: error.action,
    retryable: error.retryable,
    ...(error.statusCode ? { statusCode: error.statusCode } : {}),
    ...(ossCode ? { ossCode } : {}),
    ...(ossEc ? { ossEc } : {}),
  }
}

/** Drive115 may wrap transport errors. Only our own error type exposes scheduling metadata. */
export function findRequestControlError(cause: unknown): RequestControlError | undefined {
  let current = cause
  const seen = new Set<unknown>()
  for (let depth = 0; depth < 8 && current instanceof Error && !seen.has(current); depth++) {
    if (current instanceof RequestControlError)
      return current
    seen.add(current)
    current = current.cause
  }
}

export function failure(cause: unknown) {
  const structuredContent = { error: publicError(cause) }
  return { isError: true as const, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent }
}
