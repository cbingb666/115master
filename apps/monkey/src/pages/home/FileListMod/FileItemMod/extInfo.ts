import type { App } from 'vue'
import { bindMotionRoot } from '@115master/ui'
import { createApp } from 'vue'
import ExtInfo from '@/pages/home/components/ExtInfo'
import { FileListType, FileType, IvType } from '@/pages/home/types'
import mainStyles from '@/styles/main.css?inline'
import { userSettings } from '@/utils/userSettings'
import { FileItemModBase } from './base'

/**
 * FileItemMod 扩展信息
 */
export class FileItemModExtInfo extends FileItemModBase {
  protected override readonly watchSettings = ['enableFilelistPreview', 'showOfficialMoviePreview'] as const

  private vueApp: App | null = null
  private container: HTMLDivElement | null = null
  private disposeMotion: (() => void) | undefined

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

    // 如果视频没有番号，则不加载扩展信息
    if (!this.itemInfo.avNumber) {
      return
    }

    this.itemNode.classList.add('with-ext-info')

    /** 创建容器元素 */
    const extInfoContainer = document.createElement('div')
    extInfoContainer.style.width = '100%'
    this.itemNode.append(extInfoContainer)
    this.container = extInfoContainer

    /** 创建 shadow DOM */
    const shadowRoot = extInfoContainer.attachShadow({ mode: 'open' })

    /** 在 shadow DOM 中添加样式 */
    const styleElement = document.createElement('style')
    styleElement.textContent = mainStyles
    shadowRoot.appendChild(styleElement)

    /** 在 shadow DOM 中创建挂载点，data-theme 跟随应用当前主题 */
    const extInfoDom = document.createElement('div')
    extInfoDom.className = 'ext-info-root'
    const appRoot = document.getElementById('my-app')
    extInfoDom.setAttribute('data-theme', appRoot?.getAttribute('data-theme') || 'dark')
    this.disposeMotion = bindMotionRoot(extInfoDom)
    shadowRoot.appendChild(extInfoDom)

    /** 创建并挂载 Vue 应用 */
    const app = createApp(ExtInfo, {
      avNumber: this.itemInfo.avNumber,
    })
    app.mount(extInfoDom)
    this.vueApp = app
  }

  onDestroy() {
    this.disposeMotion?.()
    this.disposeMotion = undefined
    const app = this.vueApp
    this.vueApp = null
    app?.unmount()
    this.container?.remove()
    this.container = null
    this.itemNode.classList.remove('with-ext-info')
  }

  protected override isEnabled(): boolean {
    return userSettings.value.enableFilelistPreview
      && userSettings.value.showOfficialMoviePreview
  }
}
