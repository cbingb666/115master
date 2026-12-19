import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter, Ref } from 'vue'
import { computed, toValue } from 'vue'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import { useImagePreviewer } from '@/components/ImagePreviewer'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import { openFilesItem, resolveFileLink } from '@/utils/openFilesItem'
import { useFileItemVideoCover } from './useFileItemVideo'

interface UseFileItemOptions {
  data: MaybeRefOrGetter<Share.Entity.FilesItem>
  gallery?: () => boolean
  scrolling?: Readonly<Ref<boolean>>
  onPreview?: (data: Share.Entity.FilesItem) => void
  onOpenVideo?: (data: Share.Entity.FilesItem) => void
  onNfoPreview?: (data: Share.Entity.FileItem) => void
  onSubtitlePreview?: (data: Share.Entity.FilesItem) => void
  onExtract?: (data: Share.Entity.FilesItem) => void | Promise<void>
}

function useSingleImagePreview() {
  const previewer = useImagePreviewer()
  return (item: Share.Entity.FilesItem) => previewer.open([item], item)
}

export function useFileItem(options: UseFileItemOptions) {
  const data = computed(() => toValue(options.data))
  const modal = useAppModal()

  const preview = options.onPreview ?? useSingleImagePreview()

  const isVideo = computed(() => data.value.iv === 1)
  const isFolder = computed(() => data.value.fc === 0)

  const actressUrl = useActressAvatar(() => !options.gallery?.() && isFolder.value ? data.value.n : undefined)

  const cover = useFileItemVideoCover(() => !options.gallery?.() && isVideo.value ? data.value : undefined, { scrolling: options.scrolling })

  const link = computed(() => resolveFileLink(data.value))

  const hasImagePreview = computed(() => !!data.value.u)

  function open(): Promise<void> {
    return openFilesItem(data.value, {
      router,
      alert: opts => modal.alert(opts),
      onOpenVideo: options.onOpenVideo,
      onPreview: preview,
      onNfoPreview: options.onNfoPreview,
      onSubtitlePreview: options.onSubtitlePreview,
      onExtract: options.onExtract,
    })
  }

  return {
    ...cover,
    isVideo,
    isFolder,
    link,
    actressUrl,
    hasImagePreview,
    open,
  }
}
