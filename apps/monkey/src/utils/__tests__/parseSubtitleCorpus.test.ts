import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseSubtitlePreview } from '@/components/SubtitlePreview/parseSubtitlePreview'
import { convertToUtf8Blob } from '@/utils/encoding'
import cases from './fixtures/subtitles/cases.json'

describe('public subtitle corpus', () => {
  it.each(cases)('preserves timings and dialogue from $file', async ({ file, format, sha256, expected }) => {
    const bytes = readFileSync(new URL(`./fixtures/subtitles/${file}`, import.meta.url))
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256)
    const text = await (await convertToUtf8Blob(Uint8Array.from(bytes).buffer)).text()
    expect(parseSubtitlePreview(text, format).map(({ startSeconds, endSeconds, text }) => ({ startSeconds, endSeconds, text }))).toEqual(expected)
  })
})

describe.each([
  { name: 'missing separators', transform: (text: string) => text.replace(/\n[ \t]*\n(?=\d+\n\d+:\d+:\d+[,.])/g, '\n') },
  { name: 'missing ordinals', transform: (text: string) => text.replace(/(^|\n)\d+\n(?=\d+:\d+:\d+[,.])/g, '$1') },
  { name: 'blank lines after ordinals', transform: (text: string) => text.replace(/(^|\n)(\d+)\n(?=\d+:\d+:\d+[,.])/g, '$1$2\n\n\n') },
])('published subtitles with $name', ({ transform }) => {
  it.each(cases.filter(({ file }) => file.startsWith('sintel/')))('preserves $file after syntax changes', async ({ file, expected }) => {
    const bytes = readFileSync(new URL(`./fixtures/subtitles/${file}`, import.meta.url))
    const text = await (await convertToUtf8Blob(Uint8Array.from(bytes).buffer)).text()
    expect(parseSubtitlePreview(transform(text.replace(/\r\n?/g, '\n')), 'srt')
      .map(({ startSeconds, endSeconds, text }) => ({ startSeconds, endSeconds, text }))).toEqual(expected)
  })
})
