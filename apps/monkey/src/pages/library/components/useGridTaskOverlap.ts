import type { Ref } from 'vue'
import { watchPostEffect } from 'vue'

export function useGridTaskOverlap(grid: Ref<HTMLElement | undefined>, items: Ref<readonly unknown[]>) {
  watchPostEffect((cleanup) => {
    const element = grid.value
    const dock = document.querySelector<HTMLElement>('[data-app-task-entry]')
    if (!items.value.length || !element || !dock || typeof IntersectionObserver === 'undefined')
      return
    const buttons = element.querySelectorAll<HTMLElement>('[data-action="play-film"]')
    let observer: IntersectionObserver | undefined
    function observe() {
      observer?.disconnect()
      if (!element || !dock)
        return
      const bounds = dock.getBoundingClientRect()
      if (element.clientWidth > 740 || !bounds.width || !bounds.height) {
        for (const button of buttons)
          button.removeAttribute('data-task-overlap')
        return
      }
      /** 只检测任务按钮所在的横带。快捷键水平换边不会反复触发进入、离开。 */
      const top = Math.max(0, bounds.top - 10)
      const bottom = Math.max(0, window.innerHeight - bounds.bottom - 6)
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const art = entry.target.parentElement
          entry.target.toggleAttribute('data-task-overlap', entry.isIntersecting && !!art && art.getBoundingClientRect().right > bounds.left)
        }
      }, { rootMargin: `-${top}px 0px -${bottom}px` })
      for (const button of buttons)
        observer.observe(button)
    }
    const size = new ResizeObserver(observe)
    size.observe(element)
    size.observe(dock)
    window.addEventListener('resize', observe)
    cleanup(() => {
      size.disconnect()
      observer?.disconnect()
      window.removeEventListener('resize', observe)
    })
  })
}
