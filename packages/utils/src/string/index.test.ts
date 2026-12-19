import { describe, expect, it } from 'vitest'
import { extractEmojis, removeFileExtension, splitTextChunks, splitWords } from './index.ts'

it('removeFileExtension', () => {
  expect(removeFileExtension('example.txt')).toBe('example')
  expect(removeFileExtension('archive.tar.gz')).toBe('archive.tar')
  expect(removeFileExtension('no-extension')).toBe('no-extension')
})

it('splitWords', () => {
  expect(splitWords('hello world')).toEqual(['hello', 'world'])
  expect(splitWords('a,b')).toEqual(['a', ',', 'b'])
  expect(splitWords('  ')).toEqual([])
})

it('extractEmojis', () => {
  expect(extractEmojis('hello 🎉 world 👍')).toEqual(['🎉', '👍'])
  expect(extractEmojis('no emoji')).toEqual([])
})

describe('splitTextChunks', () => {
  it('handles empty and small text below threshold', () => {
    expect(splitTextChunks('')).toEqual([])
    expect(splitTextChunks('hello\nworld\n', { threshold: 100 })).toEqual([
      { text: 'hello\nworld\n', lines: 2 },
    ])
    expect(splitTextChunks('a\r\n\r\nb', { threshold: 100 })).toEqual([
      { text: 'a\r\n\r\nb', lines: 3 },
    ])
  })

  it('splits multiline text by maxLines and maxChars losslessly across LF, CRLF, CR and blank lines', () => {
    const sample = [
      '1\r\n',
      '00:00:01,000 --> 00:00:02,000\r\n',
      '第一行\r\n',
      '\r\n',
      '2\n',
      '00:00:03,000 --> 00:00:04,000\n',
      '第二行\n',
      '\n',
      '3\r',
      'classic-cr\r',
      'after-cr\n',
      '\n',
      'last-line',
    ].join('')

    const chunks = splitTextChunks(sample, { threshold: 0, maxLines: 3, maxChars: 64 })
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.map(chunk => chunk.text).join('')).toBe(sample)
    expect(chunks.every(chunk => chunk.lines >= 1 && chunk.lines <= 3)).toBe(true)
    expect(chunks.reduce((sum, chunk) => sum + chunk.lines, 0)).toBe(13)
  })

  it('splits ultra-long single lines without breaking surrogate pairs or creating orphan newline chunks', () => {
    const exactMultipleWithCrlf = `${'a'.repeat(20)}\r\nnext`
    const crlfChunks = splitTextChunks(exactMultipleWithCrlf, { threshold: 0, maxLines: 5, maxChars: 10 })
    expect(crlfChunks.map(chunk => chunk.text)).toEqual([
      'a'.repeat(10),
      `${'a'.repeat(10)}\r\n`,
      'next',
    ])
    expect(crlfChunks.map(chunk => chunk.text).join('')).toBe(exactMultipleWithCrlf)

    const withEmoji = `a${'😀'.repeat(6)}b\n`
    const emojiChunks = splitTextChunks(withEmoji, { threshold: 0, maxLines: 5, maxChars: 4 })
    expect(emojiChunks.map(chunk => chunk.text).join('')).toBe(withEmoji)
    for (const chunk of emojiChunks) {
      // No lone UTF-16 surrogates
      expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(chunk.text)).toBe(false)
    }

    const minBoundEmoji = '😀\r\n'
    const minChunks = splitTextChunks(minBoundEmoji, { threshold: 0, maxLines: 1, maxChars: 1 })
    expect(minChunks).toEqual([{ text: '😀\r\n', lines: 1 }])
  })
})
