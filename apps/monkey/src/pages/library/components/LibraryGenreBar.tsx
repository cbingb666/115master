import type { PropType } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { defineComponent, ref, useId, watch } from 'vue'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'LibraryGenreBar',
  props: {
    scroll: HTMLElement,
    options: { type: Array as PropType<{ value: string, label: string }[]>, required: true },
    selected: String,
  },
  emits: {
    select: (_value: string) => true,
  },
  setup(props, { emit }) {
    const id = useId()
    const bar = ref<HTMLElement>()
    const row = ref<HTMLElement>()
    const overflow = ref(false)
    const expanded = ref(false)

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

    function updateLayout() {
      const container = bar.value
      const list = row.value
      if (!container || !list)
        return

      /** 比较单行所需宽度与整栏宽度，避免换行或按钮本身改变溢出判断。 */
      const width = container.clientWidth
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

      const selected = list.querySelector('[aria-pressed="true"]')
      if (!selected)
        return
      const viewport = list.getBoundingClientRect()
      const choice = selected.getBoundingClientRect()
      if (expanded.value) {
        if (choice.top < viewport.top || choice.bottom > viewport.bottom)
          list.scrollTop += choice.top - viewport.top
      }
      else if (choice.left < viewport.left || choice.right > viewport.right - Number.parseFloat(style.paddingRight)) {
        list.scrollLeft += choice.left - viewport.left
      }
    }
    useResizeObserver(bar, updateLayout)
    watch([row, () => props.options, () => props.selected, expanded, overflow], updateLayout, { flush: 'post' })

    return () => (
      <div class="lib-list-genre-bar" ref={bar} data-expanded={expanded.value || undefined}>
        <div id={id} class="lib-quick-genres" data-ui-scrollbar-hidden={expanded.value ? undefined : ''} ref={row} role="group" aria-label="快捷题材">
          {props.options.map(({ value, label }) => (
            <button
              type="button"
              key={value}
              class="lib-genre-chip"
              data-genre={value}
              aria-pressed={value === props.selected}
              onClick={() => emit('select', value)}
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
            <Icon name={expanded.value ? I.CHEVRON_UP : I.CHEVRON_DOWN} size="sm" aria-hidden="true" />
          </button>
        )}
      </div>
    )
  },
})
