import type { Ref } from 'vue'
import type { LibraryPosition, LibraryResultWindow } from './visitHistory'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, shallowRef, watch, watchPostEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { libraryVisitHistory, libraryVisitKey } from './visitHistory'

const reloadStorageKey = '115Master_library_home_scroll'

interface LibraryGrid {
  active: () => boolean
  mode: Ref<DriveListMode>
  size: Ref<number>
  films: () => readonly { mediaKey: string }[]
  reloadUid: () => string | undefined
}

const returnFocusSelector = '[data-library-return-focus]'
const cardSelector = '.lib-pcard[data-film], .lib-cwcard[data-film]'

function layoutTop(el: HTMLElement) {
  let top = 0
  for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null)
    top += node.offsetTop
  return top
}

function capturePosition(scroll: HTMLElement, trigger: HTMLElement | undefined, anchorVisibleCard: boolean, results?: LibraryResultWindow): LibraryPosition {
  const clicked = trigger?.closest<HTMLElement>(cardSelector)
  const control = trigger?.dataset.libraryReturnFocus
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
    const card = clicked?.dataset.film && rail.contains(clicked) && visible(clicked)
      ? clicked
      : cards.find(el => el.parentElement === rail && visible(el))
    const id = rail.dataset.railId!
    rails[id] = {
      left: rail.scrollLeft,
      anchor: card ? { film: card.dataset.film!, offset: card.getBoundingClientRect().left - bounds.left } : undefined,
    }
  }
  if (scroll.scrollTop > 0 && !control && (clicked || anchorVisibleCard)) {
    const card = [clicked, ...cards].find((el) => {
      if (!el?.dataset.film || !scroll.contains(el))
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
  const focus = control
    ? { control }
    : clicked?.dataset.film
      ? { film: clicked.dataset.film, rail: clicked.closest<HTMLElement>('[data-rail-id]')?.dataset.railId, play: trigger?.dataset.action === 'play-film' }
      : undefined
  const viewportSize = { width: scroll.clientWidth, height: scroll.clientHeight }
  return { top: scroll.scrollTop, viewportSize, anchor, rails, results, focus }
}

function restorePosition(scroll: HTMLElement, saved: LibraryPosition): HTMLElement | undefined {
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
  return restoreScroll(scroll, saved, cards)
}

function findFocus(scroll: HTMLElement, focus: LibraryPosition['focus'], cards: HTMLElement[]) {
  if (focus && 'control' in focus)
    return [...scroll.querySelectorAll<HTMLElement>(returnFocusSelector)].find(el => el.dataset.libraryReturnFocus === focus.control)
  if (focus) {
    const card = cards.find(el => el.dataset.film === focus.film && el.closest<HTMLElement>('[data-rail-id]')?.dataset.railId === focus.rail)
    if (focus.play) {
      const play = card?.querySelector<HTMLButtonElement>('[data-action="play-film"]:enabled')
      if (play)
        return play
    }
    return card?.querySelector<HTMLButtonElement>('[data-action="open-film"]') ?? undefined
  }
}

function restoreScroll(scroll: HTMLElement, saved: LibraryPosition, cards = [...scroll.querySelectorAll<HTMLElement>(cardSelector)]) {
  const anchor = saved.anchor
  const card = anchor && cards.find(el => el.dataset.film === anchor.film && el.parentElement?.closest<HTMLElement>('[data-rail-id]')?.dataset.railId === anchor.rail)
  const top = card
    ? layoutTop(card) - layoutTop(scroll) - anchor.offset
    : saved.top
  scroll.scrollTo({ top, behavior: 'instant' })
  const focus = findFocus(scroll, saved.focus, cards)
  const viewport = saved.viewportSize
  // 旋转或缩窄窗口后，原先的像素位置可能把焦点留在视口外。
  if (focus && viewport && (viewport.width !== scroll.clientWidth || viewport.height !== scroll.clientHeight)) {
    /** 海报比可用高度更高时，从下方滚回也要露出片名。 */
    const block = focus.getBoundingClientRect().bottom > scroll.getBoundingClientRect().bottom ? 'end' : 'nearest'
    focus.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' })
  }
  return focus
}

export function useLibraryPosition(ready: () => boolean, grid?: LibraryGrid) {
  const route = useRoute()
  const history = libraryVisitHistory(useRouter())
  const visit = computed(() => history?.active.value)
  const scrollKey = computed(() => visit.value?.id ?? libraryVisitKey(route))
  const scroll = shallowRef<HTMLElement | null>(null)
  const pending = shallowRef<LibraryPosition>()
  const mode = grid?.mode ?? ref<DriveListMode>('pagination')
  const size = grid?.size ?? ref(1)
  const batch = ref(1)
  let clicked: HTMLElement | undefined
  let renderedKey: string | number | undefined
  let restoredTop: number | undefined

  function resetScroll() {
    if (scroll.value)
      scroll.value.scrollTop = 0
  }

  function compatible(saved: LibraryPosition) {
    if (!grid?.active())
      return true
    return saved.results?.mode === mode.value && saved.results?.size === size.value
  }

  watch(scrollKey, () => {
    clicked = undefined
    restoredTop = undefined
    const saved = visit.value?.position
    pending.value = saved && compatible(saved) ? saved : undefined
    batch.value = 1
    if (!pending.value && scroll.value?.scrollTop)
      resetScroll()
  }, { immediate: true, flush: 'sync' })

  watch([mode, size], () => {
    if (!grid?.active())
      return
    pending.value = undefined
    restoredTop = undefined
    batch.value = 1
    resetScroll()
  }, { flush: 'sync' })

  const startupPath = route.fullPath
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  if (grid && navigation?.type === 'reload' && history?.isStartupEntry(startupPath)) {
    watch(grid.reloadUid, (uid) => {
      if (!uid || route.fullPath !== startupPath || !history.isStartupEntry(startupPath))
        return
      try {
        const saved = JSON.parse(sessionStorage.getItem(reloadStorageKey) ?? 'null')
        sessionStorage.removeItem(reloadStorageKey)
        if (!pending.value && saved?.uid === uid && saved?.path === startupPath && Number.isFinite(saved.top)) {
          const results = saved.results
          const snapshot: LibraryPosition = {
            top: saved.top,
            rails: {},
            results: Number.isSafeInteger(results?.batch) && results.batch > 0 ? results : undefined,
          }
          if (compatible(snapshot))
            pending.value = snapshot
        }
      }
      catch {}
    }, { immediate: true, flush: 'sync' })
  }

  const pageCount = computed(() => Math.max(1, Math.ceil((grid?.films().length ?? 0) / size.value)))
  const displayedBatch = computed(() => {
    const saved = pending.value
    const requested = saved?.results?.batch ?? batch.value
    const anchor = saved?.anchor
    const index = grid && anchor && !anchor.rail ? grid.films().findIndex(film => film.mediaKey === anchor.film) : -1
    const anchorBatch = Math.floor(index / size.value) + 1
    const restored = mode.value === 'infinite' ? Math.max(requested, anchorBatch) : anchorBatch || requested
    return Math.min(restored, pageCount.value)
  })
  const start = computed(() => mode.value === 'infinite' ? 0 : (displayedBatch.value - 1) * size.value)
  const end = computed(() => displayedBatch.value * size.value)

  watch([pageCount, ready], ([count, isReady]) => {
    if (isReady && batch.value > count)
      batch.value = count
  })

  function setBatch(next: number) {
    batch.value = Math.min(next, pageCount.value)
    if (mode.value === 'pagination')
      resetScroll()
  }

  function currentWindow(): LibraryResultWindow | undefined {
    if (scroll.value?.querySelector('[data-app-lib-result-grid]'))
      return { mode: mode.value, size: size.value, batch: batch.value }
  }

  useEventListener(window, 'pagehide', () => {
    const uid = grid?.reloadUid()
    const el = scroll.value
    if (!uid || !el || pending.value)
      return
    try {
      sessionStorage.setItem(reloadStorageKey, JSON.stringify({
        uid,
        path: route.fullPath,
        top: el.scrollTop,
        results: currentWindow(),
      }))
    }
    catch {}
  })

  watchPostEffect(() => {
    const key = scrollKey.value
    const el = scroll.value
    const snapshot = pending.value
    if (!el || (snapshot && !ready()))
      return
    if (!snapshot) {
      renderedKey = key
      return
    }
    // 横排挂载后才测量溢出并渲染箭头，这会改变区块高度。
    void nextTick(() => {
      if (pending.value !== snapshot || scrollKey.value !== key || scroll.value !== el || !ready())
        return
      const focus = restorePosition(el, snapshot)
      restoredTop = el.scrollTop
      batch.value = displayedBatch.value
      pending.value = undefined
      renderedKey = key
      if (focus) {
        void nextTick(() => {
          if (scrollKey.value === key && focus.isConnected)
            focus.focus({ preventScroll: true })
        })
      }
    })
  })

  history?.attach(() => {
    const el = scroll.value
    if (!el || pending.value || renderedKey !== scrollKey.value)
      return
    const position = capturePosition(el, clicked, !!grid, currentWindow())
    const uid = grid?.reloadUid()
    if (uid && el.querySelector('[data-app-lib-hero]')) {
      const keys = (selector: string) => [...el.querySelectorAll<HTMLElement>(selector)].map(node => node.dataset.film!)
      position.home = { uid, picks: keys('[data-action="hero-pick"][data-film]'), recent: keys('#rail-all [data-film]') }
    }
    return position
  })

  useEventListener(scroll, 'click', (event) => {
    clicked = event.target instanceof Element
      ? event.target.closest<HTMLElement>(`${returnFocusSelector}, [data-action="open-film"], [data-action="play-film"]`) ?? undefined
      : undefined
  }, { capture: true })

  function atRestoredPosition() {
    if (restoredTop === scroll.value?.scrollTop && restoredTop !== undefined)
      return true
    restoredTop = undefined
    return false
  }

  // 返回详情时，剧照和任务入口先后就绪，浏览器可能多次夹紧 scrollTop。
  // 只有实际的用户输入才应放弃这次尚未完成的恢复。
  if (!grid) {
    useEventListener(scroll, ['pointerdown', 'wheel', 'keydown'], () => {
      restoredTop = undefined
    }, { passive: true })
  }

  /** 剧照可能在首次定位后才撑开详情页。 */

  function realign() {
    const saved = visit.value?.position
    if (scroll.value && saved && restoredTop !== undefined && (!grid || atRestoredPosition())) {
      restoreScroll(scroll.value, saved)
      restoredTop = scroll.value.scrollTop
    }
  }

  return {
    scroll,
    scrollKey,
    atRestoredPosition,
    realign,
    restoring: computed(() => Boolean(pending.value)),
    restoreTop: computed(() => pending.value?.top),
    mode,
    size,
    displayedBatch,
    start,
    end,
    setBatch,
  }
}
