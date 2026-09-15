import { expect, it } from 'vitest'
import { srtToVtt } from './index.ts'

it.each(['\n', '\r\n'])('preserves cue timings and multiline text with %j line endings', (newline) => {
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
