import jschardet from 'jschardet'
import { appLogger } from '@/utils/logger'

const utf8StrictDecoder = new TextDecoder('utf-8', { fatal: true })
const utf8LooseDecoder = new TextDecoder('utf-8', { fatal: false })
const UTF8_TEXT_PLAIN = 'text/plain;charset=utf-8'

function decodeStrict(arrayBuffer: ArrayBuffer, encoding: string): string | undefined {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(arrayBuffer)
  }
  catch {
    return undefined
  }
}

/** UTF-16 字幕的编号、时间与换行会在同一字节位置形成连续的 NUL 分布。 */
function detectUtf16WithoutBom(bytes: Uint8Array): string | undefined {
  if (bytes.length % 2 !== 0)
    return undefined

  const sample = bytes.subarray(0, 512)
  const pairs = sample.length / 2
  let evenZeros = 0
  let oddZeros = 0
  for (let i = 0; i < sample.length; i += 2) {
    if (sample[i] === 0)
      evenZeros++
    if (sample[i + 1] === 0)
      oddZeros++
  }
  if (oddZeros >= 4 && oddZeros >= pairs * 0.2 && evenZeros <= pairs * 0.05)
    return 'utf-16le'
  if (evenZeros >= 4 && evenZeros >= pairs * 0.2 && oddZeros <= pairs * 0.05)
    return 'utf-16be'
  return undefined
}

/**
 * 将文件转换为 UTF-8 编码的 Blob 对象
 * @param arrayBuffer 文件原始字节
 * @param contentType 响应或 Blob 的 MIME 类型，可包含 charset 声明
 */
export function convertToUtf8Blob(arrayBuffer: ArrayBuffer, contentType = ''): Blob {
  const bytes = new Uint8Array(arrayBuffer)
  if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    return new Blob([arrayBuffer], { type: UTF8_TEXT_PLAIN })
  }
  if (bytes.length >= 2 && ((bytes[0] === 0xFF && bytes[1] === 0xFE) || (bytes[0] === 0xFE && bytes[1] === 0xFF))) {
    const encoding = bytes[0] === 0xFF ? 'utf-16le' : 'utf-16be'
    return new Blob([new TextDecoder(encoding).decode(arrayBuffer)], { type: UTF8_TEXT_PLAIN })
  }

  const charset = contentType.match(/(?:^|;)\s*charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;\s]*))/i)
  const declaredEncoding = (charset?.[1] ?? charset?.[2] ?? charset?.[3])?.trim()
  if (declaredEncoding) {
    const text = decodeStrict(arrayBuffer, declaredEncoding)
    if (text !== undefined)
      return new Blob([text], { type: UTF8_TEXT_PLAIN })
  }

  /** 必须先于 UTF-8 校验；仅含 ASCII 的 UTF-16 字节也可能通过 UTF-8 校验。 */
  const utf16Encoding = detectUtf16WithoutBom(bytes)
  if (utf16Encoding) {
    const text = decodeStrict(arrayBuffer, utf16Encoding)
    if (text !== undefined)
      return new Blob([text], { type: UTF8_TEXT_PLAIN })
  }

  try {
    utf8StrictDecoder.decode(arrayBuffer)
    return new Blob([arrayBuffer], { type: UTF8_TEXT_PLAIN })
  }
  catch {
    // 严格解码失败是预期路径，继续进行编码检测
  }

  /** TextDecoder('latin1') 实际按 Windows-1252 映射，会改写 0x80–0x9F，破坏检测输入。 */
  const binaryString = Array.from(bytes.subarray(0, 32768), byte => String.fromCharCode(byte)).join('')
  const result = jschardet.detect(binaryString)
  if (result?.encoding && result?.confidence > 0.3) {
    const encoding = result.encoding.toLowerCase()
    if (encoding !== 'utf-8' && encoding !== 'ascii') {
      const text = decodeStrict(arrayBuffer, encoding)
      if (text !== undefined)
        return new Blob([text], { type: UTF8_TEXT_PLAIN })
      appLogger.warn(`检测编码 ${encoding} 解析失败，尝试最后兜底`)
    }
  }

  const fallbackText = utf8LooseDecoder.decode(arrayBuffer)
  return new Blob([fallbackText], { type: UTF8_TEXT_PLAIN })
}
