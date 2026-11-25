import type { App } from 'vue'
import { bindMotionRoot } from '@115master/ui'
import { createApp } from 'vue'
import ExtVideoCover from '@/pages/home/components/ExtVideoCover'
import { FileListType, IvType } from '@/pages/home/types'
import mainStyles from '@/styles/main.css?inline'
import { userSettings } from '@/utils/userSettings'
import { FileItemModBase } from './base'

/**
 * FileItemMod 视频封面
 */
export class FileItemModVideoCover extends FileItemModBase {
  protected override readonly watchSettings = ['enableFilelistPreview', 'showOfficialMoviePreview'] as const

  private vueApp: App | null = null
  private container: HTMLDivElement | null = null
  private disposeMotion: (() => void) | undefined

  onLoad() {
    // 如果文件列表类型为网格，则不加载
    if (this.itemInfo.fileListType === FileListType.grid) {
      return
    }

    // 如果视频不是视频，则不加载
    if (this.itemInfo.attributes.iv !== IvType.Yes) {
      return
    }

    this.itemNode.classList.add('with-ext-video-cover')

    /** 创建容器元素 */
    const container = document.createElement('div')
    container.style.width = '100%'
    this.itemNode.append(container)
    this.container = container

    /** 创建 shadow DOM */
    const shadowRoot = container.attachShadow({ mode: 'open' })

    /** 在 shadow DOM 中添加样式 */
    const styleElement = document.createElement('style')
    styleElement.textContent = mainStyles
    shadowRoot.appendChild(styleElement)

    /** 在 shadow DOM 中创建挂载点，data-theme 跟随应用当前主题 */
    const root = document.createElement('div')
    root.className = 'ext-video-cover-root'
    const appRoot = document.getElementById('my-app')
    root.setAttribute('data-theme', appRoot?.getAttribute('data-theme') || 'dark')
    this.disposeMotion = bindMotionRoot(root)
    shadowRoot.appendChild(root)

    /** 创建并挂载 Vue 应用 */
    const app = createApp(ExtVideoCover, {
      pickCode: this.itemInfo.attributes.pick_code,
      sha1: this.itemInfo.attributes.sha1,
      duration: String(this.itemInfo.duration),
      listScrollBoxNode: this.itemInfo.listScrollBoxNode,
    })
    app.mount(root)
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
    this.itemNode.classList.remove('with-ext-video-cover')
  }

  protected override isEnabled(): boolean {
    return userSettings.value.enableFilelistPreview
      && !(this.itemInfo.avNumber && userSettings.value.showOfficialMoviePreview)
  }
}
