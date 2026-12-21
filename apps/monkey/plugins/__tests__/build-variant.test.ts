import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildPreviewReleaseUrls,
  computePreviewVersion,
  computePrVersion,
  createPreviewLogoSvg,
  createPrLogoSvg,
  resolveBuildVariant,
} from '../build-variant'

const logoSvgSource = readFileSync(resolve(import.meta.dirname, '../../src/assets/logo.svg'), 'utf8')
const HOMEPAGE = 'https://github.com/cbingb666/115master'
const DESCRIPTION = '115网盘脚本 | 超越所见'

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

describe('computePreviewVersion', () => {
  it('produces strictly ordered canary versions between current stable, PR builds, and next stable', () => {
    const canary9 = computePreviewVersion({ pkgVersion: '2.3.1', runNumber: 9 })
    const canary10 = computePreviewVersion({ pkgVersion: '2.3.1', runNumber: 10 })
    const pr = computePrVersion({ pkgVersion: '2.3.1', baseVersion: '2.3.1', prNumber: 515, runNumber: 1 })

    expect(canary9).toBe('2.3.2-canary.9')
    expect(canary10).toBe('2.3.2-canary.10')

    expect(compareSemver('2.3.1', canary9)).toBeLessThan(0)
    expect(compareSemver(canary9, canary10)).toBeLessThan(0)
    expect(compareSemver(canary10, pr)).toBeLessThan(0)
    expect(compareSemver(canary10, '2.3.2')).toBeLessThan(0)
    expect(compareSemver(canary10, '2.4.0')).toBeLessThan(0)
  })

  it('rejects invalid versions or non-positive run numbers', () => {
    expect(() => computePreviewVersion({ pkgVersion: 'invalid', runNumber: 1 })).toThrow(/Invalid pkgVersion/)
    expect(() => computePreviewVersion({ pkgVersion: '2.3.1', runNumber: 0 })).toThrow(/Invalid runNumber/)
  })
})

