import type { GalleryContext, GalleryImage } from './types'
import { GalleryReadError, IMAGE_CACHE_BYTES } from './read'

interface Entry {
  size: number
  owner: { visible: boolean }
  evict: () => void
}

export class GalleryImages {
  private entries = new Map<string, Entry>()
  private bytes = 0

  put(blob: Blob, owner: Entry['owner'], evict: () => void) {
    while (this.bytes + blob.size > IMAGE_CACHE_BYTES || this.entries.size >= 128) {
      const oldest = [...this.entries].find(([, entry]) => !entry.owner.visible)
      if (!oldest)
        throw new GalleryReadError('cache')
      this.remove(oldest[0])
    }
    const url = URL.createObjectURL(blob)
    this.entries.set(url, { owner, size: blob.size, evict })
    this.bytes += blob.size
    return url
  }

  touch(url: string) {
    const entry = this.entries.get(url)
    if (entry) {
      this.entries.delete(url)
      this.entries.set(url, entry)
    }
  }

  remove(url: string) {
    const entry = this.entries.get(url)
    if (!entry)
      return
    this.entries.delete(url)
    this.bytes -= entry.size
    URL.revokeObjectURL(url)
    entry.evict()
  }

  clear(keep = new Set<string>()) {
    for (const [url, entry] of this.entries) {
      if (keep.has(url)) {
        entry.owner = { visible: true }
        entry.evict = () => {}
      }
      else {
        this.remove(url)
      }
    }
  }
}

export async function loadImage(image: GalleryImage, context: GalleryContext) {
  const value = await image.load(context)
  context.signal.throwIfAborted()
  if (!value)
    return
  const blob = value instanceof Uint8Array ? new Blob([value.slice()]) : value
  return context.decode(async () => {
    if (typeof createImageBitmap !== 'function')
      throw new GalleryReadError('unsafe')
    try {
      const bitmap = await createImageBitmap(blob)
      bitmap.close()
      return blob
    }
    catch (error) {
      if (!(error instanceof DOMException && error.name === 'InvalidStateError'))
        throw error
    }
  })
}
