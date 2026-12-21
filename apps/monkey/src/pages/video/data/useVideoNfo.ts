import type { Share } from '@115master/drive115'
import type { DriveNfoDetailsData } from '@/adapters/movieSource'
import { shallowRef, watch } from 'vue'
import { getDriveNfoDetails, loadDriveNfo, nfoDirectoryRequest } from '@/adapters/movieSource'
import { fetchDriveListPage } from '@/hooks/useDriveList/query'
import { getFilesItemParent, isNfoFile } from '@/utils/filesItem'

interface VideoFile {
  file_id: string
  parent_id: string
  file_name: string
}

async function findVideoNfo(video: VideoFile, signal: AbortSignal) {
  const cid = video.parent_id
  const request = nfoDirectoryRequest(cid)
  const { items, total } = await fetchDriveListPage(request, signal)
  signal.throwIfAborted()
  const complete = items.length >= total
  const filename = `${video.file_name.replace(/\.[^.]+$/, '')}.nfo`
  const match = (files: Share.Entity.FilesItem[], name: string) => files.filter(isNfoFile)
    .find(file => getFilesItemParent(file) === cid && file.n.toLowerCase() === name.toLowerCase())

  let item = match(items, filename)
  if (!item && !complete) {
    const result = await fetchDriveListPage({ ...request, search: true, keyword: filename, fc: '2' }, signal)
    signal.throwIfAborted()
    item = match(result.items, filename)
  }
  if (!item && complete) {
    const videos = items.filter((file): file is Share.Entity.FileItem => file.fc === 1 && file.iv === 1 && getFilesItemParent(file) === cid)
    if (videos.length === 1 && videos[0]?.fid === video.file_id)
      item = match(items, 'movie.nfo')
  }
  if (item)
    return { item, items, complete }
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
      const result = await findVideoNfo(video, signal)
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
