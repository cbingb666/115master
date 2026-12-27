import { Buffer } from 'node:buffer'
import { describe, expect, it, vi } from 'vitest'
import { convertToUtf8Blob, createSubtitleDecoder, decodeSubtitleText } from '../encoding.js'
import { subtitleEncodingFixtures } from './fixtures/subtitles/encoding.js'

const timing = '1\r\n00:00:01,000 --> 00:00:03,000\r\n'
const legacySamples = [
  {
    encoding: 'GBK',
    hex: 'd6d0cec4d7d6c4bbb2e2cad4a3bac4e3bac3a3acbbb6d3adc0b4b5bdd5e2c0efa1a3ced2c3c7d5fdd4dabcecb2e9d7d6c4bbb1e0c2ebcac7b7f1d5fdc8b7a1a3',
    text: '中文字幕测试：你好，欢迎来到这里。我们正在检查字幕编码是否正确。',
  },
  {
    encoding: 'Big5',
    hex: 'a4a4a4e5a672b9f5b4fab8d5a147a741a66ea141c577aaefa8d3a8ecb36fb8cca143a7daadcca5bfa662c0cbac64a672b9f5bd73bd58ac4fa75fa5bfbd54a143',
    text: '中文字幕測試：你好，歡迎來到這裡。我們正在檢查字幕編碼是否正確。',
  },
  {
    encoding: 'Shift-JIS',
    hex: '93fa967b8cea82cc8e9a968b83658358836782c582b7814282b182f182c982bf82cd814295b68e9a8352815b836882f08a6d944682b582c482a282dc82b78142',
    text: '日本語の字幕テストです。こんにちは。文字コードを確認しています。',
  },
  {
    encoding: 'EUC-KR',
    hex: 'c7d1b1b9beee20c0dab8b720c5d7bdbac6aec0d4b4cfb4d92e20bec8b3e7c7cfbcbcbfe42e20b9aec0da20c0cec4dab5f9c0bb20c8aec0cec7cfb0ed20c0d6bdc0b4cfb4d92e',
    text: '한국어 자막 테스트입니다. 안녕하세요. 문자 인코딩을 확인하고 있습니다.',
  },
  {
    encoding: 'Windows-1252',
    hex: '436166e92c2064e96ae02076752e20566f696ce020756e65207363e86e6520e02076e97269666965722c206ff920ea7465732d766f7573203f',
    text: 'Café, déjà vu. Voilà une scène à vérifier, où êtes-vous ?',
  },
]

function utf32Bytes(codePoints: number[], littleEndian: boolean): ArrayBuffer {
  const buffer = new ArrayBuffer((codePoints.length + 1) * 4)
  const view = new DataView(buffer)
  view.setUint32(0, 0xFEFF, littleEndian)
  codePoints.forEach((codePoint, index) => view.setUint32((index + 1) * 4, codePoint, littleEndian))
  return buffer
}