describe('logo variants', () => {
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

  it('generates a self-contained cyan Preview logo variant with a PRE badge', () => {
    const svg = createPreviewLogoSvg(logoSvgSource)

    expect(svg.trimStart().startsWith('<svg ')).toBe(true)
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true)
    expect(svg).toContain('color="#0ea5e9"')
    expect(svg).toContain('color: #38bdf8')
    expect(svg).toContain('<title>115Master Preview</title>')
    expect(svg).toContain('>PRE</text>')
    expect(svg).not.toContain('color="#1a1a1a"')
    expect(svg).not.toContain('#ffffff')
    expect(svg).not.toMatch(/\bhref=["']https?:\/\//i)
  })
})

describe('buildPreviewReleaseUrls', () => {
  it('builds fixed GitHub rolling preview release download and update URLs', () => {
    expect(buildPreviewReleaseUrls(`${HOMEPAGE}/`)).toEqual({
      downloadURL: `${HOMEPAGE}/releases/download/preview/115master.user.js`,
      updateURL: `${HOMEPAGE}/releases/download/preview/115master.meta.js`,
    })
  })
})

describe('resolveBuildVariant', () => {
  it('returns undefined when no variant trigger env vars are set, even if auxiliary env vars exist', () => {
    const input = {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    }
    expect(resolveBuildVariant({}, input)).toBeUndefined()
    expect(resolveBuildVariant({ PR_BUILD_SHA: '2a0c95ed' }, input)).toBeUndefined()
    expect(resolveBuildVariant({ PR_BUILD_BASE_VERSION: '2.3.1' }, input)).toBeUndefined()
    expect(resolveBuildVariant({ PR_BUILD_SHA: '2a0c95ed', PR_BUILD_BASE_VERSION: '2.3.1' }, input)).toBeUndefined()
    expect(resolveBuildVariant({ PREVIEW_BUILD_SHA: '2a0c95ed' }, input)).toBeUndefined()
  })

  it('keeps an unhosted PR build off the release channels', () => {
    const result = resolveBuildVariant({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
      PR_BUILD_SHA: '7BEC7BB1234567890',
      PR_BUILD_BASE_VERSION: '2.2.1',
    }, {
      pkgVersion: '2.2.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })

    expect(result).toBeDefined()
    expect(result!.kind).toBe('pr')
    expect(result!.version).toBe('2.2.2-pr.481.522')
    expect(result!.description).toBe(`[PR #481 · 7bec7bb] ${DESCRIPTION}`)
    expect(result!.downloadURL).toBe('none')
    expect(result!.updateURL).toBe('none')
    expect(result!.iconDataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)

    const decodedSvg = Buffer.from(
      result!.iconDataUrl.slice('data:image/svg+xml;base64,'.length),
      'base64',
    ).toString('utf8')
    expect(decodedSvg).toBe(createPrLogoSvg(logoSvgSource))
  })

  it('omits sha7 from PR description when PR_BUILD_SHA is absent', () => {
    const result = resolveBuildVariant({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
    }, {
      pkgVersion: '2.2.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })

    expect(result?.description).toBe(`[PR #481] ${DESCRIPTION}`)
  })

  it('builds complete Preview metadata with canary version, cyan PRE icon, and rolling preview release URLs', () => {
    const result = resolveBuildVariant({
      PREVIEW_BUILD_RUN_NUMBER: '612',
      PREVIEW_BUILD_SHA: '2A0C95ED9999999',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })

    expect(result).toBeDefined()
    expect(result!.kind).toBe('preview')
    expect(result!.version).toBe('2.3.2-canary.612')
    expect(result!.description).toBe(`[Preview · 2a0c95e] ${DESCRIPTION}`)
    expect(result!.downloadURL).toBe(`${HOMEPAGE}/releases/download/preview/115master.user.js`)
    expect(result!.updateURL).toBe(`${HOMEPAGE}/releases/download/preview/115master.meta.js`)
    expect(result!.iconDataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true)

    const decodedSvg = Buffer.from(
      result!.iconDataUrl.slice('data:image/svg+xml;base64,'.length),
      'base64',
    ).toString('utf8')
    expect(decodedSvg).toBe(createPreviewLogoSvg(logoSvgSource))
    expect(decodedSvg).toContain('#0ea5e9')
    expect(decodedSvg).toContain('>PRE</text>')
  })

  it('omits sha7 from Preview description when PREVIEW_BUILD_SHA is absent', () => {
    const result = resolveBuildVariant({
      PREVIEW_BUILD_RUN_NUMBER: '612',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })

    expect(result?.description).toBe(`[Preview] ${DESCRIPTION}`)
  })

  it('supports explicit PREVIEW_BUILD_VERSION for same-version repair builds', () => {
    const result = resolveBuildVariant({
      PREVIEW_BUILD_RUN_NUMBER: '699',
      PREVIEW_BUILD_VERSION: '2.3.2-canary.612',
      PREVIEW_BUILD_SHA: '2a0c95ed',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })

    expect(result?.kind).toBe('preview')
    expect(result?.version).toBe('2.3.2-canary.612')
    expect(result?.description).toBe(`[Preview · 2a0c95e] ${DESCRIPTION}`)
    expect(result?.downloadURL).toBe(`${HOMEPAGE}/releases/download/preview/115master.user.js`)
  })

  it('rejects simultaneous PR and preview env vars or malformed inputs', () => {
    expect(() => resolveBuildVariant({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
      PREVIEW_BUILD_RUN_NUMBER: '612',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })).toThrow(/both PR and preview/)

    expect(() => resolveBuildVariant({
      PR_BUILD_NUMBER: '481',
    }, {
      pkgVersion: '2.2.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })).toThrow(/PR_BUILD_RUN_NUMBER/)

    expect(() => resolveBuildVariant({
      PR_BUILD_NUMBER: '481',
      PR_BUILD_RUN_NUMBER: '522',
      PR_BUILD_SHA: 'not-a-sha\n// @grant unsafeWindow',
    }, {
      pkgVersion: '2.2.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })).toThrow(/PR_BUILD_SHA/)

    expect(() => resolveBuildVariant({
      PREVIEW_BUILD_RUN_NUMBER: '0',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })).toThrow(/PREVIEW_BUILD_RUN_NUMBER/)

    expect(() => resolveBuildVariant({
      PREVIEW_BUILD_VERSION: '2.3.1',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })).toThrow(/PREVIEW_BUILD_VERSION/)

    expect(() => resolveBuildVariant({
      PREVIEW_BUILD_RUN_NUMBER: '612',
      PREVIEW_BUILD_SHA: 'bad-sha!',
    }, {
      pkgVersion: '2.3.1',
      description: DESCRIPTION,
      homepage: HOMEPAGE,
      logoSvgSource,
    })).toThrow(/PREVIEW_BUILD_SHA/)
  })
})

it.each(['115master', '115master-magnet'] as const)('isolates %s PR and rolling preview channels', (file) => {
  const input = { file, pkgVersion: '2.4.0', homepage: HOMEPAGE, description: DESCRIPTION, logoSvgSource }
  const env = { PR_BUILD_NUMBER: '553', PR_BUILD_RUN_NUMBER: '9', PR_BUILD_SHA: 'abcdef012', PR_BUILD_PUBLIC_BASE_URL: 'https://pr.example.org/' }
  const pr = resolveBuildVariant(env, input)
  expect(pr?.downloadURL).toBe(`https://pr.example.org/pr/553/abcdef0/${file}.user.js`)
  expect(pr?.updateURL).toBe(`https://pr.example.org/pr/553/abcdef0/${file}.meta.js`)
  expect(() => resolveBuildVariant({ ...env, PR_BUILD_PUBLIC_BASE_URL: 'http://pr.example.org' }, input)).toThrow()
  const pre = resolveBuildVariant({ PREVIEW_BUILD_RUN_NUMBER: '13' }, input)
  expect(pre?.downloadURL).toBe(`${HOMEPAGE}/releases/download/preview/${file}.user.js`)
  expect(pre?.updateURL).toBe(`${HOMEPAGE}/releases/download/preview/${file}.meta.js`)
})
