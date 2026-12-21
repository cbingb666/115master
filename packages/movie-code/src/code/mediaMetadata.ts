export const projectionCodes = new Set(['vr180', 'vr360'])

const metadataCategories = {
  content: ['xxx'],
  quality: ['hd', 'fhd', 'uhd', 'hdr', '4k', '8k'],
  source: ['web-dl', 'webrip', 'bluray'],
  container: ['mp4', 'mkv'],
  codec: ['h264', 'h265', 'x264', 'x265'],
  releaseGroup: ['rarbg', 'vaccine', 'ktr'],
  projection: [...projectionCodes],
}
const metadataTags = new Set(Object.values(metadataCategories).flat())

const domainSuffixes = ['com', 'net', 'org', 'tv', 'cc', 'la', 'me', 'info', 'biz', 'cn', 'co', 'io', 'in', 'xyz', 'top', 'club', 'site', 'online']
const domainCore = String.raw`(?:[a-z\d]+\.)+(?:${domainSuffixes.join('|')})(?![a-z\d])`
/** 域名和 MP4 容量先于扩展名清理，避免把小数部分当成扩展名。 */
const filenameCleanupRules = [
  { pattern: new RegExp(String.raw`(?<![a-z\d])[\w-]+@(?=${domainCore})`, 'gi'), replacement: ' ' },
  { pattern: new RegExp(String.raw`(?<![a-z\d]\.?)${domainCore}`, 'gi'), replacement: ' ' },
  // 用句点隔开两侧内容，避免空格把原本分开的字母和数字拼成番号。
  { pattern: /(?<![a-z\d])MP4[-_\s]*\d+(?:\.\d+)?\s*[KMGT](?:i?B)?(?![a-z\d])/gi, replacement: '.' },
  { pattern: /\.\w+$/, replacement: '' },
  { pattern: /(?<=x265)-ION265(?![a-z\d])/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])HD[-_]?(?:720|1080)p?(?![a-z\d])/gi, replacement: '.' },
  // 八位校验码可能被拆成数字前缀和紧凑编号。保留独立编号、FC 简写与五位补零编号。
  { pattern: /(?!^\[[a-f]{2,5}\d{3,5}\]$)\[(?!(?:fc\d{6}|[a-f]{3}00\d{3})\])[a-f\d]{8}\]/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])\d{1,2}(?:st|nd|rd|th)(?=[_-]\d{2})/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])ED_\d{2}(?![a-z\d])/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])MP3-320(?![a-z\d])/gi, replacement: '.' },
  { pattern: /^(?:MP3|FLAC)-daily-20\d{2}(?:-(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}-\d{1,2})?(?=-|$)/i, replacement: '.' },
  { pattern: /(?<![a-z\d])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![a-z\d])/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])EP\d{2,3}(?:-\d{2,3})?(?![a-z\d])/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])DTS-\d+(?=@\w)/gi, replacement: '.' },
  { pattern: /(?:_|(?<![a-z\d]))(?:amq|alq|ahq|prob|iris|nyx|chf|apo|ghq|gaia|thf|ddv|dtd)-?\d{1,2}(?=$|[^a-z\d])/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])(?:gc|hjd|big|fun)2048(?![a-z\d])/gi, replacement: '.' },
  { pattern: /(?<![a-z\d])(?:BDRIP|HDR(?:10\+?)?|LR[-_]180|180[-_]LR)(?![a-z\d])/gi, replacement: '.' },
  { pattern: /@\w+@/g, replacement: ' ' },
  { pattern: /share_\w{32}/gi, replacement: ' ' },
]

export function cleanFilename(filename: string): string | null {
  if (/\.url$/i.test(filename))
    return null
  let result = filename
  for (const { pattern, replacement } of filenameCleanupRules)
    result = result.replace(pattern, replacement)
  return result
}

/** 画质标签后的宽高参数不是影片代码，单独的数字候选不受影响。 */
export function isResolutionMetadata({ prefix, serial, rest }: { prefix: string, serial: string, rest: string }): boolean {
  return metadataCategories.quality.includes(prefix.toLowerCase())
    && /^\d{3,4}$/.test(serial)
    && /^[-_\s]+\d{3,4}(?![a-z\d])/i.test(rest)
}

const leadingTagPattern = /^(?:[\s@]+|\[([^\]]*)\]|【([^】]*)】)/

/** 只跳过不含编号的标签与词典中明确的媒体标签，保留前置番号。 */
export function stripLeadingMetadata(filename: string): string {
  let remaining = filename
  while (true) {
    const match = remaining.match(leadingTagPattern)
    if (!match)
      return remaining

    const tag = (match[1] ?? match[2])?.trim().toLowerCase()
    if (tag !== undefined && /\d/.test(tag) && !metadataTags.has(tag) && !/^\d{3,4}p$/.test(tag))
      return remaining

    remaining = remaining.slice(match[0].length)
  }
}
