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

interface CoverKey {
  file: string
  content?: string
}

interface CachedCoverResource extends CoverResource {
  content?: string
  bytes: number
  evict: () => void
}

const entries = new Map<string, CachedCoverResource>()
const filesByContent = new Map<string, string>()
let cachedBytes = 0
let generation = 0

function evict(key: string) {
  const resource = entries.get(key)
  if (!resource)
    return
  entries.delete(key)
  if (resource.content)
    filesByContent.delete(resource.content)
  cachedBytes -= resource.bytes
  resource.evict()
}

export function getCoverCacheGeneration() {
  return generation
}

export function clearRecentVideoCovers() {
  generation++
  for (const key of entries.keys())
    evict(key)
}

/** 历史记录不一定带哈希。同一播放码可补齐哈希，两个已知哈希冲突时不复用。 */
export function getRecentVideoCover({ file, content }: CoverKey): CoverResource | undefined {
  const key = (content && filesByContent.get(content)) ?? file
  const resource = entries.get(key)
  if (!resource || (content && resource.content && resource.content !== content))
    return
  entries.delete(key)
  retain({ file, content: resource.content ?? content }, resource)
  return resource
}

function retain({ file, content }: CoverKey, resource: CachedCoverResource) {
  evict(file)
  resource.content = content
  if (content)
    filesByContent.set(content, file)
  entries.set(file, resource)
}

export function createVideoCoverResource(
  raw: VideoCoverRaw[],
  key?: CoverKey,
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
    const previous = key.content && filesByContent.get(key.content)
    if (previous)
      evict(previous)
    retain(key, resource)
    cachedBytes += bytes
    for (const oldKey of entries.keys()) {
      if (entries.size <= MAX_ENTRIES && cachedBytes <= MAX_BYTES)
        break
      evict(oldKey)
    }
  }

  return resource
}
