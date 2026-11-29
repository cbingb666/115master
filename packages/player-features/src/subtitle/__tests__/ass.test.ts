import { expect, it } from 'vitest'
import { parseAssSubtitle } from '../ass.js'

function script(text: string, extra = '') {
  return `[Script Info]\nScriptType: v4.00+\n${extra}\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${text}`
}
const event = (text: string, start = '0:00:01.25', end = '0:00:04.00') => `Dialogue: 0,${start},${end},Default,,0,0,0,,${text}`

it('extracts dialogue timing, commas and literal text while removing authored styling', () => {
  const cues = parseAssSubtitle(script(event(String.raw`{\c&H00FFFF&}你好,朋友\N<字幕> &amp;\h结束`)))
  expect(cues).toMatchObject([{ start: 1.25, end: 4, text: '你好,朋友\n<字幕> &amp;\u00A0结束' }])
})

it('keeps drawing state across override blocks and ignores animated tags', () => {
  const cues = parseAssSubtitle(script(event(String.raw`前{\p1}m 0 0{\c&HFFFFFF&}l 20 20{\p0}后{\t(0,500,\p1)}文{\p1}m 1 1{\r}字`)))
  expect(cues[0]?.text).toBe('前后文字')
  expect(parseAssSubtitle(script(event(String.raw`{\p1}m 0 0 l 20 20`)))[0]?.text).toBe('')
})

it('applies wrapping overrides to the whole event and respects script soft line breaks', () => {
  expect(parseAssSubtitle(script(event(String.raw`甲\n乙{\q2}\n丙{\r}\n丁`), 'WrapStyle: 0'))[0]?.text).toBe('甲\n乙\n丙\n丁')
  expect(parseAssSubtitle(script(event(String.raw`甲\n乙`), 'WrapStyle: 2'))[0]?.text).toBe('甲\n乙')
})

it('reads legacy SSA without event format and skips comments and invalid timing', () => {
  const text = `[Script Info]\nScriptType: V4.00\n[Events]\n${event('SSA', '0:00:25.87', '0:00:27.41').replace('Dialogue: 0,', 'Dialogue: Marked=0,')}\nComment: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,注释\n${event('无效', '0:70:00.00')}\n${event('倒置', '0:00:05.00')}`
  expect(parseAssSubtitle(text)).toMatchObject([{ start: 25.87, end: 27.41, text: 'SSA' }])
})

it('honors event column order and preserves distinct simultaneous and repeated dialogue', () => {
  const text = '[Events]\nFormat: End, Start, Text\nDialogue: 0:00:04.00,0:00:01.00,甲,乙\nDialogue: 0:00:04.00,0:00:01.00,另一位说话者\nDialogue: 0:00:05.00,0:00:04.00,甲,乙'
  expect(parseAssSubtitle(text).map(({ start, end, text }) => ({ start, end, text }))).toEqual([
    { start: 1, end: 4, text: '甲,乙' },
    { start: 1, end: 4, text: '另一位说话者' },
    { start: 4, end: 5, text: '甲,乙' },
  ])
})

it('recovers standard dialogue without an event format and rejects incomplete fields', () => {
  const text = `[Events]\n${event('甲,乙')}\nDialogue: 0,0:00:01.00,0:00:04.00,字段不足\n${event(String.raw`{\p1}m 0 0 l 20 20`, '0:00:05.00', '0:00:06.00')}`
  expect(parseAssSubtitle(text)).toEqual([
    { start: 1.25, end: 4, text: '甲,乙', rawText: '甲,乙' },
    { start: 5, end: 6, text: '', rawText: String.raw`{\p1}m 0 0 l 20 20` },
  ])
})

it.each([
  { start: '0:0:1', end: '0:0:4', startSeconds: 1, endSeconds: 4 },
  { start: '0:0:1.2', end: '0:0:4.56', startSeconds: 1.2, endSeconds: 4.56 },
  { start: '0:00:01.234', end: '0:00:04.567', startSeconds: 1.234, endSeconds: 4.567 },
])('recovers abbreviated ASS times $start and $end', ({ start, end, startSeconds, endSeconds }) => {
  expect(parseAssSubtitle(script(event('示例对白', start, end)))).toEqual([
    { start: startSeconds, end: endSeconds, text: '示例对白', rawText: '示例对白' },
  ])
})

it('keeps commas inside a reordered text column without including trailing fields', () => {
  const text = '[Events]\nFormat: End, Text, Start, Style\nDialogue: 0:00:04.00,甲,乙,0:00:01.00,Default'
  expect(parseAssSubtitle(text)).toEqual([{ start: 1, end: 4, text: '甲,乙', rawText: '甲,乙' }])
})

it('retains the last declared layout after a malformed format and accepts a later valid one', () => {
  const text = '[Events]\nFormat: End, Start, Text\nDialogue: 0:00:04.00,0:00:01.00,第一句\nFormat: End, Text\nDialogue: 0:00:06.00,0:00:05.00,第二句\nFormat: Text, End, Start\nDialogue: 第三句,含逗号,0:00:08.00,0:00:07.00'
  expect(parseAssSubtitle(text).map(({ start, end, text }) => ({ start, end, text }))).toEqual([
    { start: 1, end: 4, text: '第一句' },
    { start: 5, end: 6, text: '第二句' },
    { start: 7, end: 8, text: '第三句,含逗号' },
  ])
})

it('recovers complete standard events after a damaged declaration and accepts a later layout', () => {
  const text = `[Events]\nFormat: Layer, Start, Text\n${event('字段含义不明')}\nFormat: Start, End, Text\nDialogue: 0:00:05,0:00:06,后续对白`
  expect(parseAssSubtitle(text)).toEqual([
    { start: 1.25, end: 4, text: '字段含义不明', rawText: '字段含义不明' },
    { start: 5, end: 6, text: '后续对白', rawText: '后续对白' },
  ])
})

it('skips damaged times and resumes at a later valid dialogue', () => {
  const hours = '9'.repeat(310)
  const text = script([
    event('负时间', '-1:00:00', '0:00:04'),
    event('越界分钟', '0:60:00', '0:61:00'),
    event('越界秒', '0:00:60', '0:01:01'),
    event('倒置时间', '0:00:05', '0:00:04'),
    event('无限时间', `${hours}:00:00`, `${hours}:00:01`),
    event('后续对白', '0:00:07', '0:00:08'),
  ].join('\n'))
  expect(parseAssSubtitle(text)).toEqual([{ start: 7, end: 8, text: '后续对白', rawText: '后续对白' }])
})
