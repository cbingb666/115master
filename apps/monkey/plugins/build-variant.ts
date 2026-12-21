import { Buffer } from 'node:buffer'

export const PREVIEW_RELEASE_TAG = 'preview'

export interface BuildVariantEnv {
  readonly [key: string]: string | undefined
  readonly PR_BUILD_PUBLIC_BASE_URL?: string
  readonly PR_BUILD_NUMBER?: string
  readonly PR_BUILD_RUN_NUMBER?: string
  readonly PR_BUILD_SHA?: string
  readonly PR_BUILD_BASE_VERSION?: string
  readonly PREVIEW_BUILD_RUN_NUMBER?: string
  readonly PREVIEW_BUILD_VERSION?: string
  readonly PREVIEW_BUILD_SHA?: string
}

export interface PrVersionInput {
  pkgVersion: string
  baseVersion?: string
  prNumber: number
  runNumber: number
}

export interface PreviewVersionInput {
  pkgVersion: string
  runNumber: number
}

export type ScriptFile = '115master' | '115master-magnet'

export interface BuildVariantInput {
  file?: ScriptFile
  pkgVersion: string
  description: string
  homepage: string
  logoSvgSource: string
}

export interface BuildVariantMetadata {
  kind: 'pr' | 'preview'
  version: string
  description: string
  iconDataUrl: string
  downloadURL: string
  updateURL: string
}

interface CoreSemver {
  major: number
  minor: number
  patch: number
}

interface LogoVariantSpec {
  readonly label: string
  readonly lightColor: string
  readonly darkColor: string
  readonly title: string
  readonly badgeLabel: string
  readonly badgeX: number
  readonly badgeWidth: number
  readonly badgeFill: string
  readonly badgeStroke: string
  readonly badgeTextFill: string
  readonly badgeFontSize: number
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i
const CANARY_VERSION_RE = /^\d+\.\d+\.\d+-canary\.[1-9]\d*$/
const POSITIVE_INT_RE = /^[1-9]\d*$/
const HEX_SHA_RE = /^[0-9a-f]+$/i
const SVG_ROOT_TAG_RE = /<svg\b[^>]*>/
const SVG_COLOR_ATTR_RE = /(\bcolor=")#[^"]+(")/
const SVG_DARK_COLOR_RE = /(color:\s*)#ffffff\b/i
const SVG_TITLE_RE = /<title>115Master<\/title>/
const BADGE_FONT_FAMILY = 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Arial, sans-serif'

const PR_LOGO_SPEC: LogoVariantSpec = {
  label: 'PR amber',
  lightColor: '#f59e0b',
  darkColor: '#fbbf24',
  title: '115Master PR',
  badgeLabel: 'PR',
  badgeX: 46,
  badgeWidth: 56,
  badgeFill: '#f59e0b',
  badgeStroke: '#78350f',
  badgeTextFill: '#1c1917',
  badgeFontSize: 25,
}

const PREVIEW_LOGO_SPEC: LogoVariantSpec = {
  label: 'Preview cyan',
  lightColor: '#0ea5e9',
  darkColor: '#38bdf8',
  title: '115Master Preview',
  badgeLabel: 'PRE',
  badgeX: 38,
  badgeWidth: 64,
  badgeFill: '#0ea5e9',
  badgeStroke: '#0c4a6e',
  badgeTextFill: '#082f49',
  badgeFontSize: 22,
}

function parseCoreSemver(raw: string, label: string): CoreSemver {
  const match = SEMVER_RE.exec(raw.trim())
  if (!match)
    throw new Error(`Invalid ${label} version: "${raw}"`)

  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch))
    throw new TypeError(`Invalid ${label} version: "${raw}"`)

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

function parseSha7(raw: string | undefined, name: string): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed)
    return undefined
  if (!HEX_SHA_RE.test(trimmed))
    throw new Error(`Invalid ${name}: "${trimmed}"`)
  return trimmed.slice(0, 7).toLowerCase()
}

function encodeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
}

