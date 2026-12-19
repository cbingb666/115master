import { GM_getValue, GM_info, GM_setValue } from 'vite-plugin-monkey/dist/client'
import PKG from '@/../package.json'

const key = '115master_release_version'
const version = GM_info?.script?.version || PKG.version
const PREVIEW_VERSION_RE = /^\d+\.\d+\.\d+-canary\.[1-9]\d*$/

export const PREVIEW_RELEASE_TAG = 'preview'
export const currentTag = `v${version}`

export function isPreviewVersion(value: string) {
  return PREVIEW_VERSION_RE.test(value.trim())
}

export function isPreviewRelease(item: { tag_name: string }) {
  return item.tag_name === PREVIEW_RELEASE_TAG
}

export function isCurrentRelease(item: { tag_name: string }, runningVersion = version) {
  return isPreviewRelease(item)
    ? isPreviewVersion(runningVersion)
    : item.tag_name === `v${runningVersion}`
}

export function releaseLabel(item: { tag_name: string }) {
  return isPreviewRelease(item) ? '预览版' : item.tag_name
}

interface VersionRecord {
  version: string
  pending: boolean
}

function parts(value: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([\w.-]+))?$/.exec(value)
  return match && [...match.slice(1, 4), ...(match[4]?.split('.') ?? [])]
}

function newer(current: string[], previous: string[]) {
  for (let i = 0; i < Math.max(current.length, previous.length); i++) {
    const a = current[i]
    const b = previous[i]
    if (a === b)
      continue
    if (a === undefined || b === undefined)
      return i === 3 ? a === undefined : b === undefined
    const left = /^\d+$/.test(a)
    const right = /^\d+$/.test(b)
    if (left !== right)
      return right
    return left ? Number(a) > Number(b) : a > b
  }
  return false
}

function syncVersion(seen: boolean) {
  try {
    const current = parts(version)
    if (!current || current.length > 3)
      return false
    const saved = GM_getValue<VersionRecord>(key)
    if (saved?.version === version) {
      if (seen && saved.pending)
        GM_setValue(key, { version, pending: false })
      return !seen && saved.pending === true
    }

    const previous = saved && typeof saved.pending === 'boolean' && parts(saved.version)
    if (previous && !newer(current, previous))
      return false
    const pending = !!previous && !seen
    GM_setValue(key, { version, pending })
    return pending
  }
  catch {
    return false
  }
}

export function pendingUpdate() {
  return syncVersion(false)
}

export function markCurrentSeen() {
  syncVersion(true)
}
