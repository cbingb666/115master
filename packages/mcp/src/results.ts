import { Core } from '@115master/drive115'

const privateKey = /^(?:raw|cookies?|authcookie|setcookie|authorization|password|secret|accesskeyid|accesskeysecret|securitytoken|userkey|signature|policy|sign|token|accesstoken|refreshtoken|closetoken|codeid|callback|callbackvar)$/i

/** Last boundary before JSON enters a model conversation. */
export function publicResult(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(publicResult)
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).filter(([key]) => !privateKey.test(key.replace(/[-_]/g, ''))).map(([key, item]) => [key, publicResult(item)]))
  return value
}

export function success(value: unknown) {
  const clean = publicResult(value) ?? null
  const structuredContent = { result: clean }
  const failed = !!clean && typeof clean === 'object' && 'state' in clean && clean.state === false
  return { content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent, ...(failed ? { isError: true } : {}) }
}

export function publicError(cause: unknown) {
  const error = Core.toDrive115Error(cause)
  return {
    code: error.code,
    message: error.action === 'relogin' ? '登录已失效，请调用 auth_login 重新登录' : error.action === 'verify' ? '需要安全验证，请调用 auth_verify 并在浏览器完成验证后重试' : '操作未完成，请检查参数、登录状态和网络后重试',
    action: error.action,
    retryable: error.retryable,
    ...(error.statusCode ? { statusCode: error.statusCode } : {}),
  }
}

export function failure(cause: unknown) {
  const structuredContent = { error: publicError(cause) }
  return { isError: true as const, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent }
}
