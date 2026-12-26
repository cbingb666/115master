import { describe, expect, it } from 'vitest'
import { parseSubtitlePreview, parseSubtitleTimeline } from '../parseSubtitlePreview.js'
import { assTimeline, ssaTimeline } from './fixtures/ass.js'

it('recognizes repeated horizontal danmaku while preserving positioned and animated dialogue', () => {
  const text = [
    '[Script Info]',
    'PlayResX: 640',
    '[Events]',
    'Format: Layer, Start, End, Style, Text',
    'Dialogue: 2,0:00:01.00,0:00:08.00,Overlay,{\\move(720,24,-80,24)}滚动一',
    'Dialogue: 2,0:00:02.00,0:00:08.00,Overlay,{\\move(-80,48,720,48)}滚动二',
    'Dialogue: 2,0:00:03.00,0:00:08.00,Overlay,{\\move(720,72,-80,72)}滚动三',
    'Dialogue: 2,0:00:04.00,0:00:08.00,Overlay,{\\move(-80,96,720,96)}滚动四',
    'Dialogue: 2,0:00:02.00,0:00:06.00,Overlay,{\\pos(320,60)}固定对白',
    'Dialogue: 2,0:00:02.00,0:00:06.00,Overlay,{\\move(90,180,200,180)}短距移动对白',
    'Dialogue: 0,0:00:02.00,0:00:06.00,Default,{\\move(720,250,-80,250)}独立动画',
    'Dialogue: 2,0:00:02.00,0:00:06.00,Overlay,{\\move(720,240,-80,240)}双语\\NDialogue',
  ].join('\n')

  const { cues, hasDanmaku } = parseSubtitleTimeline(text, 'ass')
  expect(hasDanmaku).toBe(true)
  expect(cues.map(cue => cue.text)).toEqual(['固定对白', '短距移动对白', '独立动画', '双语\nDialogue'])
  expect(parseSubtitlePreview(text, 'ass')).toHaveLength(8)
})

