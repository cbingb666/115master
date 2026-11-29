import { expect, it } from 'vitest'
import { normalizeAss, parseAssSubtitle } from '../ass.js'

const format = 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'

it('normalizes missing formats and short clocks without losing literal multilingual text', () => {
  const rawText = String.raw`{\c&H00FFFF&}中文,العربية,日本語,👩🏽‍🚀,é\N第二行  `
  const source = `[Events]\nDialogue: 0,0:0:1.234,0:0:4.567,Default,,0,0,0,,${rawText}`
  const normalized = normalizeAss(source)
  expect(normalized).toBe(`[Events]\n${format}\nDialogue: 0,0:00:01.234,0:00:04.567,Default,,0,0,0,,${rawText}`)
  expect(parseAssSubtitle(normalized)).toEqual(parseAssSubtitle(source))
  expect(normalizeAss(normalized)).toBe(normalized)
})

it('recovers trailing empty format columns without shifting internal empty columns', () => {
  const dialogue = 'Dialogue: 0,0:0:1,0:0:4,Default,,0,0,0,,尾逗号'
  const source = `[Events]\n${format}, ,\n${dialogue}`
  expect(parseAssSubtitle(source)).toMatchObject([{ start: 1, end: 4, text: '尾逗号' }])
  expect(normalizeAss(source)).toContain('Dialogue: 0,0:00:01.000,0:00:04.000,Default,,0,0,0,,尾逗号')
  const invalid = '[Events]\nFormat: Start, , End, Text\nDialogue: 0:0:1,,0:0:4,含糊列\nFormat: Start, End, Text\nDialogue: 0:0:5,0:0:6,后续有效'
  expect(parseAssSubtitle(invalid)).toMatchObject([{ start: 5, end: 6, text: '后续有效' }])
  expect(normalizeAss(invalid)).not.toContain('含糊列')
  expect(normalizeAss(invalid)).toContain('后续有效')
})

it('moves reordered text to the last column while retaining authored event fields and comments', () => {
  const rawText = String.raw`{\move(0,0,100,100)\t(0,500,\c&HFFFFFF&)}甲,乙\N丙`
  const source = `[Events]\nFormat: End, Text, Start, Style, Layer, Actor, MarginL, MarginR, MarginV, Effect\nDialogue: 0:0:4,${rawText},0:0:1,Signs,3,旁白,11,22,33,Banner;10;0;20\nComment: 0:0:4,注释,含逗号,0:0:1,Signs,4,作者,44,55,66,`
  const normalized = normalizeAss(source)
  expect(normalized).toBe(`[Events]\n${format}\nDialogue: 3,0:00:01.000,0:00:04.000,Signs,旁白,11,22,33,Banner;10;0;20,${rawText}\nComment: 4,0:00:01.000,0:00:04.000,Signs,作者,44,55,66,,注释,含逗号`)
  expect(parseAssSubtitle(normalized)).toEqual(parseAssSubtitle(source))
  expect(parseAssSubtitle(normalized)).toHaveLength(1)
})

it('reads SSA Marked after comma-containing text before adapting the event', () => {
  const source = '[Script Info]\nScriptType: v4.00\n[Events]\nFormat: Start, Text, Marked, End, Style\nDialogue: 0:0:1,甲,乙,Marked=1,0:0:4,Legacy'
  const normalized = normalizeAss(source)
  expect(normalized).toContain('ScriptType: v4.00+')
  expect(normalized).toContain('Dialogue: 0,0:00:01.000,0:00:04.000,Legacy,,0,0,0,,甲,乙')
  expect(parseAssSubtitle(source)).toEqual([{ start: 1, end: 4, rawText: '甲,乙', text: '甲,乙' }])
  expect(parseAssSubtitle(normalized)).toEqual(parseAssSubtitle(source))
  expect(normalizeAss(normalized)).toBe(normalized)
})

