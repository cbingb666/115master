import type { LibraryPosition } from './visitHistory'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, shallowRef, watch, watchPostEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { libraryVisitHistory, libraryVisitKey } from './visitHistory'

const reloadStorageKey = '115Master_library_home_scroll'

interface LibraryGrid {
  pageSize: number
  films: () => readonly { mediaKey: string }[]
  reloadUid: () => string | undefined
}

const cardSelector = '.lib-pcard[data-film], .lib-cwcard[data-film]'

function layoutTop(el: HTMLElement) {
  let top = 0
  for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null)
    top += node.offsetTop
  return top
}

function capturePosition(scroll: HTMLElement, clicked: HTMLElement | undefined, resultLimit?: number): LibraryPosition {
  const rails: LibraryPosition['rails'] = {}
  const viewport = scroll.getBoundingClientRect()
  const cards = [...scroll.querySelectorAll<HTMLElement>(cardSelector)]
  let anchor: LibraryPosition['anchor']
  for (const rail of scroll.querySelectorAll<HTMLElement>('[data-rail-id]')) {
    const bounds = rail.getBoundingClientRect()
    const visible = (el: HTMLElement) => {
      const box = el.getBoundingClientRect()
      return box.left < bounds.right && box.right > bounds.left
    }
    const card = clicked && rail.contains(clicked) && visible(clicked)
      ? clicked
      : cards.find(el => el.parentElement === rail && visible(el))
    const id = rail.dataset.railId!
    rails[id] = {
      left: rail.scrollLeft,
      anchor: card ? { film: card.dataset.film!, offset: card.getBoundingClientRect().left - bounds.left } : undefined,
    }
  }
  if (scroll.scrollTop > 0) {
    const card = [clicked, ...cards].find((el) => {
      if (!el || !scroll.contains(el))
        return false
      const box = el.getBoundingClientRect()
      const rail = el.parentElement?.closest<HTMLElement>('[data-rail-id]')?.getBoundingClientRect()
      return box.bottom > viewport.top && box.top < viewport.bottom
        && (!rail || (box.left < rail.right && box.right > rail.left))
    })
    if (card) {
      anchor = {
        film: card.dataset.film!,
        rail: card.parentElement?.closest<HTMLElement>('[data-rail-id]')?.dataset.railId,
        offset: layoutTop(card) - layoutTop(scroll) - scroll.scrollTop,
      }
    }
  }
  return { top: scroll.scrollTop, anchor, rails, resultLimit }
}

function restorePosition(scroll: HTMLElement, saved: LibraryPosition) {
  const cards = [...scroll.querySelectorAll<HTMLElement>(cardSelector)]
  for (const rail of scroll.querySelectorAll<HTMLElement>('[data-rail-id]')) {
    const position = saved.rails[rail.dataset.railId!]
    if (!position)
      continue
    const anchor = position.anchor
    const card = anchor && cards.find(el => el.dataset.film === anchor.film && el.parentElement === rail)
    const left = card
      ? rail.scrollLeft + card.getBoundingClientRect().left - rail.getBoundingClientRect().left - anchor.offset
      : position.left
    rail.scrollTo({ left, behavior: 'instant' })
  }
  const anchor = saved.anchor
  const card = anchor && cards.find(el => el.dataset.film === anchor.film && el.parentElement?.closest<HTMLElement>('[data-rail-id]')?.dataset.railId === anchor.rail)
  const top = card
    ? layoutTop(card) - layoutTop(scroll) - anchor.offset
    : saved.top
  scroll.scrollTo({ top, behavior: 'instant' })
}

export function useLibraryPosition(ready: () => boolean, grid?: LibraryGrid) {
  const route = useRoute()
  const history = libraryVisitHistory(useRouter())
  const visit = computed(() => history?.active.value)
  const scrollKey = computed(() => visit.value?.id ?? libraryVisitKey(route))
  const scroll = shallowRef<HTMLElement | null>(null)
  const pending = shallowRef<LibraryPosition>()
  const resultLimit = ref(grid?.pageSize ?? 0)
  let clicked: HTMLElement | undefined
  let renderedKey: string | number | undefined

  watch(scrollKey, () => {
    clicked = undefined
    pending.value = visit.value?.position
    resultLimit.value = pending.value?.resultLimit ?? grid?.pageSize ?? 0
  }, { immediate: true, flush: 'sync' })

  if (grid) {
    const startupPath = route.fullPath
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (navigation?.type === 'reload' && history?.isStartupEntry(startupPath)) {
      watch(grid.reloadUid, (uid) => {
        if (!uid || route.fullPath !== startupPath || !history.isStartupEntry(startupPath))
          return
        try {
          const saved = JSON.parse(sessionStorage.getItem(reloadStorageKey) ?? 'null')
          sessionStorage.removeItem(reloadStorageKey)
          if (!pending.value && saved?.uid === uid && saved?.path === startupPath && Number.isFinite(saved.top)) {
            resultLimit.value = Number.isSafeInteger(saved.limit) ? Math.max(grid.pageSize, saved.limit) : grid.pageSize
            pending.value = { top: saved.top, rails: {}, resultLimit: resultLimit.value }
          }
        }
        catch {}
      }, { immediate: true, flush: 'sync' })
    }

    useEventListener(window, 'pagehide', () => {
      const uid = grid.reloadUid()
      const el = scroll.value
      if (!uid || !el || pending.value)
        return
      try {
        sessionStorage.setItem(reloadStorageKey, JSON.stringify({
          uid,
          path: route.fullPath,
          top: el.scrollTop,
          limit: resultLimit.value,
        }))
      }
      catch {}
    })
  }

  const displayedLimit = computed(() => {
    const anchor = pending.value?.anchor
    const index = grid && anchor && !anchor.rail ? grid.films().findIndex(film => film.mediaKey === anchor.film) : -1
    return grid ? Math.max(resultLimit.value, Math.ceil((index + 1) / grid.pageSize) * grid.pageSize) : resultLimit.value
  })

  watchPostEffect(() => {
    const key = scrollKey.value
    const el = scroll.value
    const snapshot = pending.value
    if (!el || (snapshot && !ready()))
      return
    if (!snapshot) {
      if (renderedKey !== key)
        el.scrollTop = 0
      renderedKey = key
      return
    }
    // 横排挂载后才测量溢出并渲染箭头，这会改变区块高度。
    void nextTick(() => {
      if (pending.value !== snapshot || scrollKey.value !== key || scroll.value !== el || !ready())
        return
      restorePosition(el, snapshot)
      resultLimit.value = displayedLimit.value
      pending.value = undefined
      renderedKey = key
    })
  })

  history?.attach(() => {
    if (scroll.value && !pending.value && renderedKey === scrollKey.value)
      return capturePosition(scroll.value, clicked, grid ? resultLimit.value : undefined)
  })

  useEventListener(scroll, 'click', (event) => {
    clicked = event.target instanceof Element ? event.target.closest<HTMLElement>(cardSelector) ?? undefined : undefined
  }, { capture: true })

  return { scroll, scrollKey, restoring: computed(() => Boolean(pending.value)), resultLimit, displayedLimit }
}
