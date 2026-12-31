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
    let lastWidth = 0

    const canDrag = () => overflow.value && !expanded.value && !wrapped.value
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
      updateFades()
    }

    useResizeObserver(bar, ([entry]) => {
      if (entry && bar.value?.clientWidth !== lastWidth)
        updateLayout()
    })
    useResizeObserver(row, updateFades)
    watch([row, () => props.options, wrapped, overflow], updateLayout, { flush: 'post' })

    /** 吸顶或窗口改变宽度时保留用户滚动位置。只在挂载、切换选中项或展开收起时定位。 */
    watch([row, () => props.selected, wrapped], async ([list, value, open]) => {
      const left = props.initialScrollLeft
      await nextTick() // 等溢出按钮占好宽度。
      if (!list || list !== row.value || value !== props.selected || open !== wrapped.value)
        return
      if (left !== undefined && !open)
        list.scrollLeft = left
      else
        revealSelected(list, open)
      updateFades()
    }, { flush: 'post' })

    function revealSelected(list: HTMLElement, open: boolean) {
      const selected = list.querySelector('[aria-pressed="true"]')
      if (!selected)
        return
      const viewport = list.getBoundingClientRect()
      const choice = selected.getBoundingClientRect()
      if (open) {
        if (choice.top < viewport.top || choice.bottom > viewport.bottom)
          list.scrollTop += choice.top - viewport.top
        return
      }
      const right = viewport.right - Number.parseFloat(getComputedStyle(list).paddingRight)
      if (choice.left < viewport.left || choice.right > right)
        list.scrollLeft += choice.left - viewport.left
    }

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
