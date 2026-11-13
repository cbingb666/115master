import { expect, it } from 'vitest'
import { srtToVtt } from './index.ts'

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

  expect(srtToVtt(srt)).toBe([
    'WEBVTT',
    '',
    '00:00:13.250 --> 00:00:15.660',
    '第一行字幕',
    '第二行字幕',
    '',
    '00:00:16.960 --> 00:00:19.710',
    '下一条字幕',
    '',
    '',
  ].join('\n'))
})

it.each([
  '  0:00:01,250 --> 0:00:04,000  ',
  '\t00:00:01.250\t-->\t00:00:04.000\t',
])('normalizes readable SRT timing whitespace and hours in %j', (timing) => {
  expect(srtToVtt(`\uFEFF1\n${timing}\n示例字幕\n\n2\n00:00:05,000 --> 00:00:06,000\n后续字幕`)).toBe(
    'WEBVTT\n\n00:00:01.250 --> 00:00:04.000\n示例字幕\n\n00:00:05.000 --> 00:00:06.000\n后续字幕\n\n',
  )
})

it('escapes arrows in SRT dialogue so they cannot terminate a WebVTT cue', () => {
  expect(srtToVtt('1\n00:00:01,000 --> 00:00:04,000\n10:30 --> 11:00\n后续台词')).toBe(
    'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n10:30 --&gt; 11:00\n后续台词\n\n',
  )
})

it('srtToVtt', () => {
  expect(srtToVtt(`1
00:00:01,000 --> 00:00:04,000
Hello world`)).toBe(`WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHello world\n\n`)

  expect(srtToVtt(`not-a-timecode
00:00:01,000 --> 00:00:04,000
Hello world`)).toBe(`WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nHello world\n\n`)

  expect(srtToVtt(`1
No timecode here
Hello world`)).toBe(`WEBVTT\n\n`)
})
