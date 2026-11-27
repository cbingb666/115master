import { createApp } from 'vue'
import ExtInfo from '@/pages/home/components/ExtInfo'
import { FileListType, FileType, IvType } from '@/pages/home/types'
import { userSettings } from '@/utils/userSettings'
import { FileItemModBase } from './base'
import { mountFileItemPreview } from './mountFileItemPreview'

/**
 * FileItemMod 扩展信息
 */
export class FileItemModExtInfo extends FileItemModBase {
  protected override readonly watchSettings = ['enableFilelistPreview', 'showOfficialMoviePreview'] as const

  private disposePreview: (() => void) | undefined

  onLoad() {
    // 如果文件列表类型为网格，则不加载扩展信息
    if (this.itemInfo.fileListType === FileListType.grid) {
      return
    }

    // 如果视频不可播放且不是文件夹，则不加载扩展信息
    if (
      this.itemInfo.attributes.iv !== IvType.Yes
      && this.itemInfo.attributes.file_type !== FileType.folder
    ) {
      return
    }

    const { avNumber } = this.itemInfo
    // 如果视频没有番号，则不加载扩展信息
    if (!avNumber) {
      return
    }

    this.disposePreview = mountFileItemPreview({
      itemNode: this.itemNode,
      itemClassName: 'with-ext-info',
      rootClassName: 'ext-info-root',
      createVueApp: () => createApp(ExtInfo, { avNumber }),
    })
  }

  onDestroy() {
    const disposePreview = this.disposePreview
    this.disposePreview = undefined
    disposePreview?.()
  }

  protected override isEnabled(): boolean {
    return userSettings.value.enableFilelistPreview
      && userSettings.value.showOfficialMoviePreview
  }
}
