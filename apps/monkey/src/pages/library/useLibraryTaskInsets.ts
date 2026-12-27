import type { Ref } from 'vue'
import { watchPostEffect } from 'vue'
import { libraryUi } from './state'

export function useLibraryTaskInsets(scroll: Ref<HTMLElement | null>) {
  watchPostEffect((cleanup) => {
    const viewport = scroll.value
    const shell = viewport?.closest<HTMLElement>('[data-app-library-shell]')
    const dock = document.querySelector<HTMLElement>('[data-app-task-entry]')
    if (!viewport || !shell || !dock || libraryUi.immersive)
      return

    const update = () => {
      const rect = dock.getBoundingClientRect()
      // 任务抽屉暂时隐藏入口。保留末尾空间，避免浏览器夹紧滚动位置。
      if (!rect.width && document.querySelector('dialog[open]'))
        return

      const bounds = viewport.getBoundingClientRect()
      const overlap = rect.width > 0 && rect.height > 0
        && rect.top < bounds.bottom && rect.bottom > bounds.top
        && rect.left < bounds.right && rect.right > bounds.left
      const bottomInset = overlap ? Math.ceil(bounds.bottom - rect.top + 16) : 0
      const inlineInset = overlap ? Math.ceil(bounds.right - rect.left + 12) : 0
      shell.style.setProperty('--lib-task-scroll-inset', `${bottomInset}px`)
      shell.style.setProperty('--lib-task-inline-inset', `${inlineInset}px`)
      shell.toggleAttribute('data-library-task-visible', overlap)
    }

    // 恢复卡片位置前，片架须按任务入口留出最终宽度。
    update()
    const resize = new ResizeObserver(update)
    resize.observe(viewport)
    resize.observe(dock)

    cleanup(() => {
      resize.disconnect()
      shell.removeAttribute('data-library-task-visible')
      shell.style.removeProperty('--lib-task-scroll-inset')
      shell.style.removeProperty('--lib-task-inline-inset')
    })
  })
}
