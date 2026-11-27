import { createApp } from 'vue'
import ExtVideoCover from '@/pages/home/components/ExtVideoCover'
import { FileListType, IvType } from '@/pages/home/types'
import { userSettings } from '@/utils/userSettings'
import { FileItemModBase } from './base'
import { mountFileItemPreview } from './mountFileItemPreview'

/**
 * FileItemMod 视频封面
 */
export class FileItemModVideoCover extends FileItemModBase {
  protected override readonly watchSettings = ['enableFilelistPreview', 'showOfficialMoviePreview'] as const

  private disposePreview: (() => void) | undefined

  onLoad() {
    // 如果文件列表类型为网格，则不加载
    if (this.itemInfo.fileListType === FileListType.grid) {
      return
    }

    // 如果视频不是视频，则不加载
    if (this.itemInfo.attributes.iv !== IvType.Yes) {
      return
    }

    this.disposePreview = mountFileItemPreview({
      itemNode: this.itemNode,
      itemClassName: 'with-ext-video-cover',
      rootClassName: 'ext-video-cover-root',
      createVueApp: () => createApp(ExtVideoCover, {
        pickCode: this.itemInfo.attributes.pick_code,
        sha1: this.itemInfo.attributes.sha1,
        duration: String(this.itemInfo.duration),
        listScrollBoxNode: this.itemInfo.listScrollBoxNode,
      }),
    })
  }

  onDestroy() {
    const disposePreview = this.disposePreview
    this.disposePreview = undefined
    disposePreview?.()
  }

  protected override isEnabled(): boolean {
    return userSettings.value.enableFilelistPreview
      && !(this.itemInfo.avNumber && userSettings.value.showOfficialMoviePreview)
  }
}
