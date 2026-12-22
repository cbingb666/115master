import { describe, expect, it } from 'vitest'
import { anchorLink, candidates, isSingleLink } from '../candidate'

const hex40 = '0123456789abcdef0123456789abcdef01234567'
const base32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const btmh = `1220${'ab'.repeat(32)}`

describe('magnet/ed2k candidate recognition', () => {
  it('validates single magnet and ed2k links strictly', () => {
    expect(isSingleLink(`magnet:?xt=urn:btih:${hex40}`)).toBe(true)
    expect(isSingleLink(`MAGNET:?xt=urn:btih:${base32}&dn=Demo%20File`)).toBe(true)
    expect(isSingleLink(`magnet:?xt=urn:btmh:${btmh}`)).toBe(true)
    expect(isSingleLink(`magnet:?xt=urn:btih:${hex40}&tr=https://tracker.example/announce`)).toBe(true)
    expect(isSingleLink(`ed2k://|file|demo.mkv|12345|${'a'.repeat(32)}|/`)).toBe(true)

    expect(isSingleLink('')).toBe(false)
    expect(isSingleLink(`magnet:?xt=urn:btih:${hex40.slice(0, -1)}`)).toBe(false)
    expect(isSingleLink(`magnet:?XT=urn:btih:${hex40}`)).toBe(false)
    expect(isSingleLink(`magnet:?xt=urn:btih:${hex40}\n`)).toBe(false)
    expect(isSingleLink(`magnet:?xt=urn:btih:${hex40}&tr=javascript:alert(1)`)).toBe(false)
    expect(isSingleLink(`ed2k://|file| |12345|${'a'.repeat(32)}|/`)).toBe(false)
  })

  it('normalizes anchor href whitespace and spaces in dn without rewriting valid links', () => {
    expect(anchorLink(`  magnet:?xt=urn:btih:${hex40} \n`)).toBe(`magnet:?xt=urn:btih:${hex40}`)
    expect(anchorLink(`magnet:?xt=urn:btih:${hex40}&dn=Demo File 01`)).toBe(`magnet:?xt=urn:btih:${hex40}&dn=Demo%20File%2001`)
    expect(anchorLink('https://example.com/file.torrent')).toBeUndefined()
  })

  it('respects detectBareHash switch for 40-hex and 32-base32 tokens', () => {
    const text = `commit ${hex40} and magnet:?xt=urn:btih:${hex40} and ${base32}`

    const withBare = [...candidates(text, { detectBareHash: true })]
    expect(withBare).toHaveLength(3)
    expect(withBare[0]).toMatchObject({ raw: `magnet:?xt=urn:btih:${hex40}`, inferred: true })
    expect(withBare[1]).toMatchObject({ raw: `magnet:?xt=urn:btih:${hex40}`, inferred: false })
    expect(withBare[2]).toMatchObject({ raw: `magnet:?xt=urn:btih:${base32}`, inferred: true })

    const withoutBare = [...candidates(text, { detectBareHash: false })]
    expect(withoutBare).toHaveLength(1)
    expect(withoutBare[0]).toMatchObject({ raw: `magnet:?xt=urn:btih:${hex40}`, inferred: false })

    // O(1) short-circuit when bare hash disabled and no magnet:/ed2k:
    expect([...candidates(`commit ${hex40} ${base32}`, { detectBareHash: false })]).toEqual([])
  })

  it('scans only offset ± windowRadius on large text nodes while preserving original offsets', () => {
    const farHash = 'f'.repeat(40)
    const nearLink = `magnet:?xt=urn:btih:${hex40}`
    const prefix = `${farHash} ${'x'.repeat(20_000)} `
    const suffix = ` ${'y'.repeat(20_000)} ${farHash}`
    const full = prefix + nearLink + suffix
    const clickOffset = prefix.length + 10

    const matches = [...candidates(full, { offset: clickOffset, windowRadius: 4096, detectBareHash: true })]
    expect(matches).toHaveLength(1)
    expect(matches[0]).toEqual({
      raw: nearLink,
      inferred: false,
      start: prefix.length,
      end: prefix.length + nearLink.length,
    })
    expect(full.slice(matches[0]!.start, matches[0]!.end)).toBe(nearLink)
  })
})
