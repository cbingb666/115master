import { GM_openInTab } from '$'
import { Share } from '@115master/drive115'

import { IvType } from '@/pages/home/types'
import { goToPlayer } from '@/utils/route'
import { FileItemModBase } from './base'

/**
 * FileItemMod 点击播放
 */
export class FileItemModClickPlay extends FileItemModBase {
  private listeners?: AbortController

  /** 文件名节点 */
  get fileNameNode() {
    return (
      this.itemNode.querySelector('.file-thumb')
      ?? this.itemNode.querySelector('.file-name .name')
    )
  }

  /** 加载 */
  onLoad() {
    // 如果文件不是视频，则不进行操作
    if (this.itemInfo.attributes.iv !== IvType.Yes) {
      return
    }

    this.listeners = new AbortController()
    const { signal } = this.listeners
    this.fileNameNode?.addEventListener('click', event => this.handleClickPlayer(event), { signal, capture: true })
    this.itemNode.addEventListener('dblclick', event => this.handleClickPlayer(event), { signal })
    this.itemNode.addEventListener('auxclick', event => this.handleAuxclick(event), { signal })
  }

  onDestroy() {
    this.listeners?.abort()
    this.listeners = undefined
  }

  /** 中键文件115播放 */
  private handleAuxclick(e: MouseEvent) {
    if (e.button === 1) {
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      GM_openInTab(
        new URL(
          `/?pickcode=${this.itemInfo.attributes.pick_code}&share_id=0`,
          Share.CONSTANT.URL_115.VOD,
        ).href,
        { active: true },
      )
    }
  }

  /** 点击文件名 master 播放 */
  private handleClickPlayer(e: Event) {
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation()
    goToPlayer(
      {
        pickCode: this.itemInfo.attributes.pick_code,
      },
      true,
    )
  }
}
