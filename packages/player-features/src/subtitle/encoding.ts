import type { CdnModuleLoaderFn } from '@115master/shared/cdn'
import type { analyse as Analyse } from 'chardet'
import { createCdnModuleLoader, npmCdnUrl } from '@115master/shared/cdn'
import { dependencies } from '../../package.json' with { type: 'json' }

export interface SubtitleDecoderOptions {
  readonly loadDetector?: () => Promise<typeof Analyse>
  readonly loadModule?: CdnModuleLoaderFn
}

export class DamagedSubtitleError extends Error {
  constructor() {
    super('字幕内容已损坏，请选择其他字幕')
  }
}

const chardetPackage = 'chardet'
const chardetModuleUrl = npmCdnUrl({
  pkg: chardetPackage,
  version: dependencies[chardetPackage],
  path: '+esm',
})

const utf8StrictDecoder = new TextDecoder('utf-8', { fatal: true })
const utf8LooseDecoder = new TextDecoder('utf-8', { fatal: false })
const UTF8_TEXT_PLAIN = 'text/plain;charset=utf-8'
const ESCAPE_BYTE = 0x1B
const ANSI_CSI_INTRODUCER = 0x5B

/** 部分 Node 24 版本把 Windows-1252 的标点按 Latin-1 解码，留下 C1 控制字符。 */
const windows1252C1 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ'

function decodeStrict(arrayBuffer: ArrayBuffer, encoding: string): string | undefined {
  try {
    const decoder = new TextDecoder(encoding, { fatal: true })
    const text = decoder.decode(arrayBuffer)
    if (decoder.encoding === 'windows-1252')
      return text.replace(/[\u0080-\u009F]/g, char => windows1252C1[char.charCodeAt(0) - 0x80])
    return text
  }
  catch {
    return undefined
  }
}

function decodeUtf32(arrayBuffer: ArrayBuffer, littleEndian: boolean): string {
  const view = new DataView(arrayBuffer)
  const characters: string[] = []
  let offset = 4
  for (; offset + 4 <= view.byteLength; offset += 4) {
    const codePoint = view.getUint32(offset, littleEndian)
    characters.push(codePoint > 0x10FFFF || (codePoint >= 0xD800 && codePoint <= 0xDFFF)
      ? '\uFFFD'
      : String.fromCodePoint(codePoint))
  }
  if (offset < view.byteLength)
    characters.push('\uFFFD')
  return characters.join('')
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

function isNodeProdEnv(): boolean {
  const runtimeProcess = Reflect.get(globalThis, 'process') as { env?: Record<string, string | undefined> } | undefined
  return runtimeProcess?.env?.PROD === 'true'
}

function createDefaultDetectorLoader(loadModule?: CdnModuleLoaderFn): () => Promise<typeof Analyse> {
  const isProd = import.meta.env ? import.meta.env.PROD : isNodeProdEnv()
  const loadChardet = createCdnModuleLoader<{ analyse: typeof Analyse }>({
    pkgName: chardetPackage,
    moduleUrl: chardetModuleUrl,
    local: isProd ? undefined : () => import('chardet'),
    load: loadModule,
  })
  return async () => (await loadChardet()).analyse
}

export function createSubtitleDecoder({
  loadDetector,
  loadModule,
}: SubtitleDecoderOptions = {}) {
  const resolveDetector = loadDetector ?? createDefaultDetectorLoader(loadModule)
  /**
   * 将文件转换为 UTF-8 编码的 Blob 对象
   * @param arrayBuffer 文件原始字节
   * @param contentType 响应或 Blob 的 MIME 类型，可包含 charset 声明
   */
  async function convertToUtf8Blob(arrayBuffer: ArrayBuffer, contentType = ''): Promise<Blob> {
    const bytes = new Uint8Array(arrayBuffer)
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return new Blob([arrayBuffer], { type: UTF8_TEXT_PLAIN })
    }
    if (bytes.length >= 4) {
      if (bytes[0] === 0xFF && bytes[1] === 0xFE && bytes[2] === 0 && bytes[3] === 0)
        return new Blob([decodeUtf32(arrayBuffer, true)], { type: UTF8_TEXT_PLAIN })
      if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xFE && bytes[3] === 0xFF)
        return new Blob([decodeUtf32(arrayBuffer, false)], { type: UTF8_TEXT_PLAIN })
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

    const hasEncodingEscape = bytes.some((byte, index) => byte === ESCAPE_BYTE && bytes[index + 1] !== ANSI_CSI_INTRODUCER)
    const escapeCandidates = hasEncodingEscape ? (await resolveDetector())(bytes) : undefined
    for (const candidate of escapeCandidates ?? []) {
      if (!candidate.name.startsWith('ISO-2022-'))
        continue
      const text = decodeStrict(arrayBuffer, candidate.name)
      if (text !== undefined && /\P{ASCII}/u.test(text))
        return new Blob([text], { type: UTF8_TEXT_PLAIN })
    }

    try {
      utf8StrictDecoder.decode(arrayBuffer)
      return new Blob([arrayBuffer], { type: UTF8_TEXT_PLAIN })
    }
    catch {
      // 严格解码失败是预期路径，继续进行编码检测
    }

    const candidates = (escapeCandidates ?? (await resolveDetector())(bytes.subarray(0, 32768)))
      .flatMap(({ name, confidence }) => {
        const encoding = name.toLowerCase()
        const candidate = { encoding, confidence, derived: false }
        /** 探测器仅用 C1 字节区分希伯来编码，无 C1 的 Windows-1255 元音也会被标为 ISO-8859-8。 */
        return encoding === 'iso-8859-8'
          ? [candidate, { encoding: 'windows-1255', confidence, derived: true }]
          : [candidate]
      })
      .sort((a, b) => b.confidence - a.confidence || Number(a.derived) - Number(b.derived))

    for (const candidate of candidates) {
      if (candidate.encoding === 'utf-8' || candidate.encoding === 'ascii')
        continue
      const text = decodeStrict(arrayBuffer, candidate.encoding)
      if (text !== undefined)
        return new Blob([text], { type: UTF8_TEXT_PLAIN })
    }

    const fallbackText = utf8LooseDecoder.decode(arrayBuffer)
    return new Blob([fallbackText], { type: UTF8_TEXT_PLAIN })
  }

  async function decodeSubtitleText(raw: Blob): Promise<string> {
    const bytes = await raw.arrayBuffer()
    const utf8 = await convertToUtf8Blob(bytes, raw.type)
    const text = await utf8.text()
    const damagedLines = text.matchAll(/\uFFFD{4}[^\r\n]*/g)
    if (!damagedLines.next().done && !damagedLines.next().done)
      throw new DamagedSubtitleError()
    return text
  }
  return { convertToUtf8Blob, decodeSubtitleText }
}

export const { convertToUtf8Blob, decodeSubtitleText } = createSubtitleDecoder()
