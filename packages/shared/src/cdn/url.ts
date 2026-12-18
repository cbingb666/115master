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
const sha256Base64Pattern = /^[A-Z0-9+/]+=*$/i

function asCdnUrl(url: string): CdnUrl {
  return url as CdnUrl
}

function appendPath(base: string, path?: string): CdnUrl {
  if (!path)
    return asCdnUrl(base)

  const cleanPath = path.replace(/^\/+/, '')
  return asCdnUrl(cleanPath ? `${base}/${cleanPath}` : base)
}

function assertNonEmptySegment(value: string, name: string, forbidSlash = false): string {
  if (!value || /\s/.test(value) || (forbidSlash && value.includes('/')))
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
    const base = spec.baseUrl.replace(/\/+$/, '')
    return appendPath(base, spec.path)
  }

  const pkg = assertNonEmptySegment(spec.pkg, 'package name')
  const version = assertExactVersion(spec.version, pkg)
  return appendPath(`${CDN_BASE_URL}/npm/${pkg}@${version}`, spec.path)
}

export function npmCdnUrlFromManifest<
  M extends { readonly dependencies: Record<string, string> },
>(
  manifest: M,
  pkg: keyof M['dependencies'] & string,
  path?: string,
  baseUrl?: string,
): CdnUrl {
  const version = manifest.dependencies[pkg]
  if (typeof version !== 'string')
    throw new Error(`Missing dependency ${pkg} in package manifest`)

  return npmCdnUrl({ pkg, version, path, baseUrl })
}

export function githubCdnUrl(spec: GithubCdnUrlSpec): CdnUrl {
  const owner = assertNonEmptySegment(spec.owner, 'GitHub owner', true)
  const repo = assertNonEmptySegment(spec.repo, 'GitHub repo', true)
  const ref = assertNonEmptySegment(spec.ref, 'GitHub ref')
  return appendPath(`${CDN_BASE_URL}/gh/${owner}/${repo}@${ref}`, spec.path)
}

export function withSriHash(url: CdnUrl, sha256Base64: string): CdnUrl {
  if (!sha256Base64Pattern.test(sha256Base64))
    throw new Error(`Invalid SHA-256 base64 digest: ${JSON.stringify(sha256Base64)}`)

  return asCdnUrl(`${url}#sha256-${sha256Base64}`)
}
