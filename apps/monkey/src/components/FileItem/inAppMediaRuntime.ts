import type { Share } from '@115master/drive115'
import { useImagePreviewer } from '@/components/ImagePreviewer'
import { useFilmGallery } from '@/components/ImagePreviewer/useFilmGallery'
import { useActressAvatar, useActressAvatars } from '@/hooks/useActressAvatar'
import { isVideoCoverNotTranscodedError, useSmartVideoCover } from '@/hooks/useVideoCover'
import { prepareVideoIntent } from '@/pages/video/data/videoOpenIntent'
import { openVideoFromPreview } from '@/pages/video/data/videoPreviewHandoff'
import AvNumberDebug from './AvNumberDebug'
import FileItemVideoPreview from './FileItemVideoPreview'
import { registerFileItemMediaRuntime } from './mediaRuntime'

let initialized = false

/** 注册站内文件项媒体能力（视频封面、悬浮快览、原图预览、演员头像、番号调试）；站外目录选择不加载此模块。 */
export function ensureInAppFileItemMediaRuntime(): void {
  if (initialized)
    return
  initialized = true
  registerFileItemMediaRuntime({
    useSmartVideoCover: (options, config) => useSmartVideoCover(options, config),
    isVideoCoverNotTranscodedError,
    prepareVideoIntent,
    openVideoFromPreview,
    FileItemVideoPreview,
    AvNumberDebug,
    useSingleImagePreview() {
      const previewer = useImagePreviewer()
      return (item: Share.Entity.FilesItem) => previewer.open([item], item)
    },
    useActressAvatar,
    useActressAvatars,
    useFilmGallery,
  })
}

ensureInAppFileItemMediaRuntime()