describe('parseSubtitlePreview', () => {
  it.each(['srt', 'vtt'])('preserves literal brackets and comparisons in %s dialogue', (format) => {
    const timing = format === 'srt' ? '00:00:01,000 --> 00:00:02,000' : '00:00:01.000 --> 00:00:02.000'
    expect(parseSubtitlePreview(`${timing}\n<心声> 2<3,5>1 <b>正文</b>`, format)[0]?.text).toBe('<心声> 2<3,5>1 正文')
  })

  it('preserves arrow text inside SRT dialogue and keeps later cues', () => {
    const source = '1\n00:00:01,000 --> 00:00:04,000\n10:30 --> 11:00\n保留这一行\n\n2\n00:00:05,000 --> 00:00:06,000\n下一句'
    expect(parseSubtitlePreview(source, 'srt').map(cue => cue.text)).toEqual(['10:30 --> 11:00\n保留这一行', '下一句'])
  })

  it('reads SRT timings and multiline text with a BOM and CRLF line endings', () => {
    const text = [
      '\uFEFF1',
      '00:01:08,500 --> 00:01:11,200',
      '你还记得吗？',
      'Do you remember?',
      '',
      '00:01:12,040 --> 00:01:14,600',
      '下一条台词',
      '',
    ].join('\r\n')

    expect(parseSubtitlePreview(text, 'SRT')).toEqual([
      { start: '00:01:08.500', startSeconds: 68.5, end: '00:01:11.200', endSeconds: 71.2, text: '你还记得吗？\nDo you remember?' },
      { start: '00:01:12.040', startSeconds: 72.04, end: '00:01:14.600', endSeconds: 74.6, text: '下一条台词' },
    ])
  })

  it('reads VTT cue identifiers and settings while ignoring header and metadata blocks', () => {
    const text = [
      'WEBVTT 示例',
      'Language: zh-CN',
      '',
      'NOTE 这一段是注释',
      '00:00:01.000 --> 00:00:02.000',
      '不是台词',
      '',
      'STYLE',
      '::cue { color: red; }',
      '',
      'REGION',
      'id:bottom',
      '',
      'intro',
      '01:08.500 --> 01:11.200 align:start position:10%',
      '<v Speaker><c.voice>第一行</c>',
      '第二行',
      '',
    ].join('\n')

    expect(parseSubtitlePreview(text, 'vtt')).toEqual([
      { start: '01:08.500', startSeconds: 68.5, end: '01:11.200', endSeconds: 71.2, text: '第一行\n第二行' },
    ])
  })

  it.each([
    { start: '01:02:03.045', end: '01:02:04.000', startSeconds: 3723.045, endSeconds: 3724 },
    { start: '02:03.045', end: '02:04.000', startSeconds: 123.045, endSeconds: 124 },
    { start: '00:00.001', end: '00:01.000', startSeconds: 0.001, endSeconds: 1 },
  ])('exposes the exact seek time for VTT cue $start', ({ start, end, startSeconds, endSeconds }) => {
    const text = `WEBVTT\n\n${start} --> ${end}\n台词`

    expect(parseSubtitlePreview(text, 'vtt')).toEqual([
      { start, startSeconds, end, endSeconds, text: '台词' },
    ])
  })

  it('returns plain text with subtitle tags removed and common entities decoded', () => {
    const text = [
      'WEBVTT',
      '',
      '00:00:01.000 --> 00:00:04.000',
      '<b>你好</b><br />&quot;A &amp; B&quot; &lt;3 &gt; 1 &apos;字幕&apos;&nbsp;&#33;&#x1F30A;',
      '<00:00:02.000><i>下一行</i>&lrm;&rlm;',
    ].join('\n')

    expect(parseSubtitlePreview(text, 'vtt')).toEqual([
      { start: '00:00:01.000', startSeconds: 1, end: '00:00:04.000', endSeconds: 4, text: '你好\n"A & B" <3 > 1 \'字幕\'\u00A0!🌊\n下一行\u200E\u200F' },
    ])
  })

  it('leaves escaped markup and invalid entities as text without interpreting HTML', () => {
    const text = [
      '00:00:01.000 --> 00:00:04.000',
      '&lt;img src=x onerror=alert(1)&gt; &unknown; &#x110000; &#55296;',
    ].join('\n')

    expect(parseSubtitlePreview(text, 'vtt')[0]?.text).toBe('<img src=x onerror=alert(1)> &unknown; &#x110000; &#55296;')
  })

  it('preserves unmatched less-than signs before valid subtitle tags', () => {
    const text = '00:00:01.000 --> 00:00:02.000\n2 < 3，<b>这也是台词</b>'

    expect(parseSubtitlePreview(text, 'vtt')[0]?.text).toBe('2 < 3，这也是台词')
  })

  it('reads long text containing unclosed tag-like characters', () => {
    const words = '<'.repeat(20000)
    const text = `00:00:01.000 --> 00:00:02.000\n${words}`

    expect(parseSubtitlePreview(text, 'vtt')[0]?.text).toBe(words)
  })

  it('does not mistake a cue identifier beginning with NOTE for a comment', () => {
    expect(parseSubtitlePreview('NOTEintro\n00:00:01.000 --> 00:00:02.000\n台词', 'vtt')).toEqual([
      { start: '00:00:01.000', startSeconds: 1, end: '00:00:02.000', endSeconds: 2, text: '台词' },
    ])
  })

  it('skips malformed, reversed, or empty cues and keeps later valid cues', () => {
    const text = [
      'WEBVTT',
      '',
      '00:70:01.000 --> 00:70:02.000',
      '无效时间',
      '',
      '00:00:04.000 --> 00:00:02.000',
      '倒置时间',
      '',
      '00:00:05.000 --> 00:00:05.000',
      '零时长',
      '',
      '00:00:06.000 --> 00:00:07.000',
      '<b></b>',
      '',
      '00:00:08.000 --> 00:00:09.000',
      '有效台词',
    ].join('\n')

    expect(parseSubtitlePreview(text, 'vtt')).toEqual([
      { start: '00:00:08.000', startSeconds: 8, end: '00:00:09.000', endSeconds: 9, text: '有效台词' },
    ])
  })

  it('skips cues with timestamps exceeding the finite numeric range', () => {
    const hours = '9'.repeat(310)
    const text = `WEBVTT\n\n00:00:01.000 --> ${hours}:00:00.000\n无效时间`

    expect(parseSubtitlePreview(text, 'vtt')).toEqual([])
  })

  it.each(['ass', 'ssa', 'txt', ''])('returns no cues for unsupported or unrecognized %j files', (format) => {
    expect(parseSubtitlePreview('00:00:01.000 --> 00:00:02.000\n字幕原文', format)).toEqual([])
  })

  it.each(['srt', 'vtt'])('returns no cues for empty or unrecognized %s text', (format) => {
    expect(parseSubtitlePreview('', format)).toEqual([])
    expect(parseSubtitlePreview('只有原文，没有时间码。', format)).toEqual([])
  })
})

it.each([['ass', assTimeline], [' SSA ', ssaTimeline]])('reads a sorted %s timeline with distinct overlapping dialogue and no duplicate effects', (format, source) => {
  expect(parseSubtitlePreview(source, format)).toEqual([
    { start: '00:01:08.500', startSeconds: 68.5, end: '00:01:11.200', endSeconds: 71.2, text: '你好,朋友\nHello, friend' },
    { start: '00:01:08.500', startSeconds: 68.5, end: '00:01:12.000', endSeconds: 72, text: '另一位说话者' },
    { start: '00:01:12.040', startSeconds: 72.04, end: '00:01:14.600', endSeconds: 74.6, text: '下一句' },
  ])
})

it('keeps ASS timeline timestamps beyond 24 hours and preserves literal text', () => {
  const source = '[Events]\nFormat: Start, End, Text\nDialogue: 26:01:02.34,26:01:03.45,<原文> &amp;'
  expect(parseSubtitlePreview(source, 'ass')).toEqual([
    { start: '26:01:02.340', startSeconds: 93662.34, end: '26:01:03.450', endSeconds: 93663.45, text: '<原文> &amp;' },
  ])
})
