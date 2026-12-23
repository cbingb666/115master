/** 规范化番号比较键：NFKC、大写、去除分隔符与空白。 */
export function normalizeMovieCodeKey(value: string | undefined): string {
  return String(value ?? '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function stripLeadingNumericCodePrefix(key: string): string {
  return key.replace(/^\d{3}(?=[A-Z]{2})/, '')
}

/** 比较两个番号是否等价：忽略分隔符差异，并将带数字前缀的番号（如 200GANA-1986）与源记录短码（GANA-1986）视为同一番号。 */
export function areMovieCodesEquivalent(left: string | undefined, right: string | undefined): boolean {
  const a = normalizeMovieCodeKey(left)
  const b = normalizeMovieCodeKey(right)
  if (!a || !b)
    return false
  if (a === b)
    return true
  return stripLeadingNumericCodePrefix(a) === b || stripLeadingNumericCodePrefix(b) === a
}
