import type { useMediaLibraryStore } from '@/mediaLibrary'

export function libraryActivity({ snapshot, displayState }: ReturnType<typeof useMediaLibraryStore>) {
  if (!snapshot.enabled || snapshot.error)
    return
  if (snapshot.syncing || snapshot.indexPhase === 'scanning_full' || snapshot.indexPhase === 'syncing_incremental')
    return '扫描中'
  if (displayState === 'building')
    return '整理中'
}
