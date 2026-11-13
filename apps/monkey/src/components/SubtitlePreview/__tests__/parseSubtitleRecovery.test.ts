import { describe, expect, it } from 'vitest'
import cases from '../fixtures/corpus/recovery.json'
import { parseSubtitlePreview } from '../parseSubtitlePreview'

describe('recoverable subtitle syntax from upstream tests', () => {
  it.each(cases)('recovers timings and dialogue for $name', ({ text, format, expected }) => {
    expect(parseSubtitlePreview(text, format).map(({ startSeconds, endSeconds, text }) => ({ startSeconds, endSeconds, text }))).toEqual(expected)
  })
})
