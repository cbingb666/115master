import emojiRegex from 'emoji-regex'

/**
 * 删除文件扩展名
 * @param filename 文件名
 * @returns 删除扩展名后的文件名
 * @expample
 * ```ts
 *  removeFileExtension('example.txt') // 'example'
 *  removeFileExtension('archive.tar.gz') // 'archive.tar'
 * ```
 */
export function removeFileExtension(filename: string) {
  return filename.replace(/\.[^/.]+$/, '')
}

/**
 * 分割单词
 * @param text 文本
 * @returns 分割后的单词
 */
export function splitWords(text: string) {
  return text.split(/\b/).map(word => word.trim()).filter(word => word !== '')
}

/**
 * 提取文本中的 Emoji
 * @param text 文本
 * @returns Emoji 列表
 */
export function extractEmojis(text: string): string[] {
  const regex = emojiRegex()
  return text.match(regex) ?? []
}

export interface TextChunk {
  readonly text: string
  readonly lines: number
}

export interface TextChunkOptions {
  /** 字符数不超过该阈值时不切分，直接返回单个块。 */
  readonly threshold?: number
  /** 单个分块最多包含的行数。 */
  readonly maxLines?: number
  /** 单个分块最多包含的字符数，同时作为超长单行的切分上限。 */
  readonly maxChars?: number
}

const DEFAULT_TEXT_CHUNK_THRESHOLD = 32_768
const DEFAULT_TEXT_CHUNK_MAX_LINES = 30
const DEFAULT_TEXT_CHUNK_MAX_CHARS = 3_072

function isHighSurrogate(code: number) {
  return code >= 0xD800 && code <= 0xDBFF
}

function isLowSurrogate(code: number) {
  return code >= 0xDC00 && code <= 0xDFFF
}

function countTextLines(text: string): number {
  if (!text)
    return 0
  let lines = 0
  let pos = 0
  let nextLf = text.indexOf('\n')
  let nextCr = text.indexOf('\r')
  while (pos < text.length) {
    if (nextLf !== -1 && nextLf < pos)
      nextLf = text.indexOf('\n', pos)
    if (nextCr !== -1 && nextCr < pos)
      nextCr = text.indexOf('\r', pos)
    let lineEnd: number
    if (nextCr !== -1 && (nextLf === -1 || nextCr < nextLf))
      lineEnd = nextCr + 1 === nextLf ? nextLf + 1 : nextCr + 1
    else if (nextLf !== -1)
      lineEnd = nextLf + 1
    else
      lineEnd = text.length
    lines++
    pos = lineEnd
  }
  return lines
}

/**
 * 将大体积纯文本按行与安全字符上限切分为连续分块，供虚拟滚动渲染使用。
 * 所有分块直接拼接后与原文完全一致，不会破坏换行符、空行或 UTF-16 代理对。
 */
export function splitTextChunks(text: string, options: TextChunkOptions = {}): TextChunk[] {
  if (!text)
    return []

  const threshold = Math.max(0, options.threshold ?? DEFAULT_TEXT_CHUNK_THRESHOLD)
  if (text.length <= threshold)
    return [{ text, lines: countTextLines(text) }]

  const maxLines = Math.max(1, options.maxLines ?? DEFAULT_TEXT_CHUNK_MAX_LINES)
  const maxChars = Math.max(1, options.maxChars ?? DEFAULT_TEXT_CHUNK_MAX_CHARS)

  const chunks: TextChunk[] = []
  let chunkStart = 0
  let chunkLines = 0
  let pos = 0
  let nextLf = text.indexOf('\n')
  let nextCr = text.indexOf('\r')

  while (pos < text.length) {
    if (nextLf !== -1 && nextLf < pos)
      nextLf = text.indexOf('\n', pos)
    if (nextCr !== -1 && nextCr < pos)
      nextCr = text.indexOf('\r', pos)

    let lineEnd: number
    let contentEnd: number
    if (nextCr !== -1 && (nextLf === -1 || nextCr < nextLf)) {
      contentEnd = nextCr
      lineEnd = nextCr + 1 === nextLf ? nextLf + 1 : nextCr + 1
    }
    else if (nextLf !== -1) {
      contentEnd = nextLf
      lineEnd = nextLf + 1
    }
    else {
      contentEnd = text.length
      lineEnd = text.length
    }

    const lineLength = lineEnd - pos
    const contentLength = contentEnd - pos

    if (contentLength > maxChars) {
      if (pos > chunkStart) {
        chunks.push({ text: text.slice(chunkStart, pos), lines: chunkLines })
        chunkLines = 0
      }

      let cursor = pos
      while (cursor < contentEnd) {
        if (contentEnd - cursor <= maxChars) {
          chunks.push({ text: text.slice(cursor, lineEnd), lines: 1 })
          break
        }
        let end = cursor + maxChars
        if (isHighSurrogate(text.charCodeAt(end - 1)) && isLowSurrogate(text.charCodeAt(end)))
          end = end > cursor + 1 ? end - 1 : end + 1
        if (end >= contentEnd) {
          chunks.push({ text: text.slice(cursor, lineEnd), lines: 1 })
          break
        }
        chunks.push({ text: text.slice(cursor, end), lines: 1 })
        cursor = end
      }

      pos = lineEnd
      chunkStart = lineEnd
      continue
    }

    if (pos > chunkStart && (chunkLines >= maxLines || (pos - chunkStart) + lineLength > maxChars)) {
      chunks.push({ text: text.slice(chunkStart, pos), lines: chunkLines })
      chunkStart = pos
      chunkLines = 0
    }

    chunkLines++
    pos = lineEnd
  }

  if (chunkStart < text.length)
    chunks.push({ text: text.slice(chunkStart), lines: chunkLines })

  return chunks
}
