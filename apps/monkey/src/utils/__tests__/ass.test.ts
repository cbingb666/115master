import { expect, it } from 'vitest'
import { parseAssSubtitle } from '../ass'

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
