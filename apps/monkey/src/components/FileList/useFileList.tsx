import type { Share } from '@115master/drive115'
import type { ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'
import { watch } from 'vue'
import { useImagePreviewer } from '@/components/ImagePreviewer'

export function useFilePreview(props: {
  listData: Share.Entity.FilesItem[]
  active?: boolean
  createSource?: (item: Share.Entity.FilesItem) => ImagePreviewSource
}) {
  const previewer = useImagePreviewer()
  watch(() => props.active, (active) => {
    if (active === false)
      previewer.close()
  }, { flush: 'sync' })
  function preview(item: Share.Entity.FilesItem) {
    if (props.active === false)
      return
    previewer.open(props.listData, item, props.createSource?.(item))
  }
  return { preview, close: previewer.close }
}
