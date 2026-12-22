import { ScraperError } from '../model/errors.ts'
import { parseRetryAfter } from '../service/failure.ts'

/** 归一化标题用于跨源消歧比较（忽略空白、常见标点、全角半角与大小写）。 */
export function normalizeTitleForMatch(text: string | null | undefined): string {
  if (!text)
    return ''
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·•:：\-—–_.,，。!?！？'"“”‘’()（）[\]【】《》/\\|]+/g, '')
    .trim()
}

/** 比较候选年份与查询年份（默认容差 ±1 年）。 */
export function isYearCompatible(
  candidateYear: number | string | undefined | null,
  queryYear: number | undefined,
  tolerance = 1,
): boolean {
  if (queryYear === undefined)
    return true
  if (candidateYear === undefined || candidateYear === null)
    return true
  const parsed = typeof candidateYear === 'number' ? candidateYear : Number(String(candidateYear).slice(0, 4))
  if (!Number.isInteger(parsed) || parsed < 1900 || parsed > 2099)
    return true
  return Math.abs(parsed - queryYear) <= tolerance
}

/** 计算候选标题列表与目标查询词列表的匹配分（0 = 不匹配，最高 100）。 */
export function scoreTitleMatch(
  candidateTitles: readonly (string | null | undefined)[],
  queryTitles: readonly (string | null | undefined)[],
): number {
  const normalizedCandidates = candidateTitles.map(normalizeTitleForMatch).filter(Boolean)
  const normalizedQueries = queryTitles.map(normalizeTitleForMatch).filter(Boolean)
  if (!normalizedCandidates.length || !normalizedQueries.length)
    return 0

  let best = 0
  for (const query of normalizedQueries) {
    for (const candidate of normalizedCandidates) {
      if (candidate === query)
        return 100
      if (candidate.startsWith(query) || query.startsWith(candidate)) {
        const ratio = Math.min(candidate.length, query.length) / Math.max(candidate.length, query.length)
        if (ratio >= 0.5)
          best = Math.max(best, Math.round(70 + ratio * 20))
      }
      else if (candidate.includes(query) || query.includes(candidate)) {
        const ratio = Math.min(candidate.length, query.length) / Math.max(candidate.length, query.length)
        if (ratio >= 0.45)
          best = Math.max(best, Math.round(55 + ratio * 20))
      }
    }
  }
  return best
}

/** 去除简介中的轻量 HTML 标签与实体。 */
export function stripHtmlSummary(raw: string | null | undefined): string | undefined {
  if (!raw)
    return undefined
  const text = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, '\'')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return text || undefined
}

/** 统一将免 Key API 的非 200 响应转换为分类明确的 ScraperError，驱动熔断与自动切源。 */
export function toProviderHttpError(
  sourceName: string,
  response: Response,
  options: { challengeStatuses?: readonly number[], challengeLocationPattern?: RegExp } = {},
): ScraperError {
  const status = response.status
  const location = response.headers.get('location') ?? undefined

  if (status === 429) {
    const retryAt = parseRetryAfter(response.headers.get('retry-after'))
    return new ScraperError('rate_limited', `${sourceName} 请求过于频繁`, {
      httpStatus: 429,
      retryAt,
      reason: '请求过于频繁（HTTP 429）',
    })
  }

  if (status >= 300 && status < 400) {
    if (options.challengeLocationPattern && location && options.challengeLocationPattern.test(location)) {
      return new ScraperError('challenge', `${sourceName} 触发安全验证`, {
        httpStatus: status,
        kind: 'verification',
        reason: `${sourceName} 触发安全验证，已自动切换其他来源`,
      })
    }
    return new ScraperError('challenge', `${sourceName} 返回重定向`, {
      httpStatus: status,
      kind: 'redirect',
      reason: '服务器返回重定向，已跳过',
    })
  }

  if (options.challengeStatuses?.includes(status)) {
    return new ScraperError('challenge', `${sourceName} 访问受限（HTTP ${status}）`, {
      httpStatus: status,
      kind: 'verification',
      reason: `访问受限（HTTP ${status}），已自动切换其他来源`,
    })
  }

  if (status === 401 || status === 403) {
    return new ScraperError('unauthorized', `${sourceName} 访问被拒绝（HTTP ${status}）`, {
      httpStatus: status,
      reason: `访问被拒绝（HTTP ${status}）`,
    })
  }

  return new ScraperError('network', `${sourceName} 返回 HTTP ${status}`, {
    httpStatus: status,
    reason: `服务器返回 HTTP ${status}`,
  })
}
