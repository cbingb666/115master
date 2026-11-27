import type { SlotsType, VNodeChild } from 'vue'
import { useActiveElement, useElementHover, useTimeoutFn } from '@vueuse/core'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import PlayerControlSurface from './PlayerControlSurface'

/** 固定底部锚点，让同一胶囊向上扩展；展开内容不参与控制栏布局。 */
const ExpandableControlGroup = defineComponent({
  name: 'ExpandableControlGroup',

  props: {
    label: { type: String, required: true },
    expandable: { type: Boolean, default: true },
    pip: Boolean,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
    expanded?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    const { controls, pictureInPicture, popupActive } = usePlayerContext()
    const root = shallowRef<HTMLElement>()
    const expanded = shallowRef(false)
    const hovered = useElementHover(root)
    const active = props.pip
      ? useActiveElement({ window: pictureInPicture.overlayHost.value?.ownerDocument.defaultView ?? undefined })
      : controls.active
    const focused = computed(() => (props.pip || controls.keyboard.value)
      && !!active.value
      && !!root.value?.contains(active.value))
    const hasOpenPopup = computed(() => !props.pip && popupActive.value)
    const opening = useTimeoutFn(() => {
      expanded.value = true
    }, 60, { immediate: false })
    const closing = useTimeoutFn(() => {
      expanded.value = false
    }, 120, { immediate: false })

    watch([hovered, focused, hasOpenPopup, () => props.expandable], ([hover, focus, popup, available]) => {
      if (!available) {
        opening.stop()
        closing.stop()
        expanded.value = false
        return
      }
      if (hover || focus) {
        closing.stop()
        opening.start()
        return
      }
      opening.stop()
      if (popup) {
        closing.stop()
        return
      }
      closing.start()
    })

    return () => (
      <div
        ref={root}
        role="group"
        aria-label={props.label}
        class={[
          'ui-z-raised relative shrink-0',
          props.pip ? 'size-[calc(var(--x-player-pip-control-size)+2*var(--border))]' : 'h-[calc(2.75rem+2*var(--border))] w-[calc(3rem+2*var(--border))]',
        ]}
      >
        <div class="absolute bottom-0 left-0 flex w-full">
          <PlayerControlSurface size={props.pip ? 'sm' : 'md'} class="w-full flex-col">
            <div class="order-2 shrink-0">{slots.default?.()}</div>
            <div
              class={[
                'order-1 grid w-full transition-[grid-template-rows,opacity] duration-200 ease-[var(--ui-ease-move)] motion-reduce:transition-none',
                expanded.value ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
              ]}
              inert={expanded.value ? undefined : true}
              aria-hidden={!expanded.value}
            >
              <div class="min-h-0 overflow-hidden">
                <div class="flex flex-col items-center gap-1 pt-1">
                  {slots.expanded?.()}
                </div>
              </div>
            </div>
          </PlayerControlSurface>
        </div>
      </div>
    )
  },
})

export default ExpandableControlGroup
