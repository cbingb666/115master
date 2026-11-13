import { expect, it } from 'vitest'
import { parseSrt } from './index.ts'

it.each(['\n', '\r\n', '\r'])('preserves cue timings and multiline text with %j line endings', (newline) => {
  const srt = [
    '1',
    '00:00:13,250 --> 00:00:15,660',
    '第一行字幕',
    '第二行字幕',
    '',
    '2',
    '00:00:16,960 --> 00:00:19,710',
    '下一条字幕',
    '',
  ].join(newline)

  expect(parseSrt(srt)).toEqual([
    { start: 13.25, end: 15.66, text: '第一行字幕\n第二行字幕' },
    { start: 16.96, end: 19.71, text: '下一条字幕' },
  ])
})

it.each([
  '  0:00:01,250 --> 0:00:04,000  ',
  '\t00:00:01.250\t-->\t00:00:04.000\t',
])('normalizes readable SRT timing whitespace and hours in %j', (timing) => {
  expect(parseSrt(`\uFEFF1\n${timing}\n示例字幕\n\n2\n00:00:05,000 --> 00:00:06,000\n后续字幕`)).toEqual([
    { start: 1.25, end: 4, text: '示例字幕' },
    { start: 5, end: 6, text: '后续字幕' },
  ])
})

it('preserves arrows, internal blank lines, tags and Unicode in SRT dialogue', () => {
  const text = '10:30 --> 11:00\nA -> B\n\n<i>العَرَبِيَّة</i>\u200F\nമലയാളം 👩‍👩‍👧‍👦 e\u0301'
  expect(parseSrt(`1\n00:00:01,000 --> 00:00:04,000\n${text}\n\n2\n00:00:05,000 --> 00:00:06,000\n后续台词`)).toEqual([
    { start: 1, end: 4, text },
    { start: 5, end: 6, text: '后续台词' },
  ])
})

it.each(['1', 'not-a-timecode', ''])('reads cues after %j and ignores content without timings', (prefix) => {
  expect(parseSrt(`${prefix}\n00:00:01,000 --> 00:00:04,000\nHello world`)).toEqual([
    { start: 1, end: 4, text: 'Hello world' },
  ])
  expect(parseSrt('1\nNo timecode here\nHello world')).toEqual([])
})

it('recovers missing separators and extra blank lines around cue numbers', () => {
  const source = '\n1\n\n00:00:01,000 --> 00:00:02,000\n\nA\n2\n\n00:00:03,000 --> 00:00:04,000\nB\n\n\n9\n\n\n00:00:05,000 --> 00:00:06,000\nC\n00:00:07,000 --> 00:00:08,000\nD'
  expect(parseSrt(source)).toEqual([
    { start: 1, end: 2, text: 'A' },
    { start: 3, end: 4, text: 'B' },
    { start: 5, end: 6, text: 'C' },
    { start: 7, end: 8, text: 'D' },
  ])
})

it('keeps numeric dialogue before cues without numbers', () => {
  const source = '1\n00:00:01,000 --> 00:00:02,000\n2\n\n00:00:03,000 --> 00:00:04,000\n答案是\n42\n00:00:05,000 --> 00:00:06,000\n1999\n43'
  expect(parseSrt(source)).toEqual([
    { start: 1, end: 2, text: '2' },
    { start: 3, end: 4, text: '答案是\n42' },
    { start: 5, end: 6, text: '1999\n43' },
  ])
})

it('keeps numeric dialogue before a separated numbered cue', () => {
  expect(parseSrt('1\n00:00:01,000 --> 00:00:02,000\n42\n\n2\n00:00:03,000 --> 00:00:04,000\n1999\n43')).toEqual([
    { start: 1, end: 2, text: '42' },
    { start: 3, end: 4, text: '1999\n43' },
  ])
})

it.each([
  '00:00:04,000 --> 00:00:03,000',
  '00:00:03,000 --> 00:00:03,000',
  '00:60:03,000 --> 00:60:04,000',
  '00:00:63,000 --> 00:00:64,000',
  '-1:00:03,000 --> 00:00:04,000',
  'NaN:00:03,000 --> 00:00:04,000',
  'Infinity:00:03,000 --> Infinity:00:04,000',
  `${'9'.repeat(400)}:00:03,000 --> ${'9'.repeat(400)}:00:04,000`,
  '00:00:03,000 --> 00:00:04werwer,000',
  '00:00:03:24 --> 00:00:04:24',
])('isolates broken cue %j and recovers the next cue', (timing) => {
  expect(parseSrt(`1\n00:00:01,000 --> 00:00:02,000\n前句\n${timing}\n损坏字幕\n3\n00:00:05,000 --> 00:00:06,000\n后句`)).toEqual([
    { start: 1, end: 2, text: '前句' },
    { start: 5, end: 6, text: '后句' },
  ])
})

it('rejects a partly damaged timing with a cue number without attaching its body to the previous cue', () => {
  expect(parseSrt('1\n00:00:01,000 --> 00:00:02,000\n前句\n\n2\n00:00:03,000 --> damaged\n损坏字幕\n\n3\n00:00:05,000 --> 00:00:06,000\n后句')).toEqual([
    { start: 1, end: 2, text: '前句' },
    { start: 5, end: 6, text: '后句' },
  ])
})

it.each([
  '0:0:1,5 --> 0:0:2,25',
  '00:00:01.5 -> 00:00:02.25',
  '00:01,500 --> 00:02,250',
  '00:00:01:500 --> 00:00:02:250',
  '00:00:01;500 --> 00:00:02;250',
  '00.00.01,500 --> 00.00.02,250',
  '00:00:01،500 --> 00:00:02،250',
  '\u200B00:00:01,500 --> 00:00:02,250\uFEFF',
  '00:00:01,500 --> 00:00:02,250X1:100 X2:200 Y1:10 Y2:20',
])('recovers interpretable timestamps %j without guessing a frame rate', (timing) => {
  expect(parseSrt(`${timing}\n字幕`)).toEqual([{ start: 1.5, end: 2.25, text: '字幕' }])
})

it('reads complete clocks without fractions and omits empty cues', () => {
  expect(parseSrt('00:00:01 --> 00:00:02\n\n00:00:03 --> 00:00:04\n字幕')).toEqual([
    { start: 3, end: 4, text: '字幕' },
  ])
})

it('recovers timing lines with whitespace inside the arrow without merging cues', () => {
  expect(parseSrt('1\n00:00:01,000 --> 00:00:02,000\n前句\n\n2\n00:00:03,000 -- > 00:00:04,000\n中句\n\n3\n00:00:05,000 --> 00:00:06,000\n后句')).toEqual([
    { start: 1, end: 2, text: '前句' },
    { start: 3, end: 4, text: '中句' },
    { start: 5, end: 6, text: '后句' },
  ])
})

it('preserves long internal whitespace in dialogue', () => {
  const text = `甲${' '.repeat(32000)}乙`
  expect(parseSrt(`00:00:01,000 --> 00:00:02,000\n${text}`)).toEqual([{ start: 1, end: 2, text }])
})