function createVariantLogoSvg(logoSvgSource: string, spec: LogoVariantSpec): string {
  const rootTag = SVG_ROOT_TAG_RE.exec(logoSvgSource)?.[0]
  if (!rootTag || !SVG_COLOR_ATTR_RE.test(rootTag))
    throw new Error(`Failed to apply ${spec.label} color to logo.svg root`)
  if (!SVG_DARK_COLOR_RE.test(logoSvgSource))
    throw new Error(`Failed to apply ${spec.label} dark-mode color to logo.svg`)
  if (!logoSvgSource.includes('</svg>'))
    throw new Error('Invalid logo.svg: missing closing </svg> tag')

  const textX = spec.badgeX + spec.badgeWidth / 2
  const badgeMarkup = [
    `  <g aria-label="${spec.badgeLabel}">`,
    `    <rect x="${spec.badgeX}" y="58" width="${spec.badgeWidth}" height="40" rx="10" fill="${spec.badgeFill}" stroke="${spec.badgeStroke}" stroke-width="3" />`,
    `    <text x="${textX}" y="78" dy="0.35em" fill="${spec.badgeTextFill}" font-family="${BADGE_FONT_FAMILY}" font-size="${spec.badgeFontSize}" font-weight="800" text-anchor="middle">${spec.badgeLabel}</text>`,
    '  </g>',
  ].join('\n')

  return logoSvgSource
    .replace(SVG_ROOT_TAG_RE, rootTag.replace(SVG_COLOR_ATTR_RE, `$1${spec.lightColor}$2`))
    .replace(SVG_DARK_COLOR_RE, `$1${spec.darkColor}`)
    .replace(SVG_TITLE_RE, `<title>${spec.title}</title>`)
    .replace('</svg>', `${badgeMarkup}\n</svg>`)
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

export function computePreviewVersion({
  pkgVersion,
  runNumber,
}: PreviewVersionInput): string {
  assertPositiveInteger(runNumber, 'runNumber')
  const pkg = parseCoreSemver(pkgVersion, 'pkgVersion')
  return `${pkg.major}.${pkg.minor}.${pkg.patch + 1}-canary.${runNumber}`
}

export function createPrLogoSvg(logoSvgSource: string): string {
  return createVariantLogoSvg(logoSvgSource, PR_LOGO_SPEC)
}

export function createPreviewLogoSvg(logoSvgSource: string): string {
  return createVariantLogoSvg(logoSvgSource, PREVIEW_LOGO_SPEC)
}

function scriptUrls(base: string, file: ScriptFile) {
  return { downloadURL: `${base}/${file}.user.js`, updateURL: `${base}/${file}.meta.js` }
}

function prUrls(env: BuildVariantEnv, pr: number, sha: string | undefined, file: ScriptFile) {
  const base = env.PR_BUILD_PUBLIC_BASE_URL?.trim()
  // 没有可信托管地址的本地包和过渡期 ZIP 只允许手动更新。
  if (!base || !sha)
    return { downloadURL: 'none', updateURL: 'none' }
  const url = new URL(base)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /\s/.test(base))
    throw new Error('Invalid PR_BUILD_PUBLIC_BASE_URL')
  return scriptUrls(`${base.replace(/\/+$/, '')}/pr/${pr}/${sha}`, file)
}

export function buildPreviewReleaseUrls(homepage: string, file: ScriptFile = '115master'): { downloadURL: string, updateURL: string } {
  const base = homepage.trim().replace(/\/+$/, '')
  if (!base)
    throw new Error('Invalid homepage: expected a non-empty repository URL')

  return scriptUrls(`${base}/releases/download/${PREVIEW_RELEASE_TAG}`, file)
}

export function resolveBuildVariant(
  env: BuildVariantEnv,
  input: BuildVariantInput,
): BuildVariantMetadata | undefined {
  const hasPrEnv = Boolean(
    env.PR_BUILD_NUMBER?.trim()
    || env.PR_BUILD_RUN_NUMBER?.trim(),
  )
  const hasPreviewEnv = Boolean(
    env.PREVIEW_BUILD_RUN_NUMBER?.trim()
    || env.PREVIEW_BUILD_VERSION?.trim(),
  )

  if (!hasPrEnv && !hasPreviewEnv)
    return undefined
  if (hasPrEnv && hasPreviewEnv)
    throw new Error('Cannot enable both PR and preview build variants simultaneously')

  if (hasPrEnv) {
    const prNumber = parsePositiveIntEnv(env.PR_BUILD_NUMBER, 'PR_BUILD_NUMBER')
    const runNumber = parsePositiveIntEnv(env.PR_BUILD_RUN_NUMBER, 'PR_BUILD_RUN_NUMBER')
    const sha7 = parseSha7(env.PR_BUILD_SHA, 'PR_BUILD_SHA')

    const version = computePrVersion({
      pkgVersion: input.pkgVersion,
      baseVersion: env.PR_BUILD_BASE_VERSION,
      prNumber,
      runNumber,
    })
    const prefix = sha7 ? `[PR #${prNumber} · ${sha7}]` : `[PR #${prNumber}]`
    return {
      kind: 'pr',
      ...prUrls(env, prNumber, sha7, input.file ?? '115master'),
      version,
      description: `${prefix} ${input.description}`,
      iconDataUrl: encodeSvgDataUrl(createPrLogoSvg(input.logoSvgSource)),
    }
  }

  const overrideVersion = env.PREVIEW_BUILD_VERSION?.trim()
  let version: string
  if (overrideVersion) {
    if (!CANARY_VERSION_RE.test(overrideVersion))
      throw new Error(`Invalid PREVIEW_BUILD_VERSION: expected <major>.<minor>.<patch>-canary.<positive-int>, got "${overrideVersion}"`)
    version = overrideVersion
  }
  else {
    const runNumber = parsePositiveIntEnv(env.PREVIEW_BUILD_RUN_NUMBER, 'PREVIEW_BUILD_RUN_NUMBER')
    version = computePreviewVersion({
      pkgVersion: input.pkgVersion,
      runNumber,
    })
  }
  const sha7 = parseSha7(env.PREVIEW_BUILD_SHA, 'PREVIEW_BUILD_SHA')
  const prefix = sha7 ? `[Preview · ${sha7}]` : '[Preview]'
  const urls = buildPreviewReleaseUrls(input.homepage, input.file)

  return {
    kind: 'preview',
    version,
    description: `${prefix} ${input.description}`,
    iconDataUrl: encodeSvgDataUrl(createPreviewLogoSvg(input.logoSvgSource)),
    ...urls,
  }
}
