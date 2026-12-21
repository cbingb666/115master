import { ScraperError } from '@115master/movie-source'
import { SourceError } from './sources/types'

/** 只返回固定文案和可确认的状态码。脚本管理器的异常可能含完整请求地址。 */
export function failureReason(error: unknown, fallback = '请求失败，未取得可确认的响应状态。请检查网络和脚本管理器的访问权限') {
  if (error instanceof SourceError || error instanceof ScraperError)
    return error.reason ?? (error.retryAt ? '请求过于频繁，正在等待恢复' : '无法读取资料')
  const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined
  if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status < 600) {
    if (status === 429)
      return '请求过于频繁（HTTP 429）'
    if (status === 401 || status === 403)
      return `访问被拒绝（HTTP ${status}），请检查对应来源的访问权限`
    return `服务器返回 HTTP ${status}`
  }
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.message === '请求超时')
      return '请求超时'
    if (error instanceof SyntaxError || error.message === 'invalid')
      return '无法解析返回的资料'
    if (error.message === 'unsafe')
      return '无法安全读取响应'
    if (error.message === 'redirect')
      return '服务器返回重定向，长廊不跟随跳转'
    if (error.message === 'length' || error.message === '响应内容超出大小限制')
      return '返回内容的大小不符合要求'
    if (error.message === 'range')
      return '视频分片范围不符合要求'
    if (error.message === 'cache')
      return '预览缓存空间不足'
  }
  return fallback
}
