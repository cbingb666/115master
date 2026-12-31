import type { PropType } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { useResizeObserver } from '@vueuse/core'
import { defineComponent, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useDragScroll } from '@/hooks/useDragScroll'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'LibraryGenreBar',
  props: {
    scroll: HTMLElement,
    options: { type: Array as PropType<{ value: string, label: string }[]>, required: true },
    selected: String,
    interactiveScroll: Boolean,
    initialScrollLeft: Number,
  },
  emits: {
    select: (_value: string, _left?: number) => true,
  },
  setup(props, { emit }) {
    const id = useId()
    const bar = ref<HTMLElement>()
    const row = ref<HTMLElement>()
    const overflow = ref(false)
    const expanded = ref(false)
    const wrapped = ref(false)
    const reducedMotion = useReducedMotion()
    let motion: Animation | undefined
    let restoreLeft = props.initialScrollLeft
    let lastWidth = 0

    const canDrag = () => props.interactiveScroll && overflow.value && !expanded.value && !wrapped.value
    useDragScroll(row, { enabled: canDrag, ignoreInteractive: false })

    /** 收起结束后再切回单行，反向操作从当前可见高度继续。 */
    watch(expanded, async (open) => {
      const el = bar.value
      const from = el?.getBoundingClientRect().height
      motion?.cancel()
      if (!el || !from || reducedMotion.value || !overflow.value) {
        wrapped.value = open
        return
      }
      wrapped.value = true
      await nextTick()
      if (expanded.value !== open || !el.isConnected)
        return
      const to = open ? el.getBoundingClientRect().height : Number.parseFloat(getComputedStyle(el).minHeight)
      const animation = el.animate({ height: [`${from}px`, `${to}px`] }, {
        duration: 180,
        easing: 'ease-out',
        fill: 'forwards',
      })
      motion = animation
      animation.onfinish = () => {
        if (motion === animation) {
          wrapped.value = open
          animation.cancel()
          motion = undefined
        }
      }
    })
    watch(reducedMotion, reduced => reduced && motion?.finish())
    onBeforeUnmount(() => motion?.cancel())

    /** scroll 也会由布局、焦点和历史位置恢复触发。只消费紧跟用户输入的外层位移。 */
    watch(() => expanded.value ? props.scroll : undefined, (scroll, _, onCleanup) => {
      const list = row.value
      if (!scroll || !list)
        return
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      const options = { passive: true, signal: controller.signal }
      let top = scroll.scrollTop
      let inputAt = -Infinity
      function mark() {
        inputAt = performance.now()
      }
      scroll.addEventListener('wheel', (event) => {
        if (event.deltaY && !event.ctrlKey && !event.shiftKey && !event.defaultPrevented && !event.composedPath().includes(list))
          mark()
      }, options)
      scroll.addEventListener('touchmove', (event) => {
        if (event.touches.length === 1 && !event.composedPath().includes(list))
          mark()
      }, options)
      scroll.addEventListener('keydown', (event) => {
        if (!event.defaultPrevented && ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key))
          mark()
      }, options)
      window.addEventListener('pointermove', (event) => {
        if (event.buttons === 1 && scroll.hasAttribute('data-ui-scrollbar-active') && event.target instanceof Element && event.target.closest('[data-ui-scrollbar-track="y"]'))
          mark()
      }, options)
      scroll.addEventListener('scroll', () => {
        if (scroll.scrollTop !== top && performance.now() - inputAt < 150)
          expanded.value = false
        top = scroll.scrollTop
      }, options)
    })

    function updateFades() {
      const list = row.value
      if (!list)
        return
      if (!wrapped.value) {
        list.toggleAttribute('data-fade-left', list.scrollWidth - list.clientWidth > 1 && list.scrollLeft > 1)
        return
      }
      const end = list.scrollHeight - list.clientHeight
      list.toggleAttribute('data-fade-top', end > 1 && list.scrollTop > 1)
      list.toggleAttribute('data-fade-bottom', end > 1 && list.scrollTop < end - 1)
    }

    function updateLayout() {
      const container = bar.value
      const list = row.value
      if (!container || !list)
        return

      /** 比较单行所需宽度与整栏宽度，避免换行或按钮本身改变溢出判断。 */
      const width = container.clientWidth
      lastWidth = width
      const style = getComputedStyle(list)
      const gap = Number.parseFloat(style.columnGap) || 0
      let required = -gap
      for (const chip of list.children) {
        required += chip.getBoundingClientRect().width + gap
        if (required > width)
          break
      }
      overflow.value = required > width
      if (!overflow.value)
        expanded.value = false

      if (restoreLeft !== undefined) {
        list.scrollLeft = restoreLeft
        updateFades()
        return
      }

      const selected = list.querySelector('[aria-pressed="true"]')
      if (selected) {
        const viewport = list.getBoundingClientRect()
        const choice = selected.getBoundingClientRect()
        if (wrapped.value) {
          if (choice.top < viewport.top || choice.bottom > viewport.bottom)
            list.scrollTop += choice.top - viewport.top
        }
        else if (choice.left < viewport.left || choice.right > viewport.right - Number.parseFloat(style.paddingRight)) {
          list.scrollLeft += choice.left - viewport.left
        }
      }
      updateFades()
    }
    useResizeObserver(bar, ([entry]) => {
      if (entry && bar.value?.clientWidth !== lastWidth)
        updateLayout()
    })
    useResizeObserver(row, updateFades)
    watch([row, () => props.options, () => props.selected, wrapped, overflow], updateLayout, { flush: 'post' })
    watch(row, async () => {
      /** 等溢出按钮占好宽度，再结束本次位置恢复。 */
      await nextTick()
      restoreLeft = undefined
    }, { flush: 'post', once: true })

    return () => (
      <div class="lib-list-genre-bar" ref={bar} data-expanded={wrapped.value || undefined}>
        <div id={id} class="lib-quick-genres" data-ui-scrollbar-hidden={expanded.value ? undefined : ''} ref={row} role="group" aria-label="快捷题材" onScroll={updateFades}>
          {props.options.map(({ value, label }) => (
            <button
              type="button"
              key={value}
              class="lib-genre-chip"
              data-genre={value}
              aria-pressed={value === props.selected}
              onClick={() => emit('select', value, canDrag() ? row.value?.scrollLeft : undefined)}
            >
              {label}
            </button>
          ))}
        </div>
        {overflow.value && (
          <button
            type="button"
            data-menu="genre"
            aria-controls={id}
            aria-expanded={expanded.value}
            aria-label={expanded.value ? '收起题材' : '展开全部题材'}
            onClick={() => expanded.value = !expanded.value}
          >
            <Icon name={I.CHEVRON_DOWN} size="sm" aria-hidden="true" />
          </button>
        )}
      </div>
    )
  },
})
