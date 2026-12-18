import { Buffer } from 'node:buffer'

export interface PrBuildEnv {
  readonly [key: string]: string | undefined
  readonly PR_BUILD_NUMBER?: string
  readonly PR_BUILD_RUN_NUMBER?: string
  readonly PR_BUILD_SHA?: string
  readonly PR_BUILD_BASE_VERSION?: string
}

export interface PrVersionInput {
  pkgVersion: string
  baseVersion?: string
  prNumber: number
  runNumber: number
}

export interface PrBuildMetadataInput {
  pkgVersion: string
  description: string
  logoSvgSource: string
}

export interface PrBuildMetadata {
  version: string
  description: string
  iconDataUrl: string
}

interface CoreSemver {
  major: number
  minor: number
  patch: number
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i
const POSITIVE_INT_RE = /^[1-9]\d*$/
const HEX_SHA_RE = /^[0-9a-f]+$/i
const SVG_ROOT_TAG_RE = /<svg\b[^>]*>/
const SVG_COLOR_ATTR_RE = /(\bcolor=")#[^"]+(")/
const SVG_DARK_COLOR_RE = /(color:\s*)#ffffff\b/i
const SVG_TITLE_RE = /<title>115Master<\/title>/

const PR_BADGE_MARKUP = [
  '  <g aria-label="PR">',
  '    <rect x="46" y="58" width="56" height="40" rx="10" fill="#f59e0b" stroke="#78350f" stroke-width="3" />',
  '    <text x="74" y="78" dy="0.35em" fill="#1c1917" font-family="ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Arial, sans-serif" font-size="25" font-weight="800" text-anchor="middle">PR</text>',
  '  </g>',
].join('\n')

function parseCoreSemver(raw: string, label: string): CoreSemver {
  const match = SEMVER_RE.exec(raw.trim())
  if (!match)
    throw new Error(`Invalid ${label} version: "${raw}"`)

  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch))
    throw new Error(`Invalid ${label} version: "${raw}"`)

  return { major, minor, patch }
}

function compareCoreSemver(left: CoreSemver, right: CoreSemver): number {
  if (left.major !== right.major)
    return left.major - right.major
  if (left.minor !== right.minor)
    return left.minor - right.minor
  return left.patch - right.patch
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new Error(`Invalid ${name}: expected a positive integer, got ${value}`)
}

function parsePositiveIntEnv(raw: string | undefined, name: string): number {
  const trimmed = raw?.trim()
  if (!trimmed || !POSITIVE_INT_RE.test(trimmed))
    throw new Error(`Invalid ${name}: expected a positive integer`)

  const value = Number(trimmed)
  assertPositiveInteger(value, name)
  return value
}

export function computePrVersion({
  pkgVersion,
  baseVersion,
  prNumber,
  runNumber,
}: PrVersionInput): string {
  assertPositiveInteger(prNumber, 'prNumber')
  assertPositiveInteger(runNumber, 'runNumber')

  const pkg = parseCoreSemver(pkgVersion, 'pkgVersion')
  const base = baseVersion?.trim() ? parseCoreSemver(baseVersion, 'baseVersion') : pkg
  const target = compareCoreSemver(pkg, base) > 0
    ? pkg
    : { major: base.major, minor: base.minor, patch: base.patch + 1 }

  return `${target.major}.${target.minor}.${target.patch}-pr.${prNumber}.${runNumber}`
}

export function createPrLogoSvg(logoSvgSource: string): string {
  const rootTag = SVG_ROOT_TAG_RE.exec(logoSvgSource)?.[0]
  if (!rootTag || !SVG_COLOR_ATTR_RE.test(rootTag))
    throw new Error('Failed to apply PR amber color to logo.svg root')
  if (!SVG_DARK_COLOR_RE.test(logoSvgSource))
    throw new Error('Failed to apply PR dark-mode amber color to logo.svg')
  if (!logoSvgSource.includes('</svg>'))
    throw new Error('Invalid logo.svg: missing closing </svg> tag')

  return logoSvgSource
    .replace(SVG_ROOT_TAG_RE, rootTag.replace(SVG_COLOR_ATTR_RE, '$1#f59e0b$2'))
    .replace(SVG_DARK_COLOR_RE, '$1#fbbf24')
    .replace(SVG_TITLE_RE, '<title>115Master PR</title>')
    .replace('</svg>', `${PR_BADGE_MARKUP}\n</svg>`)
}

export function resolvePrBuildMetadata(
  env: PrBuildEnv,
  input: PrBuildMetadataInput,
): PrBuildMetadata | undefined {
  const hasPrNumber = Boolean(env.PR_BUILD_NUMBER?.trim())
  const hasRunNumber = Boolean(env.PR_BUILD_RUN_NUMBER?.trim())
  if (!hasPrNumber && !hasRunNumber)
    return undefined

  const prNumber = parsePositiveIntEnv(env.PR_BUILD_NUMBER, 'PR_BUILD_NUMBER')
  const runNumber = parsePositiveIntEnv(env.PR_BUILD_RUN_NUMBER, 'PR_BUILD_RUN_NUMBER')

  const rawSha = env.PR_BUILD_SHA?.trim()
  if (rawSha && !HEX_SHA_RE.test(rawSha))
    throw new Error(`Invalid PR_BUILD_SHA: "${rawSha}"`)
  const sha7 = rawSha ? rawSha.slice(0, 7).toLowerCase() : undefined

  const version = computePrVersion({
    pkgVersion: input.pkgVersion,
    baseVersion: env.PR_BUILD_BASE_VERSION,
    prNumber,
    runNumber,
  })
  const prefix = sha7 ? `[PR #${prNumber} · ${sha7}]` : `[PR #${prNumber}]`
  const description = `${prefix} ${input.description}`
  const iconSvg = createPrLogoSvg(input.logoSvgSource)
  const iconDataUrl = `data:image/svg+xml;base64,${Buffer.from(iconSvg, 'utf8').toString('base64')}`

  return {
    version,
    description,
    iconDataUrl,
  }
}
