import type { Ref } from 'vue'
import { watchPostEffect } from 'vue'

export function useLibraryShell(shell: Ref<HTMLElement | undefined>, enabled: () => boolean) {
  watchPostEffect((cleanup) => {
    const root = shell.value
    if (!root || !enabled())
      return

    const sider = root.querySelector<HTMLElement>('[data-app-sider]')
    const dock = document.querySelector<HTMLElement>('[data-app-task-entry]')
    let frame = 0
    let followsPosters = false

    function update() {
      frame = 0
      if (!root)
        return
      const scroll = root.querySelector<HTMLElement>('[data-app-library-scroll]')
      const bounds = scroll?.getBoundingClientRect()
      const hero = scroll?.querySelector('.lib-hero__bg:not(.lib-hero-crossfade-leave-active)[style*="background-image"], .lib-dt-hero__bg[style*="background-image"]')
      followsPosters = false
      let art = ''
      let artOffset = 0
      if (scroll && bounds && sider?.offsetWidth) {
        if (hero && hero.getBoundingClientRect().bottom > bounds.top) {
          art = getComputedStyle(hero).backgroundImage
          artOffset = -scroll.scrollTop
        }
        else {
          followsPosters = true
          const posters = scroll.querySelectorAll<HTMLImageElement>('.lib-cover__image.is-loaded')
          for (const poster of posters) {
            const rect = poster.getBoundingClientRect()
            if (rect.bottom <= bounds.top || rect.top >= bounds.bottom || rect.left >= bounds.left + bounds.width / 2 || rect.right <= bounds.left)
              continue
            art = `url(${JSON.stringify(poster.currentSrc)})`
            artOffset = rect.top - bounds.top
            break
          }
        }
      }
      const rect = dock?.getBoundingClientRect()
      const overlap = bounds && rect && rect.width > 0 && rect.height > 0
        && rect.top < bounds.bottom && rect.bottom > bounds.top
        && rect.left < bounds.right && rect.right > bounds.left
      const bottomInset = overlap ? Math.ceil(bounds.bottom - rect.top + 16) : 0
      const inlineInset = overlap ? Math.ceil(bounds.right - rect.left + 12) : 0
      const keepSpace = !rect?.width && document.querySelector('dialog[open]')

      sider?.style.setProperty('--lib-sider-art', art)
      sider?.style.setProperty('--lib-sider-art-offset', `${artOffset}px`)
      root.toggleAttribute('data-library-spill', Boolean(art && art !== 'none'))
      // 任务抽屉暂时隐藏入口。保留末尾空间，避免浏览器夹紧滚动位置。
      if (!keepSpace) {
        root.style.setProperty('--lib-task-scroll-inset', `${bottomInset}px`)
        root.style.setProperty('--lib-task-inline-inset', `${inlineInset}px`)
        root.toggleAttribute('data-library-task-visible', bottomInset > 0)
      }
    }

    function schedule() {
      if (!frame)
        frame = requestAnimationFrame(update)
    }

    function onScroll(event: Event) {
      // 横向片架不会改变任务入口的位置，仅在侧栏取色跟随海报时重算。
      if (!followsPosters && event.target instanceof HTMLElement && event.target.hasAttribute('data-rail-id'))
        return
      schedule()
    }

    const mutation = new MutationObserver((records) => {
      if (records.some(record => record.target !== root && !(record.target === sider && record.attributeName === 'style')))
        schedule()
    })
    mutation.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] })
    const resize = new ResizeObserver(schedule)
    resize.observe(root)
    if (dock)
      resize.observe(dock)
    root.addEventListener('scroll', onScroll, { capture: true, passive: true })
    schedule()

    cleanup(() => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutation.disconnect()
      root.removeEventListener('scroll', onScroll, true)
      root.removeAttribute('data-library-spill')
      root.removeAttribute('data-library-task-visible')
      sider?.style.removeProperty('--lib-sider-art')
      sider?.style.removeProperty('--lib-sider-art-offset')
      root.style.removeProperty('--lib-task-scroll-inset')
      root.style.removeProperty('--lib-task-inline-inset')
    })
  })
}
