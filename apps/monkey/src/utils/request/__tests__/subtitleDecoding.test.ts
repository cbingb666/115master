import type { GmResponseEvent, GmXmlhttpRequestOption } from 'vite-plugin-monkey/dist/client'
import { Buffer } from 'node:buffer'
import { subtitleSource } from '@115master/subtitle-source'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { parseSubtitlePreview } from '@/components/SubtitlePreview/parseSubtitlePreview'
import { useSubtitlePreviewContent } from '@/components/SubtitlePreview/useSubtitlePreviewContent'
import { decodeSubtitleText } from '@/utils/encoding'
import { GMRequest } from '../gmRequest'

const mocks = vi.hoisted(() => ({
  request: vi.fn<(options: GmXmlhttpRequestOption<'text' | 'arraybuffer'>) => { abort: () => void }>(),
}))

vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_info: { userAgentData: { brands: [] } },
  GM_xmlhttpRequest: mocks.request,
}))

function ssa(font: string, first: string, second: string) {
  return [
    '[Script Info]',
    'Title: Synthetic transport sample',
    'ScriptType: v4.00',
    'PlayResX: 640',
    'PlayResY: 360',
    '[V4 Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, TertiaryColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, AlphaLevel, Encoding',
    `Style: Default,${font},24,16777215,16777215,16777215,0,0,0,1,1,0,2,10,10,10,0,134`,
    '[Events]',
    'Format: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    `Dialogue: Marked=0,0:00:01.00,0:00:03.00,Default,,0,0,0,,${first}\\NSynthetic dialogue one.`,
    `Dialogue: Marked=0,0:00:04.00,0:00:06.00,Default,,0,0,0,,${second}\\NSynthetic dialogue two.`,
    '',
  ].join('\r\n')
}

const first = '中文字幕测试：你好，欢迎来到这里。我们正在检查字幕编码是否正确。'
const second = '明天一起去公园散步，记得带上雨伞。'
const gbkBytes = Uint8Array.from(Buffer.from(ssa(
  Buffer.from('b2e2cad4d7d6cce5', 'hex').toString('latin1'),
  Buffer.from('d6d0cec4d7d6c4bbb2e2cad4a3bac4e3bac3a3acbbb6d3adc0b4b5bdd5e2c0efa1a3ced2c3c7d5fdd4dabcecb2e9d7d6c4bbb1e0c2ebcac7b7f1d5fdc8b7a1a3', 'hex').toString('latin1'),
  Buffer.from('c3f7ccecd2bbc6f0c8a5b9abd4b0c9a2b2bda3acbcc7b5c3b4f8c9cfd3eac9a1a1a3', 'hex').toString('latin1'),
), 'latin1'))

describe('字幕请求到预览的解码链路', () => {
  it.each([
    { name: '无字符集声明的 GB18030 二进制响应', contentType: 'application/octet-stream', bytes: gbkBytes, text: ssa('测试字体', first, second), first },
    { name: '无字符集声明的 GB18030 文本响应', contentType: 'text/plain', bytes: gbkBytes, text: ssa('测试字体', first, second), first },
    { name: '原本含替代字符的合法 UTF-8 响应', contentType: 'application/octet-stream', bytes: new TextEncoder().encode(ssa('测试字体', `${first}\uFFFD`, second)), text: ssa('测试字体', `${first}\uFFFD`, second), first: `${first}\uFFFD` },
  ])('$name 保留下载字节，预览与公共解码结果一致', async ({ contentType, bytes, text, first }) => {
    const downloadUrl = 'https://example.com/synthetic.ssa'
    mocks.request.mockImplementation((options) => {
      const search = new URL(options.url).pathname === '/oracle/subtitle'
      const response = search
        ? JSON.stringify({
            code: 0,
            result: 'ok',
            data: [{ gcid: 'synthetic-gcid', cid: 'synthetic-cid', url: downloadUrl, name: 'synthetic.ssa', ext: 'ssa', extra_name: '', score: 0 }],
          })
        : options.responseType === 'arraybuffer'
          ? Uint8Array.from(bytes).buffer
          : new TextDecoder().decode(bytes)
      const event: GmResponseEvent<'text' | 'arraybuffer'> = {
        response,
        responseHeaders: `Content-Type: ${search ? 'application/json' : contentType}\r\n`,
        responseText: typeof response === 'string' ? response : '',
        responseXML: null,
        status: 200,
        statusText: 'OK',
        readyState: 4,
        finalUrl: options.url,
        context: undefined,
      }
      options.onload?.call(event, event)
      return { abort: () => {} }
    })

    const client = new subtitleSource.Thunder({ request: new GMRequest() })
    const results = await client.fetchSubtitle('synthetic-video')
    expect(results).toHaveLength(1)
    const subtitle = results[0]!
    expect(subtitle.raw.type).toBe(contentType)
    expect(new Uint8Array(await subtitle.raw.arrayBuffer())).toEqual(bytes)

    const scope = effectScope()
    const item = shallowRef({ id: subtitle.id, label: subtitle.title, format: subtitle.format })
    const preview = scope.run(() => useSubtitlePreviewContent(item, () => async () => subtitle.raw))!
    try {
      await vi.waitFor(() => expect(preview.loading.value).toBe(false))
      expect(preview.error.value).toBeUndefined()
      expect(preview.text.value).toBe(text)
      expect(new Uint8Array(await preview.blob.value!.arrayBuffer())).toEqual(bytes)
      expect(await decodeSubtitleText(subtitle.raw)).toBe(preview.text.value)
      expect(parseSubtitlePreview(preview.text.value, subtitle.format).map(cue => cue.text)).toEqual([
        `${first}\nSynthetic dialogue one.`,
        `${second}\nSynthetic dialogue two.`,
      ])
    }
    finally {
      scope.stop()
    }
  })
})
