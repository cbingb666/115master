import type { FileBrowserRuntime } from './runtime'
import type { DriveView } from '@/components/FileViewType/driveViews'
import { useStorage } from '@vueuse/core'
import { computed } from 'vue'
import { useGalleryView } from '@/gallery/useDriveView'
import { useGalleryDirectory } from '@/gallery/useGalleryDirectory'
import { provideGalleryPage, useGalleryRows } from '@/gallery/useGalleryRows'
import { useActressAvatar, useActressAvatars } from '@/hooks/useActressAvatar'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useFileAction } from '@/hooks/useDriveAction/useFileAction'
import { useFileFeedbackAction } from '@/hooks/useDriveAction/useFileFeedbackAction'
import { useFileInfoAction } from '@/hooks/useDriveAction/useFileInfoAction'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { useRootFileScroll } from '@/hooks/useRootFileScroll'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'
import '@/components/FileItem/inAppMediaRuntime'

/** 站内原装 FileBrowserDialog 运行时：100% 保持既有站内功能与偏好存储。 */
export function createInAppFileBrowserRuntime(): FileBrowserRuntime {
  return {
    offsite: false,
    driveList: drive115.file,
    usePageSize: useFilePageSize,
    useLoadMode: useDriveListMode,
    useLayout: () => useStorage<DriveView>('115Master_file_browser_view_type', 'list'),
    setupPage: provideGalleryPage,
    useRootScroll: useRootFileScroll,
    useLocationAvatars: useActressAvatars,
    useHeaderAvatar: useActressAvatar,
    useGallery({ list, blocked, filmOpen }) {
      const accountStore = useUserAqStore()
      const account = computed(() => String(accountStore.state?.data?.uid ?? ''))
      const viewType = useGalleryView(list, account, () => true, true)
      const gallery = useGalleryDirectory(list, account, viewType, blocked)
      const row = useGalleryRows(list, gallery, filmOpen)
      return {
        viewType,
        version: gallery.version,
        onViewport: gallery.onViewport,
        row,
      }
    },
    useActions({ active, isMobile }) {
      const { newFolder, renameItem } = useFileAction({ keepPreviousVisible: true })
      const { deleteBatch } = useDeleteAction({ keepPreviousVisible: true })
      const { showItemInfo } = useFileInfoAction(active, { keepPreviousVisible: () => !isMobile() })
      const { showFeedback } = useFileFeedbackAction(active, { keepPreviousVisible: true })
      return {
        newFolder,
        renameItem,
        deleteBatch,
        showItemInfo,
        showFeedback,
      }
    },
  }
}
