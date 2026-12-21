import type { Ref } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'

const pickupDistance = 6
const edgeDistance = 32
const maxScrollSpeed = 0.65

interface Press {
  handle: HTMLButtonElement
  pointerId: number
  sourceIndex: number
  startY: number
  startListTop: number
  x: number
  y: number
}

interface Slot {
  id: string
  top: number
  middle: number
}

interface Preview {
  targetIndex: number
  offset: number
  canDrop: boolean
}

interface PendingSort {
  kind: 'pending'
  press: Press
}

interface DraggingSort {
  kind: 'dragging'
  press: Press
  slots: Slot[]
  preview: Preview
}

interface SettlingSort {
  kind: 'settling'
  sourceIndex: number
  slots: Slot[]
  preview: Preview
}

function pickTarget(slots: Slot[], sourceIndex: number, center: number) {
  let index = sourceIndex
  while (index > 0 && center <= slots[index - 1].middle)
    index--
  while (index < slots.length - 1 && center >= slots[index + 1].middle)
    index++
  return index
}

function releasePointer({ handle, pointerId }: Press) {
  if (handle.hasPointerCapture(pointerId))
    handle.releasePointerCapture(pointerId)
}

export function useListSort(options: {
  ids: () => string[]
  expanded: Readonly<Ref<boolean>>
  move: (sourceId: string, targetId: string) => void | Promise<void>
}) {
  const list = ref<HTMLUListElement>()
  const viewport = ref<HTMLElement>()
  const state = shallowRef<PendingSort | DraggingSort | SettlingSort>()
  const phase = computed(() => state.value?.kind)
  const reducedMotion = useReducedMotion()
  let frame = 0
  let lastFrame = 0

  function stopScroll() {
    if (frame)
      cancelAnimationFrame(frame)
    frame = 0
    lastFrame = 0
  }

  function clear() {
    const current = state.value
    state.value = undefined
    stopScroll()
    if (current && current.kind !== 'settling')
      releasePointer(current.press)
  }

  function getDragBounds({ x, y }: Press) {
    const scroller = viewport.value
    const items = list.value
    if (!scroller || !items)
      return
    const bounds = items.getBoundingClientRect()
    const view = scroller.getBoundingClientRect()
    const top = Math.max(0, view.top + scroller.clientTop)
    const bottom = Math.min(window.innerHeight, view.top + scroller.clientTop + scroller.clientHeight)
    if (!bounds.width || top >= bottom)
      return

    return {
      listTop: bounds.top,
      listBottom: bounds.bottom,
      top,
      bottom,
      canDrop: x >= Math.max(bounds.left, view.left) && x <= Math.min(bounds.right, view.right)
        && y >= Math.max(top, bounds.top) && y <= Math.min(bottom, bounds.bottom),
    }
  }

  function getPreview(press: Press, slots: Slot[], bounds: ReturnType<typeof getDragBounds>): Preview {
    const source = slots[press.sourceIndex]
    const travel = bounds ? press.y - press.startY + press.startListTop - bounds.listTop : 0
    const offset = Math.max(slots[0].top - source.top, Math.min(travel, slots[slots.length - 1].top - source.top))
    const canDrop = bounds?.canDrop ?? false

    return {
      targetIndex: canDrop ? pickTarget(slots, press.sourceIndex, source.middle + travel) : press.sourceIndex,
      offset,
      canDrop,
    }
  }

  function autoScroll(time: number) {
    const current = state.value
    if (current?.kind !== 'dragging')
      return

    const scroller = viewport.value
    const { press, slots } = current
    let bounds = getDragBounds(press)
    if (!scroller || !bounds) {
      clear()
      return
    }

    const elapsed = lastFrame ? Math.min(time - lastFrame, 32) : 16
    lastFrame = time
    if (bounds.canDrop) {
      const edge = Math.min(edgeDistance, (bounds.bottom - bounds.top) / 3)
      const fromTop = press.y - bounds.top
      const fromBottom = bounds.bottom - press.y
      const scrollTop = scroller.scrollTop
      if (fromTop < edge && bounds.listTop < bounds.top) {
        const distance = Math.max(1, (1 - fromTop / edge) * maxScrollSpeed * elapsed)
        scroller.scrollTop -= Math.min(bounds.top - bounds.listTop, distance)
      }
      else if (fromBottom < edge && bounds.listBottom > bounds.bottom) {
        const distance = Math.max(1, (1 - fromBottom / edge) * maxScrollSpeed * elapsed)
        scroller.scrollTop += Math.min(bounds.listBottom - bounds.bottom, distance)
      }
      if (scrollTop !== scroller.scrollTop)
        bounds = getDragBounds(press)
    }

    const preview = getPreview(press, slots, bounds)
    if (preview.targetIndex !== current.preview.targetIndex || preview.offset !== current.preview.offset || preview.canDrop !== current.preview.canDrop)
      state.value = { ...current, preview }
    frame = requestAnimationFrame(autoScroll)
  }

  function start(sourceIndex: number, event: PointerEvent) {
    const handle = event.currentTarget
    const items = list.value
    if (state.value || !options.expanded.value || !items || items.children.length < 2
      || !event.isPrimary || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || !(handle instanceof HTMLButtonElement) || !handle.setPointerCapture) {
      return
    }

    handle.setPointerCapture(event.pointerId)
    handle.focus({ preventScroll: true })
    event.preventDefault()
    state.value = {
      kind: 'pending',
      press: {
        handle,
        sourceIndex,
        pointerId: event.pointerId,
        startY: event.clientY,
        startListTop: items.getBoundingClientRect().top,
        x: event.clientX,
        y: event.clientY,
      },
    }
  }

  function move(event: PointerEvent) {
    const current = state.value
    if (!current || current.kind === 'settling' || current.press.pointerId !== event.pointerId)
      return

    const { press } = current
    press.x = event.clientX
    press.y = event.clientY
    if (current.kind === 'dragging' || Math.abs(press.y - press.startY) < pickupDistance)
      return

    const items = list.value
    const ids = options.ids()
    if (!items || items.children.length !== ids.length || !ids[press.sourceIndex]) {
      clear()
      return
    }

    /** 只移动行内容，拖动期间继续用列表项原来的位置判定落点。 */
    const listTop = items.getBoundingClientRect().top
    const slots = Array.from(items.children, (row, index) => {
      const bounds = row.getBoundingClientRect()
      const top = bounds.top - listTop
      return { id: ids[index], top, middle: top + bounds.height / 2 }
    })
    state.value = {
      kind: 'dragging',
      press,
      slots,
      preview: getPreview(press, slots, getDragBounds(press)),
    }
    frame = requestAnimationFrame(autoScroll)
  }

  async function finish(settling: SettlingSort) {
    if (!reducedMotion.value) {
      await nextTick()
      if (state.value !== settling)
        return
      const transitions = list.value?.getAnimations?.({ subtree: true }).filter(animation =>
        'transitionProperty' in animation && animation.transitionProperty === 'transform')
      if (transitions?.length)
        await Promise.allSettled(transitions.map(animation => animation.finished))
    }
    if (state.value !== settling)
      return

    /** 同一次渲染内提交顺序并清除预览位移。 */
    state.value = undefined
    const { sourceIndex, slots, preview } = settling
    if (preview.canDrop && preview.targetIndex !== sourceIndex)
      void options.move(slots[sourceIndex].id, slots[preview.targetIndex].id)
  }

  function settle(current: DraggingSort | SettlingSort, targetIndex: number, canDrop: boolean) {
    const sourceIndex = current.kind === 'dragging' ? current.press.sourceIndex : current.sourceIndex
    const { slots } = current
    const settling: SettlingSort = {
      kind: 'settling',
      sourceIndex,
      slots,
      preview: { targetIndex, offset: slots[targetIndex].top - slots[sourceIndex].top, canDrop },
    }
    state.value = settling
    stopScroll()
    if (current.kind === 'dragging')
      releasePointer(current.press)
    void finish(settling)
  }

  function drop(event: PointerEvent) {
    const current = state.value
    if (!current || current.kind === 'settling' || current.press.pointerId !== event.pointerId)
      return

    if (current.kind === 'pending') {
      clear()
      return
    }

    current.press.x = event.clientX
    current.press.y = event.clientY
    const preview = getPreview(current.press, current.slots, getDragBounds(current.press))
    settle(current, preview.targetIndex, preview.canDrop)
  }

  function cancel(event?: PointerEvent) {
    const current = state.value
    if (!current || (event && (current.kind === 'settling' || current.press.pointerId !== event.pointerId)))
      return

    if (current.kind === 'pending')
      clear()
    else if (current.kind === 'dragging')
      settle(current, current.press.sourceIndex, false)
    else if (current.preview.canDrop)
      settle(current, current.sourceIndex, false)
  }

  useEventListener(window, 'keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing && state.value) {
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
  }, { capture: true })
  useEventListener(window, 'blur', clear)
  watch(options.expanded, (expanded) => {
    if (!expanded)
      clear()
  }, { flush: 'sync' })
  watch(options.ids, (ids, previous) => {
    if (ids.length !== previous.length || ids.some((id, index) => id !== previous[index]))
      clear()
  }, { flush: 'sync' })
  onBeforeUnmount(clear)

  function row(index: number) {
    const current = state.value
    if (!current)
      return

    const sourceIndex = current.kind === 'settling' ? current.sourceIndex : current.press.sourceIndex
    const source = index === sourceIndex
    if (current.kind === 'pending')
      return { source }

    const { targetIndex, canDrop } = current.preview
    const slot = canDrop && index === targetIndex
    if (source)
      return { source, slot, position: targetIndex, offset: current.preview.offset }

    const shift = index > sourceIndex && index <= targetIndex
      ? -1
      : index < sourceIndex && index >= targetIndex ? 1 : 0
    const offset = shift ? current.slots[index + shift].top - current.slots[index].top : 0
    return { source, slot, position: index + shift, offset }
  }

  return { list, viewport, phase, row, start, move, drop, cancel }
}
