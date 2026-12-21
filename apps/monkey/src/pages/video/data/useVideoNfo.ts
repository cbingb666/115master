import type { DriveNfoDetailsData } from '@/adapters/movieSource'
import { shallowRef, watch } from 'vue'
import { findDriveVideoNfo, getDriveNfoDetails, loadDriveNfo } from '@/adapters/movieSource'

interface VideoFile {
  file_id: string
  parent_id: string
  file_name: string
}

export function useVideoNfo(current: () => VideoFile | undefined) {
  const details = shallowRef<DriveNfoDetailsData>()
  const loading = shallowRef(false)
  watch(current, async (video, _, onCleanup) => {
    details.value = undefined
    loading.value = false
    if (!video?.parent_id || !video.file_name)
      return
    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    loading.value = true
    try {
      const result = await findDriveVideoNfo(video, signal)
      if (!result || signal.aborted)
        return
      await loadDriveNfo(result.item, signal, () => ({
        items: result.items,
        coverage: result.complete ? 'complete' : 'firstPage',
      }), (document, artwork) => {
        if (document.movie)
          details.value = getDriveNfoDetails(document.movie, artwork)
      })
    }
    catch {
      // NFO 是可选来源，目录或文件不可读时仍可查看在线资料。
    }
    finally {
      if (!signal.aborted)
        loading.value = false
    }
  }, { immediate: true, flush: 'sync' })
  return { details, loading }
}
