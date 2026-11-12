import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter } from 'vue'
import { useAsyncState } from '@vueuse/core'
import { computed, shallowRef, toValue, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import { useFolderImagePreview } from '@/hooks/useFolderImagePreview'
import { useSmartVideoCover } from '@/hooks/useVideoCover'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { openFilesItem, resolveFileLink } from '@/utils/openFilesItem'

interface ActressFaceDBActress {
  url: string
  name: string
  folder: string
  filename: string
  timestamp: number
}

interface UseFileItemOptions {
  data: MaybeRefOrGetter<Share.Entity.FilesItem>
  cid?: string
  order?: Share.Base.Sorter['o']
  asc?: Share.Base.Sorter['asc']
  onPreview?: (data: Share.Entity.FilesItem) => void
  onSubtitlePreview?: (data: Share.Entity.FilesItem) => void
  onExtract?: (data: Share.Entity.FilesItem) => void | Promise<void>
}

export function useFileItem(options: UseFileItemOptions) {
  const data = computed(() => toValue(options.data))
  const modal = useAppModal()
  const itemRef = shallowRef<HTMLElement>()

  /** 添加 folder image preview 支持 */
  const folderPreview = options.cid
    ? useFolderImagePreview({
        cid: options.cid,
        order: options.order ?? 'user_ptime',
        asc: options.asc ?? 0,
      })
    : null

  const isVideo = computed(() => data.value.iv === 1)
  const isFolder = computed(() => data.value.fc === 0)

  const actressAsyncState = useAsyncState(async () => {
    if (!isFolder.value) {
      return null
    }
    await actressFaceDB.init()
    const actress = await actressFaceDB.findActress(data.value.n.trim())
    return actress as ActressFaceDBActress | null
  }, null, {
    immediate: true,
  })

  watch(() => data.value.n, () => {
    if (isFolder.value)
      void actressAsyncState.execute()
  })

  const coverOptions = computed(() => ({
    pickCode: data.value.pc,
    sha1: data.value.sha,
    coverNum: 1,
    duration: data.value.play_long,
  }))

  const videoCoverResult = isVideo.value
    ? useSmartVideoCover(coverOptions, { elementRef: itemRef })
    : null

  const link = computed(() => resolveFileLink(data.value))

  const hasActressCover = computed(() =>
    actressAsyncState.isReady.value && !!actressAsyncState.state.value,
  )

  const hasVideoCover = computed<boolean>(() =>
    isVideo.value
    && !!videoCoverResult?.videoCover.isReady
    && videoCoverResult.videoCover.state.length > 0,
  )

  const isVideoCoverLoading = computed(() =>
    isVideo.value
    && !!videoCoverResult
    && videoCoverResult.videoCover.isLoading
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
      folderPreview,
      onPreview: options.onPreview,
      onSubtitlePreview: options.onSubtitlePreview,
      onExtract: options.onExtract,
    })
  }

  return {
    itemRef,
    isVideo,
    isFolder,
    link,
    hasActressCover,
    hasVideoCover,
    isVideoCoverLoading,
    hasImagePreview,
    actressAsyncState,
    videoCoverResult,
    open,
    isIconUrl,
  }
}
