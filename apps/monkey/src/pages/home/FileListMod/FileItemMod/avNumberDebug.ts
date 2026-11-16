import type { App, WatchStopHandle } from 'vue'
import { createApp, h, reactive, watch } from 'vue'
import AvNumberDebug from '@/components/FileItem/AvNumberDebug'
import { useDebugMode } from '@/hooks/useDebugMode'
import mainStyles from '@/styles/main.css?inline'
import { FileItemModBase } from './base'

export class FileItemModAvNumberDebug extends FileItemModBase {
  private stop: WatchStopHandle | undefined
  private app: App | undefined
  private host: HTMLElement | undefined
  private observer: MutationObserver | undefined

  onLoad() {
    this.stop = watch(useDebugMode(), (enabled) => {
      this.clear()
      if (!enabled)
        return

      const host = document.createElement('span')
      host.dataset.appAvNumberDebugHost = ''
      host.style.display = 'inline-block'
      host.style.maxWidth = '100%'
      host.style.verticalAlign = 'middle'
      const shadow = host.attachShadow({ mode: 'open' })
      const style = document.createElement('style')
      style.textContent = mainStyles
      const root = document.createElement('span')
      const appRoot = document.getElementById('my-app')
      const props = reactive({ filename: this.itemNode.getAttribute('title') ?? '', class: 'ml-2 inline-block' })
      const update = () => {
        props.filename = this.itemNode.getAttribute('title') ?? ''
        root.dataset.theme = appRoot?.getAttribute('data-theme') ?? 'dark'
      }
      update()
      shadow.append(style, root)
      const target = this.itemNode.querySelector('.file-name-wrap, .file-name') ?? this.itemNode
      target.append(host)
      this.host = host
      this.app = createApp({ render: () => h(AvNumberDebug, props) })
      this.app.mount(root)
      this.observer = new MutationObserver(update)
      this.observer.observe(this.itemNode, { attributes: true, attributeFilter: ['title'] })
      if (appRoot)
        this.observer.observe(appRoot, { attributes: true, attributeFilter: ['data-theme'] })
    }, { immediate: true })
  }

  onDestroy() {
    this.stop?.()
    this.stop = undefined
    this.clear()
  }

  private clear() {
    this.observer?.disconnect()
    this.app?.unmount()
    this.host?.remove()
    this.observer = undefined
    this.app = undefined
    this.host = undefined
  }
}
