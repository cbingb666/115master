import type { PropType, VNode } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { I, Icon } from '@/icons'

export interface DisclosureItem {
  key: string
  label: string
}

const synopsisRows = 3

function number(value: string) {
  return Number.parseFloat(value) || 0
}

/** Measure using the rendered font and the browser’s line breaking rules. */
function synopsisLines(probe: HTMLElement, source: Text) {
  const lineHeight = number(getComputedStyle(probe).lineHeight)
  const top = probe.getBoundingClientRect().top
  const range = new Range()
  const lines: string[] = []
  let offset = 0
  const graphemes = new Intl.Segmenter().segment(source.data)
  for (const { segment } of graphemes) {
    range.setStart(source, offset)
    offset += segment.length
    range.setEnd(source, offset)
    const box = range.getClientRects()[0]
    const index = Math.max(0, Math.round(((box?.top ?? top) - top) / lineHeight))
    lines[index] = (lines[index] ?? '') + segment
  }
  return Array.from(lines, line => line?.trimEnd() ?? '')
}

export default defineComponent({
  name: 'FilmDetailDisclosure',
  props: {
    label: { type: String, required: true },
    items: Array as PropType<readonly DisclosureItem[]>,
    text: String,
    expanded: Boolean,
    returnFocus: String,
    renderItem: Function as PropType<(item: DisclosureItem) => VNode>,
  },
  emits: {
    toggle: (_open: boolean) => true,
  },
  setup(props, { emit }) {
    const id = useId()
    const root = shallowRef<HTMLElement>()
    const content = shallowRef<HTMLElement>()
    const measureItems = shallowRef<HTMLElement>()
    const measureText = shallowRef<HTMLElement>()
    const measureCount = shallowRef<HTMLElement>()
    const measureClose = shallowRef<HTMLElement>()
    const folded = shallowRef<HTMLButtonElement>()
    const unfolded = shallowRef<HTMLButtonElement>()
    const lines = shallowRef<string[]>()
    const limit = ref<number>()
    const previewEnd = ref(0)
    const previewHeight = ref(0)
    const moving = ref(false)
    const reduce = useReducedMotion()
    const isText = computed(() => props.text !== undefined)
    const parts = computed(() => props.items ?? (lines.value ?? [props.text ?? '']).map((label, index) => ({
      key: String(index),
      label,
    })))
    const keep = computed(() => Math.min(limit.value ?? Infinity, parts.value.length))
    const count = computed(() => parts.value.length - keep.value)
    const open = computed(() => props.expanded && count.value > 0)
    const full = computed(() => open.value || moving.value)
    let animations: Animation[] = []
    let revision = 0
    let measuredWidth = 0

    function finish() {
      revision++
      for (const animation of animations) {
        animation.onfinish = null
        animation.cancel()
      }
      animations = []
      moving.value = false
      root.value?.style.removeProperty('height')
    }

    function measure() {
      const width = root.value?.getBoundingClientRect().width
      const counter = measureCount.value
      if (!width || !counter)
        return
      measuredWidth = width
      const focusedItem = document.activeElement?.closest<HTMLElement>('[data-disclosure-item]')
      finish()
      if (isText.value) {
        const text = measureText.value
        const close = measureClose.value
        const source = text?.firstChild
        if (!text || !close || !(source instanceof Text))
          return
        text.style.inlineSize = ''
        const lineHeight = number(getComputedStyle(text).lineHeight)
        previewHeight.value = lineHeight * synopsisRows
        if (text.getBoundingClientRect().height <= synopsisRows * lineHeight + 0.5) {
          lines.value = undefined
          limit.value = undefined
          return
        }
        const gap = number(getComputedStyle(text).columnGap)
        // Reserve room for either affordance so the preview lines stay in place.
        counter.textContent = `+${props.text!.length}`
        const reserved = Math.max(close.getBoundingClientRect().width, counter.getBoundingClientRect().width)
        text.style.inlineSize = `${Math.max(1, width - reserved - gap)}px`
        const fitted = synopsisLines(text, source)
        lines.value = fitted
        limit.value = synopsisRows
        return
      }

      const probe = measureItems.value
      if (!probe?.children.length)
        return
      const gap = number(getComputedStyle(probe).columnGap)
      previewHeight.value = counter.getBoundingClientRect().height
      const widths = [...probe.children].map(item => item.getBoundingClientRect().width)
      let used = widths.reduce((total, item) => total + item + gap, 0)
      let shown = widths.length
      if (used - gap <= width + 0.1) {
        limit.value = undefined
        return
      }
      do {
        used -= widths[--shown]! + gap
        counter.textContent = `+${widths.length - shown}`
      } while (shown > 0 && used + counter.getBoundingClientRect().width > width + 0.1)
      previewEnd.value = Math.max(0, used)
      limit.value = shown
      if (open.value)
        return
      if (props.returnFocus) {
        const target = [...content.value?.querySelectorAll<HTMLElement>('[data-library-return-focus]') ?? []]
          .find(item => item.dataset.libraryReturnFocus === props.returnFocus)
        const slot = target?.closest<HTMLElement>('[data-disclosure-item]')
        if (Number(slot?.dataset.disclosureItem) >= shown) {
          emit('toggle', true)
          return
        }
      }
      if (content.value?.contains(focusedItem ?? null) && Number(focusedItem?.dataset.disclosureItem) >= shown)
        void nextTick(() => folded.value?.focus({ preventScroll: true }))
    }

    useResizeObserver([root, measureItems, measureClose], (entries) => {
      if (entries.some(entry => entry.target !== root.value || Math.abs(entry.contentRect.width - measuredWidth) > 0.1))
        measure()
    })
    watch([
      () => root.value,
      () => JSON.stringify(props.items),
      () => props.text,
    ], measure, { flush: 'post' })
    useEventListener(document.fonts, 'loadingdone', measure)
    watch(reduce, (value) => {
      if (value)
        finish()
    })
    onBeforeUnmount(finish)

    async function toggle() {
      const el = root.value
      const inner = content.value
      if (!el || !inner || !count.value)
        return
      const next = !open.value
      const height = el.getBoundingClientRect().height
      const reversing = moving.value
      const opacity = (node: Element | undefined | null, initial: number) => reversing && node
        ? number(getComputedStyle(node).opacity)
        : initial
      const extraStart = opacity(inner.querySelector('[data-disclosure-extra]'), next ? 0 : 1)
      const foldedStart = opacity(folded.value, next ? 1 : 0)
      const unfoldedStart = opacity(unfolded.value, next ? 0 : 1)

      finish()
      const animate = !reduce.value && typeof el.animate === 'function'
      const current = revision
      if (animate) {
        el.style.height = `${height}px`
        moving.value = true
      }
      emit('toggle', next)
      await nextTick()
      if (revision !== current)
        return
      const control = next ? unfolded.value : folded.value
      control?.focus({ preventScroll: true })
      const restoreToggle = () => {
        if (!next && folded.value === document.activeElement)
          folded.value.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      }
      if (!animate) {
        restoreToggle()
        return
      }

      const large = inner.getBoundingClientRect().height
      const small = previewHeight.value
      const target = next ? large : small
      const easing = getComputedStyle(el).getPropertyValue('--ui-ease-disclosure').trim()
      const ratio = reversing ? Math.min(1, Math.max(0.42, Math.abs(target - height) / Math.max(1, large - small))) : 1
      const add = (node: Element, frames: Keyframe[], duration: number, delay = 0) => {
        const animation = node.animate(frames, { duration: duration * ratio, delay: reversing ? 0 : delay, easing, fill: 'both' })
        animations.push(animation)
        return animation
      }
      const fade = (node: Element, from: number, to: number, duration: number, delay = 0) =>
        add(node, [{ opacity: from }, { opacity: to }], duration, delay)
      const heightAnimation = add(el, [{ height: `${height}px` }, { height: `${target}px` }], next ? 240 : 180)
      for (const extra of inner.querySelectorAll('[data-disclosure-extra]'))
        fade(extra, extraStart, next ? 1 : 0, next ? 160 : 100, next ? 40 : 0)
      fade(folded.value!, foldedStart, next ? 0 : 1, next ? 65 : 100, next ? 0 : 70)
      fade(unfolded.value!, unfoldedStart, next ? 1 : 0, next ? 105 : 65, next ? 120 : 0)
      heightAnimation.onfinish = () => {
        finish()
        void nextTick(restoreToggle)
      }
    }

    function renderButton(expanded: boolean) {
      const active = open.value === expanded
      const label = expanded ? `收起${props.label}` : `展开${props.label}（还有 ${count.value} ${isText.value ? '行' : '项'}）`
      return (
        <button
          ref={expanded ? unfolded : folded}
          type="button"
          class={['lib-dt-disclosure__toggle', expanded ? 'lib-dt-disclosure__close' : 'lib-dt-disclosure__count']}
          aria-label={label}
          aria-controls={id}
          aria-expanded={open.value}
          aria-hidden={active ? undefined : 'true'}
          tabindex={active ? undefined : -1}
          onClick={() => void toggle()}
        >
          {expanded
            ? (
                <>
                  收起
                  <Icon name={I.CHEVRON_UP} size="xs" aria-hidden="true" />
                </>
              )
            : `+${count.value}`}
        </button>
      )
    }

    return () => (
      <div
        ref={root}
        class={[
          'lib-dt-disclosure',
          isText.value ? 'lib-dt-plot' : 'lib-dt-links',
          moving.value && 'lib-dt-disclosure--moving',
          full.value && 'lib-dt-disclosure--full',
          count.value > 0 && 'lib-dt-disclosure--overflow',
        ]}
        data-preview-height={previewHeight.value || undefined}
        style={{ '--detail-preview-end': `${previewEnd.value}px` }}
      >
        <div ref={content} id={id} class="lib-dt-disclosure__content">
          {parts.value.map((item, index) => {
            const extra = index >= keep.value
            const end = index === parts.value.length - 1 && count.value > 0 && full.value
            return (
              <span
                key={item.key}
                class={isText.value ? 'lib-dt-synopsis' : 'lib-dt-disclosure__item'}
                data-disclosure-item={index}
                hidden={extra && !full.value}
              >
                <span data-disclosure-extra={extra ? '' : undefined} inert={extra && moving.value}>
                  {props.renderItem ? props.renderItem(item) : item.label}
                </span>
                {count.value > 0 && isText.value && index === keep.value - 1 && (!open.value || moving.value) && renderButton(false)}
                {end && renderButton(true)}
              </span>
            )
          })}
          {count.value > 0 && !isText.value && (!open.value || moving.value) && renderButton(false)}
        </div>
        <div class="lib-dt-disclosure__measure" aria-hidden="true" inert>
          {isText.value
            ? <div ref={measureText} class="lib-dt-synopsis">{props.text}</div>
            : (
                <div ref={measureItems} class="lib-dt-disclosure__content">
                  {props.items?.map(item => (
                    <span key={item.key} class="lib-dt-disclosure__item">
                      {props.renderItem
                        ? <span class="lib-dt-text-link">{item.label}</span>
                        : item.label}
                    </span>
                  ))}
                </div>
              )}
          <span ref={measureCount} class="lib-dt-disclosure__toggle lib-dt-disclosure__count" />
          <span ref={measureClose} class="lib-dt-disclosure__toggle lib-dt-disclosure__close">
            收起
            <Icon name={I.CHEVRON_UP} size="xs" aria-hidden="true" />
          </span>
        </div>
      </div>
    )
  },
})
