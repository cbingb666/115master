/** 规范化番号比较键：NFKC、大写、去除分隔符与空白。 */
export function normalizeMovieCodeKey(value: string | undefined): string {
  return String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** 仅识别三位数字厂商前缀，且剩余部分必须是以字母开头并含数字的系列+流水号。 */
const PUBLISHER_NUMERIC_PREFIX_PATTERN = /^\d{3}(?=[A-Z]{2,}\d)/

function stripPublisherNumericPrefix(key: string): string {
  return PUBLISHER_NUMERIC_PREFIX_PATTERN.test(key) ? key.slice(3) : key
}

/**
 * 比较两个番号是否等价：忽略分隔符差异；仅当一侧带三位数字厂商前缀、另一侧为无前缀短码，
 * 且去掉前缀后的系列+流水号完全一致时才视为同一番号。两侧带不同数字前缀时绝不等价。
 */
export function areMovieCodesEquivalent(left: string | undefined, right: string | undefined): boolean {
  const a = normalizeMovieCodeKey(left)
  const b = normalizeMovieCodeKey(right)
  if (!a || !b)
    return false
  if (a === b)
    return true
  const strippedA = stripPublisherNumericPrefix(a)
  const strippedB = stripPublisherNumericPrefix(b)
  if (strippedA === b && strippedB === b)
    return true
  return strippedB === a && strippedA === a
}
