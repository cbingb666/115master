import type { Share } from '@115master/drive115'
import type { ModalHandle } from '@115master/ui'
import type { MaybeRefOrGetter } from 'vue'
import type { FileInfoState, FileInfoTarget } from '@/components/FileInfo/types'
import { onScopeDispose, reactive, toValue, watch } from 'vue'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import FileInfo from '@/components/FileInfo/FileInfo'
import { imageUrl, isImageTarget, readImageDimensions } from '@/components/FileInfo/image'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId } from '@/utils/filesItem'

/** 各文件操作入口共用的只读属性窗口；状态只属于本次打开。 */
export function useFileInfoAction(
  active: MaybeRefOrGetter<boolean> = true,
  options: { keepPreviousVisible?: () => boolean } = {},
) {
  const modal = useAppModal()
  let current: { handle: ModalHandle, controller: AbortController } | undefined

  function closeInfo() {
    const previous = current
    current = undefined
    previous?.controller.abort()
    previous?.handle.close()
  }

  function showInfo(target: FileInfoTarget) {
    if (!toValue(active) || !target.id || target.id === '0')
      return
    closeInfo()
    const item = { ...target }
    const controller = new AbortController()
    const state = reactive<FileInfoState>({
      loading: true,
      video: item.fc === 1 && item.iv === 1 ? { loading: false } : undefined,
      image: isImageTarget(item) ? { loading: false } : undefined,
    })
    let pending = false

    async function loadImage() {
      const image = state.image
      if (!image || image.loading || controller.signal.aborted)
        return
      image.loading = true
      image.error = undefined
      try {
        const pickcode = state.data?.pick_code || item.pc
        if (!pickcode)
          throw new Error('缺少图片提取码，无法读取图片信息')
        const result = await drive115.image.getFilesImage({ pickcode }, controller.signal)
        if (controller.signal.aborted)
          return
        if (!result.state || !result.data)
          throw new Error(result.message || '读取图片信息失败，请重试')
        const originals = [...new Set([imageUrl(result.data.source_url), imageUrl(result.data.origin_url)].filter((url): url is string => Boolean(url)))]
        if (!originals.length)
          throw new Error('未提供原图地址，无法读取图片尺寸')
        for (const [index, url] of originals.entries()) {
          try {
            const dimensions = await readImageDimensions(url, controller.signal)
            if (!controller.signal.aborted)
              image.data = dimensions
            return
          }
          catch (error) {
            if (controller.signal.aborted || index === originals.length - 1)
              throw error
          }
        }
      }
      catch (error) {
        if (!controller.signal.aborted)
          image.error = error instanceof Error ? error.message : '读取图片信息失败，请重试'
      }
      finally {
        if (!controller.signal.aborted)
          image.loading = false
      }
    }

    async function loadVideo() {
      const video = state.video
      if (!video || video.loading || controller.signal.aborted)
        return
      video.loading = true
      video.error = undefined
      try {
        const pickcode = state.data?.pick_code || item.pc
        if (!pickcode)
          throw new Error('缺少视频提取码，无法读取视频信息')
        const result = await drive115.video.getFilesVideo({ pickcode, share_id: '0', local: '1' }, controller.signal)
        if (controller.signal.aborted)
          return
        if (!result.state)
          throw new Error(result.message || '读取视频信息失败，请重试')
        video.data = { play_long: result.play_long, width: result.width, height: result.height }
      }
      catch (error) {
        if (!controller.signal.aborted)
          video.error = error instanceof Error ? error.message : '读取视频信息失败，请重试'
      }
      finally {
        if (!controller.signal.aborted)
          video.loading = false
      }
    }

    async function load() {
      if (pending || controller.signal.aborted)
        return
      pending = true
      state.loading = true
      state.error = undefined
      try {
        const result = await drive115.file.getFileInfo({ cid: item.id }, controller.signal)
        if (controller.signal.aborted)
          return
        if (!result.state || !result.data)
          throw new Error(result.message || '读取文件信息失败，请重试')
        state.data = result.data
        if (result.data.file_category === 0) {
          state.video = undefined
          state.image = undefined
        }
        void loadVideo()
        void loadImage()
      }
      catch (error) {
        if (!controller.signal.aborted)
          state.error = error instanceof Error ? error.message : '读取文件信息失败，请重试'
      }
      finally {
        pending = false
        if (!controller.signal.aborted)
          state.loading = false
      }
    }

    const handle = modal.open({
      title: item.fc === 0 ? '文件夹信息' : '文件信息',
      keepPreviousVisible: options.keepPreviousVisible?.(),
      size: 'lg',
      inset: false,
      history: true,
      showConfirm: false,
      showCancel: false,
      onCancel: () => controller.abort(),
      content: () => <FileInfo item={item} state={state} closable onRetry={load} onRetryVideo={loadVideo} onRetryImage={loadImage} onClose={closeInfo} onNavigate={(cid: string) => router.push({ name: 'drive', params: { cid: cid === '0' ? '' : cid } })} />,
    })
    current = { handle, controller }
    void handle.closed.then(() => {
      controller.abort()
      if (current?.handle === handle)
        current = undefined
    }, () => controller.abort())
    void load()
  }

  function showItemInfo(item: Share.Entity.FilesItem) {
    showInfo({ id: getFilesItemId(item), n: item.n, fc: item.fc, ico: item.ico, iv: item.iv, pc: item.pc, u: item.u })
  }

  watch(() => toValue(active), (active) => {
    if (!active)
      closeInfo()
  }, { flush: 'sync' })
  onScopeDispose(closeInfo)

  return { showInfo, showItemInfo, closeInfo }
}