describe('字幕编码转换', () => {
  it.each(subtitleEncodingFixtures)('读取 $file 原始字幕全文，保留源字节和换行', async ({ bytes, contentType, text }) => {
    const raw = new Blob([bytes], { type: contentType })
    expect(await decodeSubtitleText(raw)).toBe(text)
    expect(new Uint8Array(await raw.arrayBuffer())).toEqual(bytes)
  })

  it('拒绝多行已被替换字符破坏的 UTF-8 字幕', async () => {
    const raw = new Blob([`${timing}损坏����\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n����\r\n`])
    await expect(decodeSubtitleText(raw)).rejects.toThrow('字幕内容已损坏，请选择其他字幕')
  })

  it('保留含单个替换字符的 UTF-8 字幕', async () => {
    const text = `${timing}中文�字幕\r\n`
    expect(await decodeSubtitleText(new Blob([text]))).toBe(text)
  })

  it('按 Windows-1252 解码欧元符号与标点，保留非映射字节', async () => {
    const raw = new Blob([new Uint8Array([0x80, 0x81, 0x93, 0x94, 0x97, 0x9F])], { type: 'text/plain; charset=windows-1252' })
    expect(await decodeSubtitleText(raw)).toBe('€\u0081“”—Ÿ')
  })

  it('按 Blob 的字符集声明解码短文本', async () => {
    const raw = new Blob([new Uint8Array([0xA4, 0xA4, 0xA4, 0xE5])], { type: 'text/plain; charset=big5' })
    expect(await decodeSubtitleText(raw)).toBe('中文')
  })

  it.each([
    `${timing}ASCII \u001B(B reset\r\n`,
    `${timing}ASCII \u001B[31mred\u001B[0m\r\n`,
    `${timing}中文 \u001B[31m正文\u001B[0m\r\n`,
    `${timing}中文 \u001B(B 正文\r\n`,
    `${timing}ASCII \u001B$X invalid escape\r\n`,
  ])('保留带控制序列的合法 UTF-8 文本 %j', async (text) => {
    expect(await decodeSubtitleText(new Blob([text]))).toBe(text)
  })

  it('解码带 ANSI 颜色的 UTF-8 字幕时无需加载探测器', async () => {
    const loadDetector = vi.fn(async () => (await import('chardet')).analyse)
    const { decodeSubtitleText } = createSubtitleDecoder({ loadDetector })
    const text = `${timing}中文 \u001B[31m正文\u001B[0m\r\n`
    expect(await decodeSubtitleText(new Blob([text]))).toBe(text)
    expect(loadDetector).not.toHaveBeenCalled()
  })

  it('需要探测时使用调用方提供的探测器', async () => {
    const loadDetector = vi.fn(async () => (await import('chardet')).analyse)
    const { decodeSubtitleText } = createSubtitleDecoder({ loadDetector })
    const sample = subtitleEncodingFixtures.find(sample => sample.file === 'big5.srt')!
    const raw = new Blob([sample.bytes])
    expect(await decodeSubtitleText(raw)).toBe(sample.text)
    expect(loadDetector).toHaveBeenCalledOnce()
  })

  it('生产环境通过 loadModule 从 CDN 按需加载 chardet，失败后重试并复用成功的请求', async () => {
    vi.stubEnv('PROD', true)
    try {
      const chardet = await import('chardet')
      const loadModule = vi.fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(chardet)
      const { decodeSubtitleText } = createSubtitleDecoder({ loadModule })

      expect(await decodeSubtitleText(new Blob(['中文']))).toBe('中文')
      expect(loadModule).not.toHaveBeenCalled()

      const { hex, text } = legacySamples[0]!
      const raw = new Blob([Uint8Array.from(Buffer.from(hex, 'hex'))])
      await expect(decodeSubtitleText(raw)).rejects.toThrow('offline')
      expect(await Promise.all([decodeSubtitleText(raw), decodeSubtitleText(raw)])).toEqual([text, text])

      expect(loadModule).toHaveBeenCalledTimes(2)
      const expectedUrl = 'https://fastly.jsdelivr.net/npm/chardet@2.2.0/+esm'
      expect(loadModule.mock.calls.map(([source]) => source)).toEqual([
        { pkgName: 'chardet', moduleUrl: expectedUrl },
        { pkgName: 'chardet', moduleUrl: `${expectedUrl}#115master-retry=1` },
      ])
    }
    finally {
      vi.unstubAllEnvs()
    }
  })

  it.each([32766, 32768, 32770])('识别首个 ISO-2022 转义位于字节 %s 的字幕', async (offset) => {
    const sample = subtitleEncodingFixtures.find(sample => sample.file === 'iso2022-jp.srt')!
    const prefix = 'A'.repeat(offset - sample.bytes.indexOf(0x1B))
    const bytes = new Uint8Array(prefix.length + sample.bytes.length)
    bytes.set(new TextEncoder().encode(prefix))
    bytes.set(sample.bytes, prefix.length)
    expect(await decodeSubtitleText(new Blob([bytes]))).toBe(prefix + sample.text)
  })

  it.each(['', 'plain ASCII\r\n', `${timing}中文、日本語、한국어、😀\r\n`])('保留 UTF-8 文本 %j', async (text) => {
    const converted = await convertToUtf8Blob(new TextEncoder().encode(text).buffer)
    expect(await converted.text()).toBe(text)
    expect(converted.type).toBe('text/plain;charset=utf-8')
  })

  it.each(['utf8', 'utf16le', 'utf16be'])('优先采用 %s BOM，不被错误的字符集声明覆盖', async (encoding) => {
    const text = `${timing}中文、日本語、😀\r\n`
    const bytes = encoding === 'utf8'
      ? Buffer.from(`\uFEFF${text}`, 'utf8')
      : Buffer.from(`\uFEFF${text}`, 'utf16le')
    if (encoding === 'utf16be')
      bytes.swap16()

    const converted = await convertToUtf8Blob(Uint8Array.from(bytes).buffer, 'text/plain; charset=windows-1252')
    expect(await converted.text()).toBe(text)
  })

  it.each([true, false])('按 UTF-32 BOM 解码多语言和补充平面字符，littleEndian=%s', async (littleEndian) => {
    const bytes = utf32Bytes([0x31, 0x0A, 0x4E2D, 0x6587, 0x1F600, 0x0A, 0x05D0, 0x05D1], littleEndian)
    const converted = await convertToUtf8Blob(bytes, 'text/plain; charset=windows-1252')
    expect(await converted.text()).toBe('1\n中文😀\nאב')
    expect(converted.type).toBe('text/plain;charset=utf-8')
  })

  it.each([true, false])('替换 UTF-32 非法码点并保留后续文字，littleEndian=%s', async (littleEndian) => {
    const bytes = utf32Bytes([0x41, 0xD800, 0x110000, 0x42], littleEndian)
    expect(await (await convertToUtf8Blob(bytes)).text()).toBe('A\uFFFD\uFFFDB')
  })

  it.each([true, false])('保留 UTF-32 合法前缀并替换残留字节，littleEndian=%s', async (littleEndian) => {
    const prefix = new Uint8Array(utf32Bytes([0x1F600], littleEndian))
    const bytes = new Uint8Array(prefix.length + 3)
    bytes.set(prefix)
    bytes.set([1, 2, 3], prefix.length)
    expect(await (await convertToUtf8Blob(bytes.buffer)).text()).toBe('😀\uFFFD')
  })

  it.each([true, false])('仅含 UTF-32 BOM 时返回空文本，littleEndian=%s', async (littleEndian) => {
    expect(await (await convertToUtf8Blob(utf32Bytes([], littleEndian))).text()).toBe('')
  })

  it.each(['utf16le', 'utf16be'])('识别无 BOM 的 %s 字幕，包括仅含 ASCII 的正文', async (encoding) => {
    for (const text of [`${timing}中文、日本語、😀\r\n`, `${timing}Hello!\r\n`]) {
      const bytes = Buffer.from(text, 'utf16le')
      if (encoding === 'utf16be')
        bytes.swap16()
      expect(await (await convertToUtf8Blob(Uint8Array.from(bytes).buffer)).text()).toBe(text)
    }
  })

  it.each(legacySamples)('自动识别 $encoding 字幕，保留原有换行', async ({ hex, text }) => {
    const bytes = new Uint8Array([
      ...new TextEncoder().encode(timing),
      ...Buffer.from(hex, 'hex'),
      0x0D,
      0x0A,
    ])
    expect(await (await convertToUtf8Blob(bytes.buffer)).text()).toBe(`${timing}${text}\r\n`)
  })

  it('自动识别 GB18030 字幕中的四字节字符', async () => {
    const { hex, text } = legacySamples[0]!
    const bytes = Uint8Array.from(Buffer.from(`${hex}9439fc36`, 'hex'))
    expect(await (await convertToUtf8Blob(bytes.buffer)).text()).toBe(`${text}😀`)
  })

  it.each([
    { hex: 'd6d0cec4', contentType: 'text/plain; charset=gbk', text: '中文' },
    { hex: 'a4a4a4e5', contentType: 'TEXT/PLAIN; Charset = "Big5"; name=subtitle.srt', text: '中文' },
    { hex: 'c3a9', contentType: 'text/plain; charset=\'windows-1252\'', text: 'Ã©' },
    { hex: '9439fc36', contentType: 'text/plain; charset=gb18030', text: '😀' },
  ])('采用字符集声明解码短文本：$contentType', async ({ hex, contentType, text }) => {
    expect(await (await convertToUtf8Blob(Uint8Array.from(Buffer.from(hex, 'hex')).buffer, contentType)).text()).toBe(text)
  })

  it.each(['text/plain; charset=not-an-encoding', 'text/plain; charset=""', 'text/plain'])('忽略无效或缺失的字符集声明：%s', async (contentType) => {
    const text = `${timing}中文、日本語、😀`
    expect(await (await convertToUtf8Blob(new TextEncoder().encode(text).buffer, contentType)).text()).toBe(text)
  })

  it('声明的编码无法完整解码时，仍尝试自动识别', async () => {
    const { hex, text } = legacySamples[0]!
    const bytes = Uint8Array.from(Buffer.from(hex, 'hex'))
    expect(await (await convertToUtf8Blob(bytes.buffer, 'text/plain; charset=utf-8')).text()).toBe(text)
  })

  it('不将包含孤立 NUL 的 UTF-8 文本误判为 UTF-16', async () => {
    const text = `${timing}你好\u0000，世界😀`
    expect(await (await convertToUtf8Blob(new TextEncoder().encode(text).buffer)).text()).toBe(text)
  })
})
