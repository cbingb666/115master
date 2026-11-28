const MAX_RECENT_URLS = 512
let loadedUrls = new Set<string>()

export function getFileImagePreview(src: string) {
  const urls = loadedUrls
  return {
    showSkeleton: !urls.has(src),
    onLoad() {
      if (urls !== loadedUrls)
        return
      urls.delete(src)
      urls.add(src)
      if (urls.size > MAX_RECENT_URLS) {
        const oldest = urls.values().next().value
        if (oldest !== undefined)
          urls.delete(oldest)
      }
    },
    onError() {
      urls.delete(src)
    },
  }
}

export function clearFileImagePreviewUrls() {
  loadedUrls.clear()
  loadedUrls = new Set()
}
