import { watch } from 'vue'

const ROOT_FILE_SCROLL_ATTRIBUTE = 'data-app-file-scroll-active'
let activeViewCount = 0

export function useRootFileScroll(isActive: () => boolean): void {
  watch(isActive, (active, _previous, onCleanup) => {
    if (!active)
      return

    const root = document.documentElement
    activeViewCount++
    if (activeViewCount === 1)
      root.setAttribute(ROOT_FILE_SCROLL_ATTRIBUTE, '')

    onCleanup(() => {
      activeViewCount--
      if (activeViewCount === 0)
        root.removeAttribute(ROOT_FILE_SCROLL_ATTRIBUTE)
    })
  }, { immediate: true })
}