it('keeps ASS styles and attachment payload around normalized event blocks', () => {
  const prefix = '\uFEFF[Script Info]\r\nScriptType: v4.00+\r\n; 原作者说明  \r\n[V4+ Styles]\r\nFormat: Name, Fontname, Fontsize\r\nStyle: Signs,Example Sans,30  \r\n'
  const attachments = '[Fonts]\r\nfontname: example.ttf\r\n  !!FontPayload!!  \r\n[Graphics]\r\nfilename: example.png\r\n!!ImagePayload!!\r\n[Unknown]\r\nUnknown: 原值,不改  \r\n'
  const source = `${prefix}[Events]\r\nFormat: Start, End, Text\r\nDialogue: 0:0:1,0:0:4,第一块\r\n${attachments}[Events]\r\nDialogue: 2,0:0:5,0:0:6,Signs,,0,0,0,,第二块\r\n`
  const normalized = normalizeAss(source)
  expect(normalized.startsWith(prefix.replace(/\r\n/g, '\n'))).toBe(true)
  expect(normalized).toContain(attachments.replace(/\r\n/g, '\n'))
  expect(normalized.match(/Format: Layer/g)).toHaveLength(2)
  expect(parseAssSubtitle(normalized)).toEqual(parseAssSubtitle(source))
  expect(normalizeAss(normalized)).toBe(normalized)
})

it.each(['\n', '\r\n', '\r'])('emits renderer-compatible line endings for SSA using %j', (ending) => {
  const source = ['[Script Info]', 'ScriptType: v4.00', '[Events]', 'Dialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,示例对白'].join(ending)
  const normalized = normalizeAss(source)
  expect(normalized).not.toContain('\r')
  expect(normalized).toContain('\nDialogue: 0,0:00:01.000,0:00:02.000,Default,,0,0,0,,示例对白')
  expect(parseAssSubtitle(normalized)).toEqual([{ start: 1, end: 2, text: '示例对白', rawText: '示例对白' }])
})

it('retains legacy style colors, alignment and margins while adapting SSA', () => {
  const source = '[Script Info]\nScriptType: v4.00\n[V4 Styles]\nStyle: Legacy,Example Sans,30,16777215,255,65280,1122867,-1,0,1,2,3,5,11,22,33,64,1\n[Events]\nDialogue: Marked=1,0:0:1,0:0:4,Legacy,,0,0,0,,旧式样式'
  const normalized = normalizeAss(source)
  expect(normalized).toContain('[V4+ Styles]')
  expect(normalized).toContain('Style: Legacy,Example Sans,30,&H40ffffff&,&H400000ff&,&H40112233&,&H80112233&,-1,0,0,0,100,100,0,0,1,2,3,7,11,22,33,1')
  expect(normalized).toContain('Dialogue: 0,0:00:01.000,0:00:04.000,Legacy,,0,0,0,,旧式样式')
  expect(normalizeAss(normalized)).toBe(normalized)
})

it('keeps drawings, simultaneous duplicates and source order instead of rebuilding plain cues', () => {
  const drawing = String.raw`{\p1}m 0 0 l 20 20 40 0{\p0}`
  const source = `[Events]\nDialogue: 2,0:0:5,0:0:6,Default,,0,0,0,,${drawing}\nDialogue: 1,0:0:1,0:0:4,Default,,0,0,0,,同文\nDialogue: 0,0:0:1,0:0:4,Default,,0,0,0,,同文`
  const normalized = normalizeAss(source)
  expect(normalized).toBe(`[Events]\n${format}\nDialogue: 2,0:00:05.000,0:00:06.000,Default,,0,0,0,,${drawing}\nDialogue: 1,0:00:01.000,0:00:04.000,Default,,0,0,0,,同文\nDialogue: 0,0:00:01.000,0:00:04.000,Default,,0,0,0,,同文`)
  expect(parseAssSubtitle(normalized).map(cue => cue.text)).toEqual(['', '同文', '同文'])
  expect(normalizeAss(normalized)).toBe(normalized)
})
