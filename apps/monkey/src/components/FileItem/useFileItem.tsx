import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter, Ref } from 'vue'
import { computed, shallowRef, toValue } from 'vue'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import { useImagePreviewer } from '@/components/ImagePreviewer'
import { useActressAvatar } from '@/hooks/useActressAvatar'
import { useSmartVideoCover } from '@/hooks/useVideoCover'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { openFilesItem, resolveFileLink } from '@/utils/openFilesItem'

interface UseFileItemOptions {
  data: MaybeRefOrGetter<Share.Entity.FilesItem>
  scrolling?: Readonly<Ref<boolean>>
  cid?: string
  order?: Share.Base.Sorter['o']
  asc?: Share.Base.Sorter['asc']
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
  const itemRef = shallowRef<HTMLElement>()
  const inViewport = useViewportVisibility(itemRef)

  const preview = options.onPreview ?? useSingleImagePreview()

  const isVideo = computed(() => data.value.iv === 1)
  const isFolder = computed(() => data.value.fc === 0)

  const actressUrl = useActressAvatar(() => isFolder.value ? data.value.n : undefined)

  const coverOptions = computed(() => ({
    pickCode: data.value.pc,
    sha1: data.value.sha,
    coverNum: 1,
    duration: data.value.play_long,
  }))

  const videoCoverResult = isVideo.value
    ? useSmartVideoCover(coverOptions, {
        elementRef: itemRef,
        visibility: inViewport,
        scrolling: options.scrolling,
        reuseWhileScrolling: true,
      })
    : null

  const link = computed(() => resolveFileLink(data.value))

  const hasVideoCover = computed<boolean>(() =>
    isVideo.value
    && !!videoCoverResult?.videoCover.isReady
    && videoCoverResult.videoCover.state.length > 0,
  )

  const isVideoCoverLoading = computed(() =>
    isVideo.value
    && !!videoCoverResult
    && !videoCoverResult.videoCover.isReady
    && !videoCoverResult.videoCover.error,
  )

  const hasImagePreview = computed(() => !!data.value.u)

  function isIconUrl(icon: string): boolean {
    return icon.startsWith('https://')
  }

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
    itemRef,
    inViewport,
    isVideo,
    isFolder,
    link,
    actressUrl,
    hasVideoCover,
    isVideoCoverLoading,
    hasImagePreview,
    videoCoverResult,
    open,
    isIconUrl,
  }
}
