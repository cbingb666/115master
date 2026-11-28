import type { VideoCover, VideoCoverRaw } from '.'

const MAX_BYTES = 32 * 1024 * 1024
const MAX_ENTRIES = 128

export interface VideoCoverLease {
  covers: VideoCover[]
  release: () => void
}

interface CoverResource {
  acquire: () => VideoCoverLease
}

interface CachedCoverResource extends CoverResource {
  bytes: number
  evict: () => void
}

const entries = new Map<string, CachedCoverResource>()
let cachedBytes = 0
let generation = 0

function evict(key: string, resource: CachedCoverResource) {
  entries.delete(key)
  cachedBytes -= resource.bytes
  resource.evict()
}

export function getCoverCacheGeneration() {
  return generation
}

export function clearRecentVideoCovers() {
  generation++
  for (const [key, resource] of entries)
    evict(key, resource)
}

export function getRecentVideoCover(key: string): CoverResource | undefined {
  const resource = entries.get(key)
  if (resource) {
    entries.delete(key)
    entries.set(key, resource)
  }
  return resource
}

export function createVideoCoverResource(
  raw: VideoCoverRaw[],
  key?: string,
): CoverResource {
  const bytes = raw.reduce((total, cover) => total + cover.blob.size, 0)
  let retained = key !== undefined && bytes <= MAX_BYTES
  let users = 0
  let covers: VideoCover[] | undefined

  function disposeUnusedUrls() {
    if (retained || users || !covers)
      return
    covers.forEach(cover => URL.revokeObjectURL(cover.img))
    covers = undefined
  }

  const resource: CachedCoverResource = {
    bytes,
    acquire() {
      covers ??= raw.map(({ blob, ...frame }) => {
        const cover: VideoCover = {
          ...frame,
          img: URL.createObjectURL(blob),
          displayed: false,
          markDisplayed: () => { cover.displayed = true },
        }
        return cover
      })
      users++
      let released = false
      return {
        covers,
        release() {
          if (released)
            return
          released = true
          users--
          disposeUnusedUrls()
        },
      }
    },
    evict() {
      retained = false
      disposeUnusedUrls()
    },
  }

  if (key !== undefined && retained) {
    const previous = entries.get(key)
    if (previous)
      evict(key, previous)
    entries.set(key, resource)
    cachedBytes += bytes
    for (const [oldKey, oldResource] of entries) {
      if (entries.size <= MAX_ENTRIES && cachedBytes <= MAX_BYTES)
        break
      evict(oldKey, oldResource)
    }
  }

  return resource
}
