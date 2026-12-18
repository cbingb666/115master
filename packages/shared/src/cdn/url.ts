import { CDN_BASE_URL } from './origins.ts'

declare const cdnUrlBrand: unique symbol

export type CdnUrl = string & { readonly [cdnUrlBrand]: true }

export interface NpmCdnUrlSpec {
  readonly pkg: string
  readonly version: string
  readonly path?: string
  readonly baseUrl?: string
}

export interface GithubCdnUrlSpec {
  readonly owner: string
  readonly repo: string
  readonly ref: string
  readonly path?: string
}

const exactSemverPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-z-][\da-z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-z-][\da-z-]*))*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i
const sha256Base64Pattern = /^[A-Z0-9+/]{43}=$/i
const invalidSegmentCharPattern = /[\s@?#\\]/
const invalidPathCharPattern = /[\s?#\\]/

function asCdnUrl(url: string): CdnUrl {
  return url as CdnUrl
}

function isInvalidPathSegment(segment: string): boolean {
  return !segment || segment === '.' || segment === '..' || invalidSegmentCharPattern.test(segment)
}

function appendPath(base: string, path?: string): CdnUrl {
  if (!path)
    return asCdnUrl(base)

  const cleanPath = path.replace(/^\/+/, '')
  if (!cleanPath)
    return asCdnUrl(base)

  if (invalidPathCharPattern.test(cleanPath) || cleanPath.split('/').includes('..'))
    throw new Error(`Invalid CDN path: ${JSON.stringify(path)}`)

  return asCdnUrl(base === '/' ? `/${cleanPath}` : `${base}/${cleanPath}`)
}

function assertNpmPackageName(value: string): string {
  if (value.startsWith('@')) {
    const parts = value.slice(1).split('/')
    if (parts.length !== 2 || parts.some(isInvalidPathSegment))
      throw new Error(`Invalid CDN package name: ${JSON.stringify(value)}`)
    return value
  }

  if (value.includes('/') || isInvalidPathSegment(value))
    throw new Error(`Invalid CDN package name: ${JSON.stringify(value)}`)

  return value
}

function assertNonEmptySegment(value: string, name: string, forbidSlash = false): string {
  if (!value || (forbidSlash && value.includes('/')) || value.split('/').some(isInvalidPathSegment))
    throw new Error(`Invalid CDN ${name}: ${JSON.stringify(value)}`)

  return value
}

export function assertExactVersion(version: string, pkgName?: string): string {
  if (!exactSemverPattern.test(version)) {
    const label = pkgName ? `${pkgName}@${version}` : JSON.stringify(version)
    throw new Error(`Expected exact semver version for CDN dependency, received ${label}`)
  }

  return version
}

export function npmCdnUrl(spec: NpmCdnUrlSpec): CdnUrl {
  if (spec.baseUrl) {
    const base = spec.baseUrl.replace(/\/+$/, '') || '/'
    return appendPath(base, spec.path)
  }

  const pkg = assertNpmPackageName(spec.pkg)
  const version = assertExactVersion(spec.version, pkg)
  return appendPath(`${CDN_BASE_URL}/npm/${pkg}@${version}`, spec.path)
}

export function githubCdnUrl(spec: GithubCdnUrlSpec): CdnUrl {
  const owner = assertNonEmptySegment(spec.owner, 'GitHub owner', true)
  const repo = assertNonEmptySegment(spec.repo, 'GitHub repo', true)
  const ref = assertNonEmptySegment(spec.ref, 'GitHub ref')
  return appendPath(`${CDN_BASE_URL}/gh/${owner}/${repo}@${ref}`, spec.path)
}

export function withSriHash(url: CdnUrl, sha256Base64: string): CdnUrl {
  if (url.includes('#'))
    throw new Error(`CDN URL already contains a fragment: ${JSON.stringify(url)}`)
  if (!sha256Base64Pattern.test(sha256Base64))
    throw new Error(`Invalid SHA-256 base64 digest: ${JSON.stringify(sha256Base64)}`)

  return asCdnUrl(`${url}#sha256-${sha256Base64}`)
}
