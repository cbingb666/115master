import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter, Ref } from 'vue'
import { computed, shallowRef, toValue } from 'vue'
import { useAppModal } from '@/app/modalContext'
import { useOptionalRouter } from '@/app/optionalRouter'
import { openFilesItem, resolveFileLink } from '@/utils/openFilesItem'
import { getFileItemMediaRuntime } from './mediaRuntime'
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

export function useFileItem(options: UseFileItemOptions) {
  const data = computed(() => toValue(options.data))
  const modal = useAppModal()
  const router = useOptionalRouter()
  const media = getFileItemMediaRuntime()

  const preview = options.onPreview ?? media?.useSingleImagePreview() ?? (() => {})

  const isVideo = computed(() => data.value.iv === 1)
  const isFolder = computed(() => data.value.fc === 0)

  const emptyActressUrl = shallowRef<string | undefined>(undefined)
  const actressUrl = media?.useActressAvatar(() => isFolder.value ? data.value.n : undefined) ?? emptyActressUrl

  const cover = useFileItemVideoCover(() => !options.gallery?.() && isVideo.value ? data.value : undefined, { scrolling: options.scrolling })

  const link = computed(() => resolveFileLink(data.value))

  const hasImagePreview = computed(() => !!data.value.u)

  function open(): Promise<void> {
    if (!router)
      return Promise.resolve()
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
