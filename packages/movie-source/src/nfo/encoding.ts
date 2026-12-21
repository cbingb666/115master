const CP437_HIGH_BYTES = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒ'
  + 'áíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐'
  + '└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀'
  + 'αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00A0'

function canDecode(bytes: Uint8Array, encoding: string) {
  try {
    new TextDecoder(encoding, { fatal: true }).decode(bytes)
    return true
  }
  catch {
    return false
  }
}

export function decodeNfoCp437(bytes: Uint8Array): string | undefined {
  if ((bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF)
    || (bytes[0] === 0xFF && bytes[1] === 0xFE)
    || (bytes[0] === 0xFE && bytes[1] === 0xFF)
    || bytes.find(byte => byte > 0x20) === 0x3C) {
    return undefined
  }

  let highBytes = 0
  let drawingBytes = 0
  let repeated = 0
  let blocks = 0
  let previous = 0
  let firstDrawing = 0
  let variedDrawing = false
  let hasDrawingRun = false
  for (const byte of bytes) {
    if (byte === 0)
      return undefined
    if (byte >= 0x80)
      highBytes++
    const drawing = byte >= 0xB0 && byte <= 0xDF
    if (drawing || byte === 0xFE) {
      drawingBytes++
      firstDrawing ||= byte
      variedDrawing ||= byte !== firstDrawing
    }
    repeated = drawing && byte === previous ? repeated + 1 : 1
    blocks = drawing && (byte <= 0xB2 || byte >= 0xDB) ? blocks + 1 : 0
    hasDrawingRun ||= repeated >= 4 || blocks >= 8
    previous = byte
  }

  // 传统字符画的高字节集中在框线和色块，常出现连续笔画或渐变。
  if (!hasDrawingRun || !variedDrawing || drawingBytes < 8 || drawingBytes < highBytes * 0.9 || canDecode(bytes, 'utf-8'))
    return undefined

  let text = ''
  for (const byte of bytes)
    text += byte < 0x80 ? String.fromCharCode(byte) : CP437_HIGH_BYTES[byte - 0x80]

  /** 偶数长度的框线也可能恰好是合法的汉字节序列。 */
  const hasFrame = (/┌─{4,}┐/u.test(text) && /└─{4,}┘/u.test(text))
    || (/╔═{4,}╗/u.test(text) && /╚═{4,}╝/u.test(text))
  if (!hasFrame && (canDecode(bytes, 'gb18030') || canDecode(bytes, 'big5')))
    return undefined

  return text
}

/** 提取 XML 声明中的 encoding 属性。 */
export function detectXmlDeclaredEncoding(bytes: Uint8Array): string | undefined {
  const prefix = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.byteLength, 512)))
  return prefix.match(/^\s*<\?xml\s[^?]*\bencoding\s*=\s*(["'])([\w.-]+)\1/i)?.[2]
}
