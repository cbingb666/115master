import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { convertToUtf8Blob } from '@/utils/encoding'
import cases from '../fixtures/corpus/cases.json'
import { parseSubtitlePreview } from '../parseSubtitlePreview'

describe('public subtitle corpus', () => {
  it.each(cases)('preserves timings and dialogue from $file', async ({ file, format, sha256, expected }) => {
    const bytes = readFileSync(new URL(`../fixtures/corpus/${file}`, import.meta.url))
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256)
    const text = await convertToUtf8Blob(Uint8Array.from(bytes).buffer).text()
    expect(parseSubtitlePreview(text, format).map(({ startSeconds, endSeconds, text }) => ({ startSeconds, endSeconds, text }))).toEqual(expected)
  })
})
