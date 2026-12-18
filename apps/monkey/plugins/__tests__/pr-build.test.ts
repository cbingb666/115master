import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { computePrVersion, createPrLogoSvg, resolvePrBuildMetadata } from '../pr-build'

const logoSvgSource = readFileSync(resolve(import.meta.dirname, '../../src/assets/logo.svg'), 'utf8')

function compareSemver(left: string, right: string): number {
  const parse = (value: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([\da-z.-]+))?$/i.exec(value)
    if (!match)
      throw new Error(`Unexpected version: ${value}`)
    return {
      core: [Number(match[1]), Number(match[2]), Number(match[3])] as const,
      pre: match[4]?.split('.') ?? [],
    }
  }

  const a = parse(left)
  const b = parse(right)
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i])
      return a.core[i]! - b.core[i]!
  }

  if (a.pre.length === 0 && b.pre.length === 0)
    return 0
  if (a.pre.length === 0)
    return 1
  if (b.pre.length === 0)
    return -1

  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const segA = a.pre[i]
    const segB = b.pre[i]
    if (segA === segB)
      continue
    if (segA === undefined)
      return -1
    if (segB === undefined)
      return 1

    const numA = /^\d+$/.test(segA)
    const numB = /^\d+$/.test(segB)
    if (numA && numB)
      return Number(segA) - Number(segB)
    if (numA !== numB)
      return numA ? -1 : 1
    return segA < segB ? -1 : 1
  }
  return 0
}

describe('computePrVersion', () => {
  it('bumps patch by 1 for regular PRs where pkgVersion equals baseVersion', () => {
    const version = computePrVersion({
      pkgVersion: '2.2.1',
      baseVersion: '2.2.1',
      prNumber: 481,
      runNumber: 522,
    })

    expect(version).toBe('2.2.2-pr.481.522')
    expect(compareSemver('2.2.1', version)).toBeLessThan(0)
    expect(compareSemver(version, '2.2.2')).toBeLessThan(0)
  })

  it('falls back to pkgVersion when baseVersion is omitted', () => {
    expect(computePrVersion({
      pkgVersion: '2.2.1',
      prNumber: 481,
      runNumber: 522,
    })).toBe('2.2.2-pr.481.522')
  })

  it('does not double-bump patch when a release PR already raised pkgVersion above baseVersion', () => {
    const patchRelease = computePrVersion({
      pkgVersion: '2.2.2',
      baseVersion: '2.2.1',
      prNumber: 481,
      runNumber: 522,
    })
    const minorRelease = computePrVersion({
      pkgVersion: '2.3.0',
      baseVersion: '2.2.1',
      prNumber: 481,
      runNumber: 522,
    })

    expect(patchRelease).toBe('2.2.2-pr.481.522')
    expect(compareSemver('2.2.1', patchRelease)).toBeLessThan(0)
    expect(compareSemver(patchRelease, '2.2.2')).toBeLessThan(0)

    expect(minorRelease).toBe('2.3.0-pr.481.522')
    expect(compareSemver('2.2.1', minorRelease)).toBeLessThan(0)
    expect(compareSemver(minorRelease, '2.3.0')).toBeLessThan(0)
  })

  it('stays strictly above baseVersion when pkgVersion is behind baseVersion', () => {
    const version = computePrVersion({
      pkgVersion: '2.2.1',
      baseVersion: '2.2.2',
      prNumber: 481,
      runNumber: 522,
    })

    expect(version).toBe('2.2.3-pr.481.522')
    expect(compareSemver('2.2.2', version)).toBeLessThan(0)
    expect(compareSemver(version, '2.2.3')).toBeLessThan(0)
  })

  it('increases monotonically as runNumber grows for the same PR', () => {
    const first = computePrVersion({
      pkgVersion: '2.2.1',
      baseVersion: '2.2.1',
      prNumber: 481,
      runNumber: 9,
    })
    const second = computePrVersion({
      pkgVersion: '2.2.1',
      baseVersion: '2.2.1',
      prNumber: 481,
      runNumber: 10,
    })
    const third = computePrVersion({
      pkgVersion: '2.2.1',
      baseVersion: '2.2.1',
      prNumber: 481,
      runNumber: 522,
    })

    expect(compareSemver(first, second)).toBeLessThan(0)
    expect(compareSemver(second, third)).toBeLessThan(0)
    expect(compareSemver(third, '2.2.2')).toBeLessThan(0)
  })

  it('rejects invalid versions or non-positive numbers', () => {
    expect(() => computePrVersion({
      pkgVersion: 'not-semver',
      prNumber: 481,
      runNumber: 522,
    })).toThrow(/Invalid pkgVersion/)

    expect(() => computePrVersion({
      pkgVersion: '2.2.1',
      prNumber: 0,
      runNumber: 522,
    })).toThrow(/Invalid prNumber/)

    expect(() => computePrVersion({
      pkgVersion: '2.2.1',
      prNumber: 481,
      runNumber: -1,
    })).toThrow(/Invalid runNumber/)
  })
})

