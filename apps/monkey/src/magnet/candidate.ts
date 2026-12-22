const bare = /^(?:[a-f\d]{40}|[a-z2-7]{32})$/i
const topic = /^urn:bt(?:ih:(?:[a-f\d]{40}|[a-z2-7]{32})|mh:1220[a-f\d]{64})$/i
const invalid = /[\p{Cc}\p{Cs}\u2028\u2029\u202A-\u202E\u2066-\u2069]/u
const protocolHint = /magnet:|ed2k:/i

export interface CandidateMatch {
  raw: string
  inferred: boolean
  start: number
  end: number
}

export interface CandidatesOptions {
  /** 是否识别正文中的 40 位十六进制 / 32 位 Base32 裸哈希，默认开启。 */
  detectBareHash?: boolean
  /** 点击命中的文本偏移；提供时仅扫描 offset ± windowRadius 窗口。 */
  offset?: number
  /** 窗口半径（字符数），默认 4096。 */
  windowRadius?: number
}

/** 校验时逐项解码，提交始终使用未经 URL 序列化的原串。 */
export function isSingleLink(raw: string): boolean {
  if (!raw || invalid.test(raw))
    return false
  try {
    const file = /^ed2k:\/\/\|file\|([^|]+)\|\d+\|[a-f\d]{32}\|(?:h=[a-z2-7]{32}\|)?\/$/i.exec(raw)
    if (file) {
      const name = decodeURIComponent(file[1]!)
      return !!name.trim() && !invalid.test(name)
    }
    if (!/^magnet:\?/i.test(raw) || /[\s<>"#]/.test(raw))
      return false
    let found = false
    for (const part of raw.slice(8).split('&')) {
      const split = part.indexOf('=')
      const key = part.slice(0, split)
      const value = decodeURIComponent(part.slice(split + 1))
      if (split <= 0 || !/^[a-z][\w.-]*$/i.test(key) || !value.trim() || invalid.test(value))
        return false
      if (key.toLowerCase() === 'xt') {
        if (key !== 'xt' || !topic.test(value))
          return false
        found = true
      }
      if (key.toLowerCase() === 'tr' && (!/^(?:https?|udp|wss?):\/\/[^/\s]/i.test(value) || /\s/.test(value) || !new URL(value).hostname))
        return false
    }
    return found
  }
  catch {
    return false
  }
}

export function* candidates(text: string, options: CandidatesOptions = {}): Generator<CandidateMatch> {
  if (text.length < 32)
    return

  const detectBareHash = options.detectBareHash ?? true
  const radius = options.windowRadius ?? 4096
  let baseOffset = 0
  let slice = text

  if (options.offset !== undefined && Number.isFinite(options.offset) && text.length > radius * 2) {
    const center = Math.max(0, Math.min(text.length, Math.trunc(options.offset)))
    baseOffset = Math.max(0, center - radius)
    const sliceEnd = Math.min(text.length, center + radius)
    slice = text.slice(baseOffset, sliceEnd)
  }

  if (slice.length < 32)
    return

  if (!detectBareHash && !protocolHint.test(slice))
    return

  for (const match of slice.matchAll(/(?:^|[\s，。；：（【「])((?:ed2k:\/\/\|file\|[^|\r\n]+\|)?[^\s，。；：（【「）】」]+)/gi)) {
    const token = match[1]!
    const inferred = bare.test(token)
    if (inferred && !detectBareHash)
      continue
    const raw = inferred ? `magnet:?xt=urn:btih:${token}` : token
    if (isSingleLink(raw)) {
      const end = baseOffset + match.index + match[0].length
      yield { raw, inferred, start: end - token.length, end }
    }
  }
}

/** 仅处理锚点。忽略 HTML 属性两端的空白，避免重写已编码参数、加号或重复 tracker。 */
export function anchorLink(href: string): string | undefined {
  const raw = href.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
  if (isSingleLink(raw))
    return raw
  if (!/^magnet:\?/i.test(raw) || !raw.includes(' ') || /(?:magnet|ed2k):/i.test(raw.slice(8)))
    return undefined
  const encoded = raw.replace(/([?&]dn=)([^&]*)/gi, (_, key: string, name: string) => key + name.split(' ').join('%20'))
  if (isSingleLink(encoded))
    return encoded
  return undefined
}
