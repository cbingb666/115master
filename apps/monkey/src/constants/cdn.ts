import type { CdnModuleSource } from '@/utils/cdn'
import manifest from '@/../package.json'
import { CDN_BASE_URL } from './index'

type NpmDependency = keyof typeof manifest.dependencies

const npmCdnRoot = `${CDN_BASE_URL}/npm`

export function npmCdnUrl(pkgName: NpmDependency, path: string): string {
  return `${npmCdnRoot}/${pkgName}@${manifest.dependencies[pkgName]}/${path}`
}

export function npmCdnModule(pkgName: NpmDependency, path: string): CdnModuleSource {
  return { pkgName, moduleUrl: npmCdnUrl(pkgName, path) }
}