describe('createPrLogoSvg', () => {
  it('generates a self-contained amber PR logo variant with a PR badge', () => {
    const svg = createPrLogoSvg(logoSvgSource)

    expect(svg.trimStart().startsWith('<svg ')).toBe(true)
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true)
    expect(svg).toContain('color="#f59e0b"')
    expect(svg).toContain('color: #fbbf24')
    expect(svg).toContain('<title>115Master PR</title>')
    expect(svg).toContain('>PR</text>')
    expect(svg).not.toContain('color="#1a1a1a"')
    expect(svg).not.toContain('#ffffff')
    expect(svg).not.toMatch(/\bhref=["']https?:\/\//i)
  })
})

describe('resolvePrBuildMetadata', () => {
  it('returns undefined when PR build env vars are absent', () => {
    expect(resolvePrBuildMetadata({}, {
      pkgVersion: '2.2.1',
      description: '115网盘脚本 | 超越所见',
      logoSvgSource,
    })).toBeUndefined()
  })

  it('builds complete PR metadata with version, description, and base64 SVG icon', () => {
    const result = resolvePrBuildMetadata({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
      PR_BUILD_SHA: '7BEC7BB1234567890',
      PR_BUILD_BASE_VERSION: '2.2.1',
    }, {
      pkgVersion: '2.2.1',
      description: '115网盘脚本 | 超越所见',
      logoSvgSource,
    })

    expect(result).toBeDefined()
    expect(result!.version).toBe('2.2.2-pr.481.522')
    expect(result!.description).toBe('[PR #481 · 7bec7bb] 115网盘脚本 | 超越所见')
    expect(result!.iconDataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)

    const decodedSvg = Buffer.from(
      result!.iconDataUrl.slice('data:image/svg+xml;base64,'.length),
      'base64',
    ).toString('utf8')
    expect(decodedSvg).toBe(createPrLogoSvg(logoSvgSource))
    expect(decodedSvg).toContain('#f59e0b')
    expect(decodedSvg).toContain('>PR</text>')
  })

  it('omits sha7 from description when PR_BUILD_SHA is absent', () => {
    const result = resolvePrBuildMetadata({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
    }, {
      pkgVersion: '2.2.1',
      description: '115网盘脚本 | 超越所见',
      logoSvgSource,
    })

    expect(result?.description).toBe('[PR #481] 115网盘脚本 | 超越所见')
  })

  it('rejects partially configured or malformed PR build env vars', () => {
    expect(() => resolvePrBuildMetadata({
      PR_BUILD_NUMBER: '481',
    }, {
      pkgVersion: '2.2.1',
      description: '115网盘脚本 | 超越所见',
      logoSvgSource,
    })).toThrow(/PR_BUILD_RUN_NUMBER/)

    expect(() => resolvePrBuildMetadata({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
      PR_BUILD_SHA: 'not-a-sha\n// @grant unsafeWindow',
    }, {
      pkgVersion: '2.2.1',
      description: '115网盘脚本 | 超越所见',
      logoSvgSource,
    })).toThrow(/PR_BUILD_SHA/)
  })
})
